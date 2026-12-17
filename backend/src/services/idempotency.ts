/**
 * Idempotency keys for task writes replayed from the app's offline queue
 * (#666).
 *
 * A completion made with no connection is saved on the device and sent later,
 * possibly more than once: the first attempt can reach the server and lose its
 * response, and the queue cannot tell that apart from a request that never
 * arrived. The client therefore generates one key per completion and sends it
 * on every attempt. The server remembers each key for 24 hours:
 *
 *   - first use: the key is reserved, the write runs, and its response is
 *     stored against the key;
 *   - same key, same request: the stored response is returned and nothing is
 *     written again;
 *   - same key, different request: 422, because the key no longer names one
 *     action and replaying either answer would be a guess;
 *   - same key while the first request is still running: 409, retry later.
 *
 * A reservation whose request died (a Lambda timeout, a thrown 5xx) is
 * released, or reclaimed once it is older than PENDING_STALE_MS, so a crash
 * never blocks a retry for the whole 24 hours.
 *
 * Items live in their own partition, `HOUSEHOLD#<id>#IDEMPOTENCY`, so no
 * household-partition query ever reads them, and expire through the table's
 * existing `ttl` attribute. Keys are scoped by household, user and route: one
 * member's key can never replay another member's response.
 */
import { DeleteCommand, GetCommand, PutCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';
import { dynamodb, TABLE_NAME } from '../utils/dynamodb.js';

// Pure, so the local mock server can share it without a DynamoDB client.
export { requestFingerprint } from './requestFingerprint.js';

/** How long a key is remembered. */
export const IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

/**
 * A reservation older than this belongs to a request that cannot still be
 * running (the API Lambdas time out well before it), so a retry may take it.
 */
export const PENDING_STALE_MS = 60_000;

export interface IdempotencyScope {
  householdId: string;
  userId: string;
  /** The route the key belongs to, e.g. `task.complete`. */
  route: string;
  key: string;
}

export type ReserveResult =
  | { status: 'reserved' }
  | { status: 'replay'; statusCode: number; body: string }
  | { status: 'mismatch' }
  | { status: 'in_progress' };

function itemKey(scope: IdempotencyScope) {
  return {
    PK: `HOUSEHOLD#${scope.householdId}#IDEMPOTENCY`,
    SK: `KEY#${scope.userId}#${scope.route}#${scope.key}`,
  };
}

/**
 * Reserve `scope.key` for a request with this fingerprint, or say what the key
 * already holds. One conditional write decides the race between two attempts
 * that arrive together: exactly one of them gets `reserved`.
 */
export async function reserveKey(
  scope: IdempotencyScope,
  fingerprint: string,
  now: Date = new Date()
): Promise<ReserveResult> {
  const nowMs = now.getTime();
  try {
    await dynamodb.send(
      new PutCommand({
        TableName: TABLE_NAME,
        Item: {
          ...itemKey(scope),
          entityType: 'IdempotencyKey',
          fingerprint,
          state: 'pending',
          createdAt: now.toISOString(),
          ttl: Math.floor(nowMs / 1000) + IDEMPOTENCY_TTL_SECONDS,
        },
        // Free when: never used, expired but not yet swept by TTL, or a
        // pending reservation whose request cannot still be running.
        ConditionExpression:
          'attribute_not_exists(PK) OR #ttl < :nowEpoch OR (#state = :pending AND createdAt < :staleBefore)',
        ExpressionAttributeNames: { '#ttl': 'ttl', '#state': 'state' },
        ExpressionAttributeValues: {
          ':nowEpoch': Math.floor(nowMs / 1000),
          ':pending': 'pending',
          ':staleBefore': new Date(nowMs - PENDING_STALE_MS).toISOString(),
        },
      })
    );
    return { status: 'reserved' };
  } catch (err) {
    if ((err as { name?: string }).name !== 'ConditionalCheckFailedException') throw err;
  }

  const existing = await dynamodb.send(
    new GetCommand({ TableName: TABLE_NAME, Key: itemKey(scope), ConsistentRead: true })
  );
  const item = existing.Item;
  // Swept between the failed write and this read: the caller may retry.
  if (!item) return { status: 'in_progress' };
  if (item.fingerprint !== fingerprint) return { status: 'mismatch' };
  if (item.state === 'done' && typeof item.statusCode === 'number') {
    return { status: 'replay', statusCode: item.statusCode, body: String(item.body ?? '') };
  }
  return { status: 'in_progress' };
}

/** Store the response a reserved key's request produced. */
export async function recordResult(
  scope: IdempotencyScope,
  statusCode: number,
  body: string
): Promise<void> {
  await dynamodb.send(
    new UpdateCommand({
      TableName: TABLE_NAME,
      Key: itemKey(scope),
      UpdateExpression: 'SET #state = :done, statusCode = :statusCode, body = :body',
      ExpressionAttributeNames: { '#state': 'state' },
      ExpressionAttributeValues: { ':done': 'done', ':statusCode': statusCode, ':body': body },
    })
  );
}

/** Give a reserved key back after its request failed, so a retry can run. */
export async function releaseKey(scope: IdempotencyScope): Promise<void> {
  await dynamodb.send(
    new DeleteCommand({
      TableName: TABLE_NAME,
      Key: itemKey(scope),
      ConditionExpression: '#state = :pending',
      ExpressionAttributeNames: { '#state': 'state' },
      ExpressionAttributeValues: { ':pending': 'pending' },
    })
  );
}
