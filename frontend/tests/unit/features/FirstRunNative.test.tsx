import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { axe, toHaveNoViolations } from 'jest-axe';
import { http, HttpResponse } from 'msw';
import { WelcomeFlow } from '@/features/onboarding/WelcomeFlow';
import { useAuthStore } from '@/store/authStore';
import { usePrefsStore } from '@/store/prefsStore';
import { server } from '../../msw/server';

expect.extend(toHaveNoViolations);

/**
 * The first plant step inside the iPhone and Android apps: a list and the
 * platform's own action sheet. It must save exactly what the website's cards
 * save, and nothing when the sheet is dismissed.
 */
const native = vi.hoisted(() => ({
  asked: [] as Array<{ title?: string; options: Array<{ id: string; title: string }> }>,
  answers: [] as Array<string | null>,
}));
vi.mock('@/services/nativePresent', () => ({
  chooseFromMenu: (input: { title?: string; options: Array<{ id: string; title: string }> }) => {
    native.asked.push(input);
    return Promise.resolve(native.answers.shift() ?? null);
  },
}));
vi.mock('@/services/nativeHaptics', () => ({ playHaptic: vi.fn() }));

const API = 'http://localhost:4000';
let plants: Array<Record<string, unknown>> = [];
let tasks: Array<Record<string, unknown>> = [];

function pretendApp() {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    PluginHeaders: [
      { name: 'NativeChrome', methods: ['update', 'present'].map((name) => ({ name })) },
    ],
  };
}

function renderFirstRun() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/welcome']}>
        <Routes>
          <Route path="/welcome" element={<WelcomeFlow />} />
          <Route path="/dashboard" element={<h1>Dashboard</h1>} />
          <Route path="/plants/new" element={<h1>Add a new plant</h1>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  window.scrollTo = vi.fn() as never;
  native.asked.length = 0;
  native.answers.length = 0;
  plants = [];
  tasks = [];
  pretendApp();
  useAuthStore.setState({
    user: {
      id: 'u1',
      email: 'chelsea@example.com',
      name: 'Chelsea',
      householdId: 'hh-1',
      householdRole: 'admin',
    },
    idToken: 'id-1',
    accessToken: 'a',
    isAuthenticated: true,
    isLoading: false,
  } as never);
  usePrefsStore.setState({ welcomeSeen: false });
  server.use(
    http.get(`${API}/plants`, () => HttpResponse.json([])),
    http.get(`${API}/me/households`, () =>
      HttpResponse.json([{ householdId: 'hh-1', name: 'Home', role: 'admin', joinedAt: '' }])
    ),
    http.get(`${API}/tasks/templates`, () => HttpResponse.json([])),
    http.post(`${API}/plants`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      plants.push(body);
      return HttpResponse.json({ id: 'p-new', name: body.name, householdId: 'hh-1' });
    }),
    http.post(`${API}/tasks`, async ({ request }) => {
      const body = (await request.json()) as Record<string, unknown>;
      tasks.push(body);
      return HttpResponse.json({ id: 't-new', ...body });
    })
  );
});

afterEach(() => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

describe('the first plant step in the apps', () => {
  it('asks when it was watered in the platform’s sheet, then saves the plant', async () => {
    native.answers.push('recent');
    const user = userEvent.setup();
    renderFirstRun();
    await user.click(await screen.findByRole('button', { name: /^snake plant/i }));

    expect(await screen.findByRole('heading', { name: /share the care/i })).toBeVisible();
    expect(native.asked).toHaveLength(1);
    expect(native.asked[0].title).toBe('Snake plant: when did you last water it?');
    expect(native.asked[0].options.map((o) => o.id)).toEqual(['recent', 'while_ago', 'unsure']);
    expect(plants).toEqual([{ name: 'Snake plant', species: 'Dracaena trifasciata' }]);
    expect(tasks[0]).toMatchObject({ plantId: 'p-new', type: 'water', frequency: 14 });
  });

  it('saves nothing when the sheet is dismissed', async () => {
    native.answers.push(null);
    const user = userEvent.setup();
    renderFirstRun();
    await user.click(await screen.findByRole('button', { name: /^pothos/i }));

    await waitFor(() => expect(native.asked).toHaveLength(1));
    expect(await screen.findByRole('button', { name: /^pothos/i })).toBeEnabled();
    expect(plants).toEqual([]);
  });

  it('has no card, logo or sidebar wording, and keeps Skip on screen', async () => {
    renderFirstRun();
    await screen.findByRole('heading', { name: /add your first plant/i });
    expect(screen.queryByText(/sidebar/i)).toBeNull();
    expect(screen.queryByLabelText(/plant name/i)).toBeNull();
    expect(screen.getByText('Step 1 of 2')).toBeVisible();
    expect(screen.getByRole('button', { name: /skip for now/i })).toBeEnabled();
  });

  it('types another plant on its own screen, and Back returns to the list', async () => {
    const user = userEvent.setup();
    renderFirstRun();
    await user.click(await screen.findByRole('button', { name: /^something else/i }));
    const title = await screen.findByRole('heading', { name: /name your plant/i });
    expect(title).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Plants' }));
    expect(await screen.findByRole('heading', { name: /add your first plant/i })).toHaveFocus();

    await user.click(screen.getByRole('button', { name: /^something else/i }));
    await user.type(await screen.findByLabelText(/plant name/i), 'Fern by the sink');
    await user.click(screen.getByRole('radio', { name: /every 4 days/i }));
    await user.click(screen.getByRole('button', { name: 'Add plant' }));
    expect(await screen.findByRole('heading', { name: /share the care/i })).toBeVisible();
    expect(plants).toEqual([{ name: 'Fern by the sink' }]);
    expect(tasks[0]).toMatchObject({ type: 'water', frequency: 4 });
  });

  it('shows the invite step as a screen too, with one way on until there is a link', async () => {
    native.answers.push('recent');
    const user = userEvent.setup();
    const { container } = renderFirstRun();
    await user.click(await screen.findByRole('button', { name: /^snake plant/i }));

    const title = await screen.findByRole('heading', { name: /share the care/i });
    await waitFor(() => expect(title).toHaveFocus());
    expect(screen.getByText('Step 2 of 2')).toBeVisible();
    expect(screen.queryByText(/sidebar|^welcome, /i)).toBeNull();
    expect(screen.getByRole('button', { name: /create an invite link/i })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /go to my dashboard/i })).toBeNull();
    expect((await axe(container)).violations).toEqual([]);

    await user.click(screen.getByRole('button', { name: /just me/i }));
    expect(await screen.findByRole('heading', { name: 'Dashboard' })).toBeVisible();
  });

  it('has no structural accessibility violations on either screen', async () => {
    const user = userEvent.setup();
    const { container } = renderFirstRun();
    await user.click(await screen.findByRole('button', { name: /^something else/i }));
    await screen.findByRole('heading', { name: /name your plant/i });
    expect((await axe(container)).violations).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Plants' }));
    await screen.findByRole('heading', { name: /add your first plant/i });
    expect((await axe(container)).violations).toEqual([]);
  });
});
