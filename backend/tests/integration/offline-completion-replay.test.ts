/**
 * Keyed task completions (#666) against the mock dev server, which the
 * Playwright offline-queue spec runs against: a replay applies nothing new, a
 * reused key with another body is refused, and a completion queued against an
 * occurrence somebody else already completed is answered with who and when.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from '../support/request';
import { app, db, resetDb, seedHouseholdId, seedTaskId } from '../../src/local-server';

const REQUEST_ID = '0b7f9a2c-1d3e-4f5a-8b6c-7d8e9f0a1b2c';

async function login(): Promise<string> {
  const res = await request(app)
    .post('/auth/login')
    .send({ email: 'test@example.com', password: 'password123' });
  expect(res.status).toBe(200);
  return res.body.accessToken as string;
}

const completionsOfSeedTask = () =>
  [...db.completions.values()].filter((c) => c.taskId === seedTaskId);

const originalLog = console.log;
beforeEach(() => {
  resetDb();
  console.log = () => {};
});
afterEach(() => {
  console.log = originalLog;
});

describe('POST /tasks/:id/complete with an idempotency key', () => {
  it('applies once; the same request again replays the answer and writes nothing', async () => {
    const token = await login();
    const seen = db.tasks.get(seedTaskId)!.nextDue;
    const send = () =>
      request(app)
        .post(`/tasks/${seedTaskId}/complete`)
        .set('Authorization', `Bearer ${token}`)
        .send({ expectedNextDue: seen, idempotencyKey: REQUEST_ID });

    const first = await send();
    expect(first.status).toBe(200);
    expect(completionsOfSeedTask()).toHaveLength(1);
    expect(completionsOfSeedTask()[0].clientRequestId).toBe(REQUEST_ID);

    const again = await send();
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.nextDue).toBe(first.body.nextDue);
    expect(completionsOfSeedTask()).toHaveLength(1);
  });

  it('refuses the same key with a different body', async () => {
    const token = await login();
    const seen = db.tasks.get(seedTaskId)!.nextDue;
    await request(app)
      .post(`/tasks/${seedTaskId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expectedNextDue: seen, idempotencyKey: REQUEST_ID })
      .expect(200);

    const reused = await request(app)
      .post(`/tasks/${seedTaskId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expectedNextDue: seen, idempotencyKey: REQUEST_ID, notes: 'another request' });
    expect(reused.status).toBe(422);
    expect(reused.body.details.code).toBe('IDEMPOTENCY_KEY_REUSED');
    expect(completionsOfSeedTask()).toHaveLength(1);
  });

  it('names the member who completed the occurrence first', async () => {
    const token = await login();
    const seen = db.tasks.get(seedTaskId)!.nextDue;
    // Another member completed this occurrence while the device was offline.
    db.completions.set('c-sam', {
      id: 'c-sam',
      householdId: seedHouseholdId,
      plantId: db.tasks.get(seedTaskId)!.plantId,
      taskId: seedTaskId,
      taskType: 'water',
      completedBy: 'someone-else',
      completedByName: 'Sam',
      completedAt: '2026-12-09T08:10:00.000Z',
      notes: null,
    });
    db.tasks.get(seedTaskId)!.nextDue = '2026-12-16T08:10:00.000Z';

    const res = await request(app)
      .post(`/tasks/${seedTaskId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expectedNextDue: seen, idempotencyKey: REQUEST_ID });

    expect(res.status).toBe(409);
    expect(res.body.details).toMatchObject({
      code: 'TASK_CONFLICT',
      lastCompletion: { completedByName: 'Sam', completedAt: '2026-12-09T08:10:00.000Z' },
    });
    expect(completionsOfSeedTask()).toHaveLength(1);
  });

  it('keeps the unkeyed stale retry a silent 200 no-op', async () => {
    const token = await login();
    const res = await request(app)
      .post(`/tasks/${seedTaskId}/complete`)
      .set('Authorization', `Bearer ${token}`)
      .send({ expectedNextDue: '2020-01-01T00:00:00.000Z' });
    expect(res.status).toBe(200);
    expect(completionsOfSeedTask()).toHaveLength(0);
  });
});
