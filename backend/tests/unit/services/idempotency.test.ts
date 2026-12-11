import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@aws-sdk/lib-dynamodb', () => ({
  PutCommand: vi.fn(function (input) {
    return { input, kind: 'Put' };
  }),
  GetCommand: vi.fn(function (input) {
    return { input, kind: 'Get' };
  }),
  DeleteCommand: vi.fn(function (input) {
    return { input, kind: 'Delete' };
  }),
  UpdateCommand: vi.fn(function (input) {
    return { input, kind: 'Update' };
  }),
}));
vi.mock('../../../src/utils/dynamodb.js', () => ({
  dynamodb: { send: vi.fn() },
  TABLE_NAME: 'test-table',
}));

import { dynamodb } from '../../../src/utils/dynamodb.js';
import {
  IDEMPOTENCY_TTL_SECONDS,
  PENDING_STALE_MS,
  recordResult,
  releaseKey,
  requestFingerprint,
  reserveKey,
} from '../../../src/services/idempotency.js';

interface FakeCommand {
  kind: 'Put' | 'Get' | 'Delete' | 'Update';
  input: Record<string, any>;
}

const send = vi.mocked(dynamodb.send) as unknown as ReturnType<typeof vi.fn>;
const scope = {
  householdId: 'hh-1',
  userId: 'user-1',
  route: 'task.complete',
  key: 'k'.repeat(20),
};
const conditionFailed = () =>
  Object.assign(new Error('conditional'), { name: 'ConditionalCheckFailedException' });

beforeEach(() => {
  send.mockReset();
});

describe('requestFingerprint', () => {
  it('is the same for the same request in any key order and ignores undefined members', () => {
    expect(requestFingerprint({ a: 1, b: 'x', c: undefined })).toBe(
      requestFingerprint({ b: 'x', a: 1 })
    );
  });

  it('differs when any value differs', () => {
    expect(requestFingerprint({ taskId: 't1', notes: 'a' })).not.toBe(
      requestFingerprint({ taskId: 't1', notes: 'b' })
    );
    expect(requestFingerprint({ taskId: 't1', list: [1, 2] })).not.toBe(
      requestFingerprint({ taskId: 't1', list: [2, 1] })
    );
  });
});

describe('reserveKey', () => {
  it('reserves an unused key with a conditional put, a 24h ttl and a scoped key', async () => {
    send.mockResolvedValueOnce({});
    const now = new Date('2026-12-09T12:00:00.000Z');
    await expect(reserveKey(scope, 'fp', now)).resolves.toEqual({ status: 'reserved' });

    const put = send.mock.calls[0][0] as FakeCommand;
    expect(put.kind).toBe('Put');
    expect(put.input.Item).toMatchObject({
      PK: 'HOUSEHOLD#hh-1#IDEMPOTENCY',
      SK: `KEY#user-1#task.complete#${scope.key}`,
      fingerprint: 'fp',
      state: 'pending',
      ttl: Math.floor(now.getTime() / 1000) + IDEMPOTENCY_TTL_SECONDS,
    });
    expect(put.input.ConditionExpression).toContain('attribute_not_exists(PK)');
    expect(put.input.ExpressionAttributeValues[':staleBefore']).toBe(
      new Date(now.getTime() - PENDING_STALE_MS).toISOString()
    );
  });

  it('replays a finished request with the same fingerprint', async () => {
    send.mockRejectedValueOnce(conditionFailed()).mockResolvedValueOnce({
      Item: { fingerprint: 'fp', state: 'done', statusCode: 200, body: '{"id":"t1"}' },
    });
    await expect(reserveKey(scope, 'fp')).resolves.toEqual({
      status: 'replay',
      statusCode: 200,
      body: '{"id":"t1"}',
    });
    const get = send.mock.calls[1][0] as FakeCommand;
    expect(get.kind).toBe('Get');
    expect(get.input.ConsistentRead).toBe(true);
  });

  it('refuses a reused key whose request differs', async () => {
    send.mockRejectedValueOnce(conditionFailed()).mockResolvedValueOnce({
      Item: { fingerprint: 'other', state: 'done', statusCode: 200, body: '{}' },
    });
    await expect(reserveKey(scope, 'fp')).resolves.toEqual({ status: 'mismatch' });
  });

  it('reports a request that is still running, and a key swept between the two calls', async () => {
    send.mockRejectedValueOnce(conditionFailed()).mockResolvedValueOnce({
      Item: { fingerprint: 'fp', state: 'pending' },
    });
    await expect(reserveKey(scope, 'fp')).resolves.toEqual({ status: 'in_progress' });

    send.mockRejectedValueOnce(conditionFailed()).mockResolvedValueOnce({});
    await expect(reserveKey(scope, 'fp')).resolves.toEqual({ status: 'in_progress' });
  });

  it('rethrows anything that is not a failed condition', async () => {
    send.mockRejectedValueOnce(new Error('throttled'));
    await expect(reserveKey(scope, 'fp')).rejects.toThrow('throttled');
  });
});

describe('recordResult / releaseKey', () => {
  it('stores the response against the key', async () => {
    send.mockResolvedValueOnce({});
    await recordResult(scope, 200, '{"ok":true}');
    const update = send.mock.calls[0][0] as FakeCommand;
    expect(update.kind).toBe('Update');
    expect(update.input.ExpressionAttributeValues).toMatchObject({
      ':done': 'done',
      ':statusCode': 200,
      ':body': '{"ok":true}',
    });
  });

  it('only deletes a reservation that is still pending', async () => {
    send.mockResolvedValueOnce({});
    await releaseKey(scope);
    const del = send.mock.calls[0][0] as FakeCommand;
    expect(del.kind).toBe('Delete');
    expect(del.input.ConditionExpression).toBe('#state = :pending');
  });
});
