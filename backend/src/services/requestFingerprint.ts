/**
 * Digest of what a keyed request asks for (#666), compared when an idempotency
 * key is reused: the same key with a different fingerprint is refused.
 * Pure and dependency-free so services/idempotency.ts and the local mock
 * server compute it identically.
 */
import { createHash } from 'node:crypto';

/**
 * Stable digest of what a request asks for. Object keys are sorted so the
 * same request serialized in a different key order is the same request;
 * `undefined` members are dropped the way JSON drops them.
 */
export function requestFingerprint(request: unknown): string {
  return createHash('sha256').update(stableStringify(request)).digest('hex');
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
