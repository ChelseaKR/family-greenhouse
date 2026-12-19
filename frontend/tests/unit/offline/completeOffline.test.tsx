/**
 * Completing a task with no connection (#666): the completion is saved on the
 * device instead of sent, a completion whose request got no answer is saved
 * under the key it was sent with, and the "Saved on this device" list shows,
 * syncs and announces it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import type { ReactNode } from 'react';
import { useCompleteTaskMutation } from '@/features/tasks/taskMutations';
import { OfflineQueuePanel } from '@/offline/OfflineQueuePanel';
import {
  createMemoryStorage,
  createOfflineQueue,
  offlineQueue,
  resetOfflineQueueForTests,
} from '@/offline/queue';
import { useToastStore } from '@/store/toastStore';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

vi.mock('@/services/nativeHaptics', () => ({ playHaptic: vi.fn() }));
vi.mock('@/services/nativeReview', () => ({ noteCareDoneInBackground: vi.fn() }));

const API = 'http://localhost:4000';

const task = {
  id: 't1',
  plantId: 'p1',
  plantName: 'Fern',
  type: 'water',
  frequency: 7,
  lastCompleted: '2026-12-02T08:00:00.000Z',
  nextDue: '2026-12-09T08:00:00.000Z',
  assignedTo: null,
  assignedToName: null,
  notes: null,
  createdBy: 'u1',
  createdAt: '',
};

let client: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  client.setQueryData(['tasks', 'hh-1'], [task]);
  resetOfflineQueueForTests(createOfflineQueue(Promise.resolve(createMemoryStorage())));
  useToastStore.setState({ toasts: [] });
  useAuthStore.setState({
    user: { id: 'u1', email: 'u@example.com', name: 'Me', householdId: 'hh-1' } as never,
    isAuthenticated: true,
  });
});

afterEach(() => {
  onlineManager.setOnline(true);
  resetOfflineQueueForTests();
});

describe('completing a task offline', () => {
  it('saves it on the device, sends nothing, and says it is waiting to sync', async () => {
    const posted = vi.fn();
    server.use(
      http.post(`${API}/tasks/t1/complete`, () => {
        posted();
        return HttpResponse.json(task);
      })
    );
    onlineManager.setOnline(false);
    const { result } = renderHook(() => useCompleteTaskMutation('hh-1'), { wrapper });

    act(() => result.current.mutate({ taskId: 't1', expectedNextDue: task.nextDue }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data).toEqual({ kind: 'queued', created: true });
    expect(posted).not.toHaveBeenCalled();
    expect(offlineQueue().items()).toEqual([
      expect.objectContaining({
        taskId: 't1',
        expectedNextDue: task.nextDue,
        plantName: 'Fern',
        taskType: 'water',
        // The task as it was before the optimistic patch moved it.
        observedLastCompleted: task.lastCompleted,
        state: 'queued',
      }),
    ]);
    expect(useToastStore.getState().toasts).toContainEqual(
      expect.objectContaining({
        message: "Saved on this device. It will sync when you're back online.",
      })
    );
    // Never the "done" toast for a completion the household has not received.
    expect(useToastStore.getState().toasts).not.toContainEqual(
      expect.objectContaining({ variant: 'success' })
    );
  });

  it('queues a completion whose request got no answer under the key it was sent with', async () => {
    const keys: string[] = [];
    server.use(
      http.post(`${API}/tasks/t1/complete`, async ({ request }) => {
        keys.push(((await request.json()) as { idempotencyKey: string }).idempotencyKey);
        return HttpResponse.error();
      })
    );
    const { result } = renderHook(() => useCompleteTaskMutation('hh-1'), { wrapper });

    act(() => result.current.mutate({ taskId: 't1', expectedNextDue: task.nextDue }));

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(keys).toHaveLength(1);
    expect(
      offlineQueue()
        .items()
        .map((item) => item.id)
    ).toEqual(keys);
  });

  it('online, says who did it when the occurrence had already moved', async () => {
    server.use(
      http.post(`${API}/tasks/t1/complete`, () =>
        HttpResponse.json(
          {
            message: 'conflict',
            details: {
              code: 'TASK_CONFLICT',
              currentNextDue: '2026-12-16T08:10:00.000Z',
              lastCompletion: {
                completedBy: 'u2',
                completedByName: 'Sam',
                completedAt: new Date().toISOString(),
              },
            },
          },
          { status: 409 }
        )
      )
    );
    const { result } = renderHook(() => useCompleteTaskMutation('hh-1'), { wrapper });

    act(() => result.current.mutate({ taskId: 't1', expectedNextDue: task.nextDue }));

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(useToastStore.getState().toasts).toContainEqual(
      expect.objectContaining({ message: 'Sam already did this just now. Yours was not logged.' })
    );
    expect(offlineQueue().items()).toEqual([]);
  });
});

describe('OfflineQueuePanel', () => {
  it('lists a queued completion, then syncs it once online and announces it', async () => {
    const bodies: unknown[] = [];
    server.use(
      http.post(`${API}/tasks/t1/complete`, async ({ request }) => {
        bodies.push(await request.json());
        return HttpResponse.json({ ...task, nextDue: '2026-12-16T09:00:00.000Z' });
      })
    );
    onlineManager.setOnline(false);
    const { item } = await offlineQueue().enqueue({
      userId: 'u1',
      householdId: 'hh-1',
      taskId: 't1',
      expectedNextDue: task.nextDue,
      taskType: 'water',
      plantName: 'Fern',
    });

    render(<OfflineQueuePanel />, { wrapper });

    expect(await screen.findByRole('heading', { name: 'Saved on this device' })).toBeVisible();
    expect(screen.getByText('Water, Fern')).toBeVisible();
    expect(screen.getByText('Waiting to sync')).toBeVisible();
    const status = screen.getByTestId('offline-queue-announcement');
    expect(status).toHaveAttribute('role', 'status');
    expect(status).toHaveTextContent('');

    act(() => onlineManager.setOnline(true));

    await waitFor(() => expect(status).toHaveTextContent('1 saved completion synced.'));
    expect(bodies).toEqual([{ expectedNextDue: task.nextDue, idempotencyKey: item.id }]);
    expect(screen.queryByTestId('offline-queue')).toBeNull();
    // The server's copy replaced the task on screen.
    expect(client.getQueryData<(typeof task)[]>(['tasks', 'hh-1'])?.[0].nextDue).toBe(
      '2026-12-16T09:00:00.000Z'
    );
  });

  it('shows a conflict in words and lets the member dismiss it', async () => {
    server.use(
      http.post(`${API}/tasks/t1/complete`, () =>
        HttpResponse.json({ message: 'Task not found' }, { status: 404 })
      )
    );
    await offlineQueue().enqueue({
      userId: 'u1',
      householdId: 'hh-1',
      taskId: 't1',
      expectedNextDue: task.nextDue,
      taskType: 'water',
      plantName: 'Fern',
    });

    render(<OfflineQueuePanel />, { wrapper });

    expect(await screen.findByText('Not applied: this task was deleted.')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByTestId('offline-queue-announcement')).toHaveTextContent(
        '1 saved completion was not applied.'
      )
    );
    await userEvent.click(screen.getByRole('button', { name: 'Dismiss: Water, Fern' }));
    await waitFor(() => expect(screen.queryByTestId('offline-queue')).toBeNull());
  });

  it("does not show another member's saved completions", async () => {
    onlineManager.setOnline(false);
    await offlineQueue().enqueue({
      userId: 'someone-else',
      householdId: 'hh-1',
      taskId: 't1',
      expectedNextDue: task.nextDue,
    });
    render(<OfflineQueuePanel />, { wrapper });
    await act(async () => {
      await offlineQueue().ready;
    });
    expect(screen.queryByTestId('offline-queue')).toBeNull();
  });
});
