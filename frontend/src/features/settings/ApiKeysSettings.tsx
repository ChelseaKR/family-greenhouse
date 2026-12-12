import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Trans, useTranslation } from 'react-i18next';
import { TrashIcon, ClipboardDocumentIcon } from '@heroicons/react/24/outline';
import { Card, CardHeader } from '@/components/Card';
import { Button } from '@/components/Button';
import { Input } from '@/components/Input';
import { Alert } from '@/components/Alert';
import { LoadingSpinner } from '@/components/LoadingSpinner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import {
  apiKeyService,
  API_SCOPES,
  READ_API_SCOPES,
  WRITE_API_SCOPES,
  SCOPE_LABEL_KEYS,
  type ApiScope,
} from '@/services/apiKeyService';
import { useActiveHouseholdId } from '@/hooks/useActiveHouseholdId';
import { useIsHouseholdAdmin } from '@/hooks/useActiveHouseholdRole';
import { getErrorMessage } from '@/services/api';
import { billingService, effectivePlanId } from '@/services/billingService';
import { LockedFeature } from '@/components/LockedFeature';

/**
 * Manage household API keys. Read-only keys come with Garden and up; a key
 * that can change tasks comes with Greenhouse (ADR 0052).
 *
 * The plaintext key is shown ONCE in a flash banner after creation. We never
 * store it in component state beyond the current render, and once the user
 * dismisses the banner they have to revoke and re-issue if they lost it.
 */
export function ApiKeysSettings() {
  const { t } = useTranslation();
  // Active household's role, not the stale Cognito-claim default role.
  const isAdmin = useIsHouseholdAdmin();
  const householdId = useActiveHouseholdId();
  const queryClient = useQueryClient();
  const [label, setLabel] = useState('');
  // Default to the full READ surface — the common case is "give me a key that
  // works"; narrowing is opt-in and write access is always an explicit grant.
  const [scopes, setScopes] = useState<ApiScope[]>([...READ_API_SCOPES]);
  const [revokeId, setRevokeId] = useState<string | null>(null);
  const [createdPlaintext, setCreatedPlaintext] = useState<string | null>(null);
  const [copyOk, setCopyOk] = useState(false);
  const [copyError, setCopyError] = useState(false);

  const toggleScope = (scope: ApiScope) => {
    setScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]
    );
  };

  const keysQuery = useQuery({
    // API keys are household-scoped — the active household lives in the key
    // so switching households can never show another household's keys.
    queryKey: ['api-keys', householdId],
    queryFn: apiKeyService.list,
    enabled: !!householdId,
    // Keys are stable; refetch only when we mutate.
    staleTime: 60_000,
  });

  // A settled read with no rows is not the same as "no keys issued". Only
  // `isLoading` was ever checked, so a failed list read fell through to
  // `Active keys (0)` / "No keys yet." — an admin saw the zero-state while
  // live keys still granted programmatic read/write access to household data,
  // with no error and no Revoke control to reach them. The count is only
  // publishable when it was actually read. See ADR 0010.
  const keysUnavailable = !keysQuery.isLoading && keysQuery.data === undefined;

  // Issuing a read-only key needs Garden or above, and a key with a write
  // scope needs Greenhouse (ADR 0052; the API answers 402 otherwise). When
  // the tier is KNOWN to be the free one, the create form gives way to a
  // locked card that says so and lets a member ask the admins (brief §7d).
  // When it is known to be below Greenhouse, the write scope is shown but
  // cannot be ticked. An unknown tier (read failed / still loading) keeps the
  // whole form: the server enforces.
  const subQuery = useQuery({
    queryKey: ['subscription', householdId],
    queryFn: billingService.getCurrentSubscription,
    enabled: !!householdId,
    staleTime: 60_000,
  });
  const knownPlanId = subQuery.data !== undefined ? effectivePlanId(subQuery.data) : undefined;
  const issuingLocked = knownPlanId === 'seedling';
  const writeLocked = knownPlanId !== undefined && knownPlanId !== 'greenhouse';

  const createMutation = useMutation({
    mutationFn: (vars: { label: string; scopes: ApiScope[] }) =>
      apiKeyService.create(vars.label, vars.scopes),
    onSuccess: (result) => {
      setCreatedPlaintext(result.plaintext);
      setLabel('');
      setScopes([...READ_API_SCOPES]);
      queryClient.invalidateQueries({ queryKey: ['api-keys', householdId] });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (id: string) => apiKeyService.revoke(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['api-keys', householdId] });
      setRevokeId(null);
    },
    // Without this a failed revoke (500/network) left the dialog open with only
    // a cleared spinner and no message — the key stayed listed and the user
    // assumed it worked. Close the dialog and surface the error below.
    onError: () => setRevokeId(null),
  });

  const handleCopy = async () => {
    if (!createdPlaintext) return;
    setCopyError(false);
    try {
      await navigator.clipboard.writeText(createdPlaintext);
      setCopyOk(true);
      setTimeout(() => setCopyOk(false), 2000);
    } catch {
      setCopyError(true);
    }
  };

  if (keysQuery.isLoading) {
    return (
      <div className="flex justify-center py-12">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader
          title={t('settings.tabs.apiKeys')}
          description={t('settings.apiKeysPanel.description')}
        />

        {createdPlaintext && (
          <Alert variant="success" className="mb-4">
            <p className="font-medium">{t('settings.apiKeysPanel.created')}</p>
            <div className="mt-2 flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 rounded-sm bg-white px-2 py-1 text-xs font-mono break-all">
                {createdPlaintext}
              </code>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleCopy}
                leftIcon={<ClipboardDocumentIcon className="h-4 w-4" aria-hidden="true" />}
              >
                {copyOk ? t('household.share.copied') : t('household.share.copy')}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  setCreatedPlaintext(null);
                  setCopyError(false);
                }}
              >
                {t('chat.proposal.dismiss')}
              </Button>
            </div>
            {copyError && (
              <p className="mt-2 text-sm text-red-700" role="alert">
                {t('settings.apiKeysPanel.copyFailed')}
              </p>
            )}
          </Alert>
        )}

        {createMutation.isError && (
          <Alert variant="error" className="mb-4">
            {getErrorMessage(createMutation.error)}
          </Alert>
        )}

        {issuingLocked && (
          <LockedFeature feature="api_keys" className="mb-4">
            {t('settings.apiKeys.lockedBody')}
          </LockedFeature>
        )}

        {isAdmin && !issuingLocked && (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1">
                <Input
                  label={t('settings.apiKeysPanel.labelLabel')}
                  placeholder={t('settings.apiKeysPanel.labelPlaceholder')}
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  helperText={t('settings.apiKeysPanel.labelHelper')}
                />
              </div>
              <Button
                onClick={() => createMutation.mutate({ label: label.trim(), scopes })}
                isLoading={createMutation.isPending}
                disabled={!label.trim() || scopes.length === 0}
              >
                {t('settings.apiKeysPanel.issue')}
              </Button>
            </div>
            <fieldset>
              <legend className="label">{t('settings.apiKeysPanel.scopes')}</legend>
              <p className="mb-2 text-xs text-gray-600">{t('settings.apiKeysPanel.scopesHelp')}</p>
              <div className="flex flex-wrap gap-4">
                {API_SCOPES.map((scope) => (
                  <label key={scope} className="flex items-center gap-2 text-sm text-gray-700">
                    <input
                      type="checkbox"
                      className="rounded-sm border-gray-300 accent-primary-700 text-primary-600 focus:ring-primary-500"
                      checked={scopes.includes(scope)}
                      disabled={writeLocked && WRITE_API_SCOPES.includes(scope)}
                      onChange={() => toggleScope(scope)}
                    />
                    {t(SCOPE_LABEL_KEYS[scope])}
                  </label>
                ))}
              </div>
              {writeLocked && (
                <p className="mt-2 text-xs text-gray-600" data-testid="write-scope-locked">
                  {t('settings.apiKeys.writeNeedsGreenhouse')}
                </p>
              )}
              {scopes.some((s) => WRITE_API_SCOPES.includes(s)) && (
                <Alert variant="warning" className="mt-3">
                  {t('settings.apiKeys.writeScopeWarning')}
                </Alert>
              )}
              {scopes.length === 0 && (
                <p className="mt-1 text-xs text-red-600">
                  {t('settings.apiKeysPanel.scopeRequired')}
                </p>
              )}
            </fieldset>
          </div>
        )}
      </Card>

      <Card padding="none">
        <div className="px-6 py-4 border-b border-gray-200">
          <CardHeader
            title={
              keysUnavailable
                ? t('settings.apiKeysPanel.activeTitle')
                : t('settings.apiKeysPanel.activeTitleCount', {
                    count: keysQuery.data?.length ?? 0,
                  })
            }
            description={t('settings.apiKeysPanel.revokeDescription')}
          />
        </div>
        {revokeMutation.isError && (
          <Alert variant="error" className="mx-6 mt-4">
            {getErrorMessage(revokeMutation.error)}
          </Alert>
        )}
        {keysUnavailable ? (
          <Alert variant="error" className="mx-6 my-4">
            {t('settings.apiKeys.loadFailed')} {getErrorMessage(keysQuery.error)}
          </Alert>
        ) : !keysQuery.data || keysQuery.data.length === 0 ? (
          <p className="p-6 text-sm text-gray-600">{t('settings.apiKeysPanel.none')}</p>
        ) : (
          <ul className="divide-y divide-gray-200">
            {keysQuery.data.map((key) => (
              <li
                key={key.id}
                className="flex flex-col items-stretch gap-3 px-6 py-3 text-sm sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-medium text-gray-900 truncate">{key.label}</p>
                  <p className="text-xs text-gray-600">
                    <Trans
                      i18nKey="settings.apiKeysPanel.keyLine"
                      values={{
                        last4: key.last4,
                        date: new Date(key.createdAt).toLocaleDateString(),
                      }}
                      components={{ mono: <span className="font-mono" /> }}
                    />
                    {key.lastUsedAt &&
                      ` · ${t('settings.apiKeysPanel.lastUsed', {
                        date: new Date(key.lastUsedAt).toLocaleDateString(),
                      })}`}
                  </p>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {(key.scopes ?? []).map((scope) => (
                      <span
                        key={scope}
                        className="inline-flex rounded-sm bg-primary-50 px-1.5 py-0.5 text-[11px] font-medium text-primary-800"
                      >
                        {SCOPE_LABEL_KEYS[scope] ? t(SCOPE_LABEL_KEYS[scope]) : scope}
                      </span>
                    ))}
                  </div>
                </div>
                {isAdmin && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="w-full sm:w-auto"
                    onClick={() => setRevokeId(key.id)}
                    leftIcon={<TrashIcon className="h-4 w-4 text-red-500" aria-hidden="true" />}
                    aria-label={t('settings.apiKeysPanel.revokeAria', { label: key.label })}
                  >
                    {t('caretaker.seats.revoke')}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <ConfirmDialog
        isOpen={!!revokeId}
        onClose={() => setRevokeId(null)}
        onConfirm={() => revokeId && revokeMutation.mutate(revokeId)}
        title={t('settings.apiKeysPanel.revokeConfirmTitle')}
        message={t('settings.apiKeysPanel.revokeConfirmMessage')}
        confirmLabel={t('caretaker.seats.revoke')}
        variant="danger"
        isLoading={revokeMutation.isPending}
      />
    </div>
  );
}
