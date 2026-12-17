/**
 * POST /tasks/{id}/complete with an idempotency key — the offline queue's
 * replay path (#666). The unkeyed path is covered in tasks.test.ts and is
 * unchanged.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { APIGatewayProxyEvent, APIGatewayProxyResult, Context } from 'aws-lambda';

vi.mock('../../../src/services/taskService.js');
vi.mock('../../../src/services/trashService.js');
vi.mock('../../../src/services/askFamily.js');
vi.mock('../../../src/services/plantService.js');
vi.mock('../../../src/services/spaceService.js');
vi.mock('../../../src/services/idempotency.js');
vi.mock('../../../src/services/activity.js', () => ({ recordActivity: vi.fn() }));
vi.mock('../../../src/services/billing.js', () => ({
  getHouseholdSubscription: vi.fn(async () => ({ planId: 'seedling' })),
}));
vi.mock('../../../src/services/doubleCare.js');
vi.mock('../../../src/services/householdEmails.js', () => ({
  notifyCoveredCompletion: vi.fn(async () => 'queued'),
  notifyCoverageAssigned: vi.fn(async () => 'queued'),
}));
vi.mock('../../../src/services/householdService.js', () => ({
  getMemberByUserId: vi.fn(async () => ({
    householdId: 'hh-1',
    userId: 'user-1',
    name: 'Tester',
    email: 'a@b.com',
    role: 'admin',
    joinedAt: '',
  })),
}));

import * as taskService from '../../../src/services/taskService.js';
import * as idempotency from '../../../src/services/idempotency.js';
import * as householdEmails from '../../../src/services/householdEmails.js';
import { completeTask } from '../../../src/handlers/tasks/handler.js';
import type { Task } from '../../../src/models/types.js';

const REQUEST_ID = '7d4c1f0e-8a2b-4c3d-9e5f-0a1b2c3d4e5f';
const SEEN_DUE = '2026-12-09T08:00:00.000Z';

const task: Task = {
  id: 't1',
  householdId: 'hh-1',
  plantId: 'p1',
  plantName: 'Pothos',
  type: 'water',
  customType: null,
  frequency: 7,
  lastCompleted: '2026-12-09T09:00:00.000Z',
  nextDue: '2026-12-16T09:00:00.000Z',
  assignedTo: null,
  assignedToName: null,
  notes: null,
  createdBy: '',
  createdAt: '',
};

function call(body: Record<string, unknown>) {
  const event = {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    httpMethod: 'POST',
    isBase64Encoded: false,
    multiValueHeaders: {},
    multiValueQueryStringParameters: null,
    path: '/tasks/t1/complete',
    pathParameters: { id: 't1' },
    queryStringParameters: null,
    requestContext: {
      authorizer: {
        claims: {
          sub: 'user-1',
          email: 'a@b.com',
          'custom:household_id': 'hh-1',
          'custom:household_role': 'admin',
        },
      },
    } as unknown as APIGatewayProxyEvent['requestContext'],
    resource: '/',
    stageVariables: null,
  } as APIGatewayProxyEvent;
  return completeTask(event, {} as Context, () => {}) as Promise<APIGatewayProxyResult>;
}

const keyed = { expectedNextDue: SEEN_DUE, idempotencyKey: REQUEST_ID };

describe('completeTask with an idempotency key', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(idempotency.requestFingerprint).mockImplementation((r) => JSON.stringify(r));
    vi.mocked(idempotency.reserveKey).mockResolvedValue({ status: 'reserved' });
    vi.mocked(idempotency.recordResult).mockResolvedValue();
    vi.mocked(idempotency.releaseKey).mockResolvedValue();
  });

  it('completes once, tags the completion with the key, and remembers the answer', async () => {
    vi.mocked(taskService.completeTaskWithOutcome).mockResolvedValueOnce({ task, changed: true });

    const res = await call(keyed);

    expect(res.statusCode).toBe(200);
    expect(taskService.completeTaskWithOutcome).toHaveBeenCalledWith(
      'hh-1',
      't1',
      'user-1',
      'Tester',
      undefined,
      SEEN_DUE,
      { duplicateOfCompletionId: undefined, clientRequestId: REQUEST_ID }
    );
    expect(idempotency.reserveKey).toHaveBeenCalledWith(
      { householdId: 'hh-1', userId: 'user-1', route: 'task.complete', key: REQUEST_ID },
      expect.any(String)
    );
    expect(idempotency.recordResult).toHaveBeenCalledWith(
      expect.objectContaining({ key: REQUEST_ID }),
      200,
      res.body
    );
    expect(householdEmails.notifyCoveredCompletion).toHaveBeenCalledTimes(1);
  });

  it('replays the stored answer for a repeat and writes nothing', async () => {
    vi.mocked(idempotency.reserveKey).mockResolvedValueOnce({
      status: 'replay',
      statusCode: 200,
      body: JSON.stringify(task),
    });

    const res = await call(keyed);

    expect(res.statusCode).toBe(200);
    expect(res.headers?.['Idempotent-Replayed']).toBe('true');
    expect(JSON.parse(res.body)).toEqual(task);
    expect(taskService.completeTaskWithOutcome).not.toHaveBeenCalled();
    expect(taskService.completeTask).not.toHaveBeenCalled();
    expect(householdEmails.notifyCoveredCompletion).not.toHaveBeenCalled();
  });

  it('refuses a reused key whose request differs with 422', async () => {
    vi.mocked(idempotency.reserveKey).mockResolvedValueOnce({ status: 'mismatch' });
    const res = await call({ ...keyed, notes: 'different' });
    expect(res.statusCode).toBe(422);
    expect(JSON.parse(res.body).details.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(taskService.completeTaskWithOutcome).not.toHaveBeenCalled();
  });

  it('answers 409 IDEMPOTENCY_IN_PROGRESS while the first attempt is still running', async () => {
    vi.mocked(idempotency.reserveKey).mockResolvedValueOnce({ status: 'in_progress' });
    const res = await call(keyed);
    expect(res.statusCode).toBe(409);
    expect(JSON.parse(res.body).details.code).toBe('IDEMPOTENCY_IN_PROGRESS');
  });

  it('answers 409 TASK_CONFLICT naming who completed it when the occurrence moved', async () => {
    vi.mocked(taskService.completeTaskWithOutcome).mockResolvedValueOnce({ task, changed: false });
    vi.mocked(taskService.getTaskCompletions).mockResolvedValueOnce([
      {
        id: 'c-sam',
        householdId: 'hh-1',
        plantId: 'p1',
        taskId: 't1',
        taskType: 'water',
        completedBy: 'user-2',
        completedByName: 'Sam',
        completedAt: '2026-12-09T09:00:00.000Z',
        notes: null,
      },
    ]);

    const res = await call(keyed);

    expect(res.statusCode).toBe(409);
    const body = JSON.parse(res.body);
    expect(body.details).toMatchObject({
      code: 'TASK_CONFLICT',
      lastCompletion: { completedByName: 'Sam', completedAt: '2026-12-09T09:00:00.000Z' },
    });
    // A conflict is not remembered: the key goes back so a retry recomputes.
    expect(idempotency.releaseKey).toHaveBeenCalledTimes(1);
    expect(idempotency.recordResult).not.toHaveBeenCalled();
    expect(householdEmails.notifyCoveredCompletion).not.toHaveBeenCalled();
  });

  it("answers 200 when the newest completion is this key's own (its answer was lost)", async () => {
    vi.mocked(taskService.completeTaskWithOutcome).mockResolvedValueOnce({ task, changed: false });
    vi.mocked(taskService.getTaskCompletions).mockResolvedValueOnce([
      {
        id: 'c-mine',
        householdId: 'hh-1',
        plantId: 'p1',
        taskId: 't1',
        taskType: 'water',
        completedBy: 'user-1',
        completedByName: 'Tester',
        completedAt: '2026-12-09T09:00:00.000Z',
        notes: null,
        clientRequestId: REQUEST_ID,
      },
    ]);

    const res = await call(keyed);

    expect(res.statusCode).toBe(200);
    expect(householdEmails.notifyCoveredCompletion).not.toHaveBeenCalled();
  });

  it('answers 404 for a deleted task and gives the key back', async () => {
    vi.mocked(taskService.completeTaskWithOutcome).mockResolvedValueOnce(null);
    const res = await call(keyed);
    expect(res.statusCode).toBe(404);
    expect(idempotency.releaseKey).toHaveBeenCalledTimes(1);
  });

  it('gives the key back after a server error so the retry can run', async () => {
    vi.mocked(taskService.completeTaskWithOutcome).mockRejectedValueOnce(new Error('ddb down'));
    const res = await call(keyed);
    expect(res.statusCode).toBe(500);
    expect(idempotency.releaseKey).toHaveBeenCalledTimes(1);
    expect(idempotency.recordResult).not.toHaveBeenCalled();
  });

  it('still answers 200 when the answer cannot be stored', async () => {
    vi.mocked(taskService.completeTaskWithOutcome).mockResolvedValueOnce({ task, changed: true });
    vi.mocked(idempotency.recordResult).mockRejectedValueOnce(new Error('throttled'));
    const res = await call(keyed);
    expect(res.statusCode).toBe(200);
  });

  it('requires expectedNextDue with a key, and rejects a malformed key', async () => {
    expect((await call({ idempotencyKey: REQUEST_ID })).statusCode).toBe(400);
    expect((await call({ expectedNextDue: SEEN_DUE, idempotencyKey: 'short' })).statusCode).toBe(
      400
    );
    expect(idempotency.reserveKey).not.toHaveBeenCalled();
  });

  it('leaves an unkeyed completion on the historical path (no key store, no conflict)', async () => {
    vi.mocked(taskService.completeTask).mockResolvedValueOnce(task);
    const res = await call({ expectedNextDue: SEEN_DUE });
    expect(res.statusCode).toBe(200);
    expect(idempotency.reserveKey).not.toHaveBeenCalled();
    expect(taskService.completeTaskWithOutcome).not.toHaveBeenCalled();
  });
});
