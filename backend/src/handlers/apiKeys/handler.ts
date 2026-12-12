/**
 * Authenticated (Cognito) endpoints for users to manage their API keys.
 * Plan-gated to Greenhouse — Garden + Seedling households see a "upgrade
 * to use the API" message in the UI rather than a 403 here.
 *
 * The plaintext key is returned ONLY from the create endpoint. Everywhere
 * else we return `last4` for visual identification.
 */
import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda';
import createHttpError from 'http-errors';
import { z } from 'zod';
import { createHandler } from '../../middleware/handler.js';
import { createRouter } from '../../middleware/router.js';
import {
  authMiddleware,
  AuthenticatedEvent,
  requireHousehold,
  requireAdmin,
} from '../../middleware/auth.js';
import { validateBody, ValidatedEvent } from '../../middleware/validation.js';
import * as apiKeysService from '../../services/apiKeys.js';
import * as billing from '../../services/billing.js';
import { featureOf, getEntitledPlan } from '../../models/plans.js';
import { audit } from '../../utils/auditLog.js';
import * as householdAudit from '../../services/householdAudit.js';
import { successResponse, createdResponse, noContentResponse } from '../../utils/response.js';

const createSchema = z.object({
  label: z.string().min(1).max(60),
  // Optional least-privilege scopes. Omitted/empty → full read access (the
  // simple "just give me a key" path). Unknown scopes are rejected by the enum.
  scopes: z.array(z.enum(apiKeysService.API_SCOPES)).optional(),
});
type CreateInput = z.infer<typeof createSchema>;

/**
 * May this household issue a key with these scopes? (ADR 0052)
 *
 * Read-only keys come with Garden and up (`features.apiKeysRead`); a key
 * that can change tasks comes with Greenhouse (`features.apiKeys`). Omitted
 * scopes mean every read scope, exactly as `createApiKey` grants them, so an
 * unspecified key is a read-only key here too.
 */
async function requirePlanForScopes(
  householdId: string,
  scopes: readonly apiKeysService.ApiScope[] | undefined
) {
  const sub = await billing.getHouseholdSubscription(householdId);
  // ENTITLEMENT, not the plan row (#476). middleware/apiKey.ts already gates
  // USING a key on getEntitledPlan, so minting one on `planId` alone was the
  // inconsistent half: an unpaid household could issue a key that its own
  // next request would then be refused with. Issuing is a new grant, and a
  // household that has lapsed is not entitled to new grants.
  // And the FLAG, not the id (#592): the flags are authored per tier in
  // plans.ts, so a new tier gets whatever its own row says rather than
  // whatever a literal here happens to exclude.
  const plan = getEntitledPlan(sub);
  if (!featureOf(plan, 'apiKeysRead')) {
    throw createHttpError(
      402,
      'API access is included with the Garden and Greenhouse plans. Upgrade to issue API keys.'
    );
  }
  const wantsWrite = (scopes ?? []).some((scope) =>
    (apiKeysService.WRITE_API_SCOPES as readonly string[]).includes(scope)
  );
  if (wantsWrite && !featureOf(plan, 'apiKeys')) {
    throw createHttpError(
      402,
      'API keys that can change tasks are included with the Greenhouse plan. Issue a read-only key, or upgrade.'
    );
  }
}

// GET /api-keys
export const listKeys = createHandler(
  async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    const { user } = event as AuthenticatedEvent;
    const keys = await apiKeysService.listApiKeys(user.householdId!);
    return successResponse(keys);
  }
)
  .use(authMiddleware())
  .use(requireHousehold());

// POST /api-keys
export const createKey = createHandler(
  async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    const { user } = event as AuthenticatedEvent;
    const { validatedBody } = event as ValidatedEvent<CreateInput>;
    await requirePlanForScopes(user.householdId!, validatedBody.scopes);
    const result = await apiKeysService.createApiKey(
      user.householdId!,
      user.userId,
      validatedBody.label,
      validatedBody.scopes
    );
    audit('apikey.created', {
      actorId: user.userId,
      householdId: user.householdId ?? undefined,
      metadata: { keyId: result.record.id, label: result.record.label },
    });
    // Last four and scopes, never the key (returned once, below) nor its hash.
    await householdAudit.recordHouseholdAudit({
      householdId: user.householdId!,
      kind: 'api_key.created',
      actor: { type: 'member', userId: user.userId },
      details: {
        keyId: result.record.id,
        last4: result.record.last4,
        scopes: result.record.scopes.join(','),
      },
    });
    return createdResponse(result);
  }
)
  .use(authMiddleware())
  .use(requireHousehold())
  .use(requireAdmin())
  .use(validateBody(createSchema));

// DELETE /api-keys/:id
export const revokeKey = createHandler(
  async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
    const { user } = event as AuthenticatedEvent;
    const keyId = event.pathParameters?.id;
    if (!keyId) throw createHttpError(400, 'Key ID is required');
    const deleted = await apiKeysService.revokeApiKey(user.householdId!, keyId);
    if (!deleted) {
      // 404 per convention — a 204 for an id that never existed hides typos
      // and makes "did I actually revoke it?" unanswerable for callers.
      throw createHttpError(404, 'API key not found');
    }
    audit('apikey.revoked', {
      actorId: user.userId,
      householdId: user.householdId ?? undefined,
      metadata: { keyId },
    });
    await householdAudit.recordHouseholdAudit({
      householdId: user.householdId!,
      kind: 'api_key.revoked',
      actor: { type: 'member', userId: user.userId },
      details: { keyId },
    });
    return noContentResponse();
  }
)
  .use(authMiddleware())
  .use(requireHousehold())
  .use(requireAdmin());

// Lambda entrypoint: dispatch this group's routes (see middleware/router.ts).
export const handler = createRouter({
  'GET /api-keys': listKeys,
  'POST /api-keys': createKey,
  'DELETE /api-keys/{id}': revokeKey,
});
