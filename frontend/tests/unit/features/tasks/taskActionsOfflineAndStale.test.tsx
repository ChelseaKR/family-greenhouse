import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import {
  useAskFamilyMutation,
  useClaimTaskMutation,
  useSkipCycleMutation,
  useUnclaimTaskMutation,
} from '@/features/tasks/taskMutations';
import { taskService } from '@/services/taskService';
import type { Task } from '@/services/plantService';
import { useAuthStore } from '@/store/authStore';
import { useToastStore } from '@/store/toastStore';

const task = {
  id: 't1',
  plantId: 'p1',
  plantName: 'Fern',
  type: 'water',
  frequency: 7,
  lastCompleted: null,
  nextDue: '2026-09-06T08:00:00.000Z',
  assignedTo: null,
  assignedToName: null,
  notes: null,
  createdBy: 'u1',
  createdAt: '',
} as unknown as Task;

const OFFLINE = "You're offline. Nothing was saved. Try again once you're connected.";
let client: QueryClient;
const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const lastToast = () => useToastStore.getState().toasts.at(-1)?.message;

beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { staleTime: 300_000 } } });
  useToastStore.setState({ toasts: [] });
  useAuthStore.setState({ user: { id: 'u1', name: 'Sam', householdId: 'hh-1' } } as never);
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.restoreAllMocks();
});

describe('task actions while offline', () => {
  beforeEach(() => onlineManager.setOnline(false));

  it.each([
    ['skip', () => useSkipCycleMutation('hh-1'), { task, reason: 'rain' }, 'snoozeTask'],
    ['ask', () => useAskFamilyMutation('hh-1'), { task }, 'askFamily'],
    ['claim', () => useClaimTaskMutation('hh-1'), 't1', 'claimTask'],
    ['unclaim', () => useUnclaimTaskMutation('hh-1'), 't1', 'unclaimTask'],
  ] as const)(
    '%s says nothing was saved, and undoes what it showed',
    async (_n, hook, vars, call) => {
      const send = vi.spyOn(taskService, call).mockResolvedValue(task as never);
      client.setQueryData(['tasks', 'hh-1'], [task]);
      const { result } = renderHook(hook as () => { mutate: (v: unknown) => void }, { wrapper });
      act(() => result.current.mutate(vars));
      await waitFor(() => expect(lastToast()).toBe(OFFLINE));
      expect(client.getQueryData(['tasks', 'hh-1'])).toEqual([task]);
      expect(send).not.toHaveBeenCalled();
    }
  );
});

describe('the plant page after a task action elsewhere', () => {
  it.each([
    ['skip', () => useSkipCycleMutation('hh-1'), { task, reason: 'rain' }, 'snoozeTask'],
    ['claim', () => useClaimTaskMutation('hh-1'), 't1', 'claimTask'],
    ['unclaim', () => useUnclaimTaskMutation('hh-1'), 't1', 'unclaimTask'],
  ] as const)('is read again when next opened after a %s', async (_n, hook, vars, call) => {
    vi.spyOn(taskService, call).mockResolvedValue(task as never);
    client.setQueryData(['plants', 'hh-1', 'p1'], { id: 'p1', upcomingTasks: [task] });
    client.setQueryData(['household', 'hh-1', 'activity'], []);
    const { result } = renderHook(hook as () => { mutate: (v: unknown) => void }, { wrapper });
    act(() => result.current.mutate(vars));
    await waitFor(() => expect(useToastStore.getState().toasts).toHaveLength(1));
    await waitFor(() =>
      expect(client.getQueryState(['plants', 'hh-1', 'p1'])?.isInvalidated).toBe(true)
    );
    expect(client.getQueryState(['household', 'hh-1', 'activity'])?.isInvalidated).toBe(true);
  });
});
