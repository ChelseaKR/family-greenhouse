import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DashboardPage } from '@/features/dashboard/DashboardPage';
import { TasksPage } from '@/features/tasks/TasksPage';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../../msw/server';

/**
 * An app left open overnight. The iPhone keeps the web view alive, so the
 * same mounted page is what the person sees in the morning, and it still
 * filed today's work under "Tomorrow".
 */
const API = 'http://localhost:4000';
const EVENING = new Date(2026, 5, 10, 21, 0, 0);
const MORNING = new Date(2026, 5, 11, 8, 0, 0);

const task = {
  id: 't1',
  plantId: 'p1',
  plantName: 'Fern',
  type: 'water',
  customType: null,
  frequency: 7,
  lastCompleted: null,
  nextDue: new Date(2026, 5, 11, 12, 0, 0).toISOString(),
  assignedTo: null,
  assignedToName: null,
  assignmentSource: null,
  notes: null,
  createdBy: 'u1',
  createdAt: '',
};

function show(page: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>{page}</MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: EVENING });
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query === '(max-width: 639px)',
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  useAuthStore.setState({
    isAuthenticated: true,
    activeHouseholdId: null,
    user: {
      id: 'u1',
      email: 'a@example.com',
      name: 'A',
      householdId: 'hh-1',
      householdRole: 'admin',
    },
  } as never);
  server.use(
    http.get(`${API}/tasks`, () => HttpResponse.json([task])),
    http.get(`${API}/tasks/upcoming`, () => HttpResponse.json([task])),
    http.get(`${API}/plants`, () => HttpResponse.json([])),
    http.get(`${API}/spaces`, () => HttpResponse.json([])),
    http.get(`${API}/households/hh-1/climate`, () => HttpResponse.json({ status: 'no_location' })),
    http.get(`${API}/households/hh-1/activity`, () => HttpResponse.json([]))
  );
});
afterEach(() => vi.useRealTimers());

/** The phone was asleep: timers did not run, then the app came back. */
function reopenInTheMorning() {
  act(() => {
    vi.setSystemTime(MORNING);
    document.dispatchEvent(new Event('visibilitychange'));
  });
}

describe('a page left open past midnight', () => {
  it('moves tomorrow’s task into Today on the Tasks list when the app is reopened', async () => {
    show(<TasksPage />);
    expect(await screen.findByRole('button', { name: /^Upcoming 1$/ })).toBeInTheDocument();
    reopenInTheMorning();
    expect(await screen.findByRole('button', { name: /^Today 1$/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /^Fern, Water/ })).toBeInTheDocument();
  });

  it('moves it over at midnight while the app is on screen', async () => {
    show(<TasksPage />);
    await screen.findByRole('button', { name: /^Upcoming 1$/ });
    act(() => {
      vi.advanceTimersByTime(3 * 60 * 60 * 1000 + 1000);
    });
    expect(await screen.findByRole('button', { name: /^Today 1$/ })).toBeInTheDocument();
  });

  it('puts it in the to-do list on Home', async () => {
    show(<DashboardPage />);
    expect(await screen.findByText(/later this week|coming up/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /claim/i })).not.toBeInTheDocument();
    reopenInTheMorning();
    expect(await screen.findByRole('button', { name: /claim/i })).toBeInTheDocument();
  });
});
