import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { ShareCuttingDialog } from '@/features/plants/ShareCuttingDialog';
import { HouseholdPage } from '@/features/household/HouseholdPage';
import { SitterLinksCard } from '@/features/household/SitterLinksCard';
import { CaretakerSeatsCard } from '@/features/household/CaretakerSeatsCard';
import { InviteStep } from '@/features/onboarding/InviteStep';
import { useAuthStore } from '@/store/authStore';
import { useToastStore } from '@/store/toastStore';
import { server } from '../../msw/server';

/**
 * Making a link in the apps opens the system share sheet by itself. A link
 * that is shown once stays on the page afterwards, however the sheet ended.
 * On the website nothing opens: the link and its Copy button are the flow.
 */
const share = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/share', () => ({
  Share: { share, canShare: () => Promise.resolve({ value: true }) },
}));

const API = 'http://localhost:4000';
const DAY = 86_400_000;
const inDays = (n: number) => new Date(Date.now() + n * DAY).toISOString();

function pretendApp() {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
  };
}

function wrap(ui: ReactElement) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={client}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

let mints = 0;

beforeEach(() => {
  mints = 0;
  share.mockReset();
  share.mockResolvedValue({});
  useToastStore.setState({ toasts: [] });
  useAuthStore.setState({
    user: {
      id: 'u1',
      email: 'me@example.invalid',
      name: 'Me',
      householdId: 'hh-1',
      householdRole: 'admin',
    },
    isAuthenticated: true,
    isLoading: false,
  } as never);
  const plan = {
    id: 'garden',
    name: 'Garden',
    description: '',
    maxPlants: 500,
    maxMembers: 6,
    householdToolkit: true,
    features: { caretakerSeats: true },
  };
  server.use(
    http.get(`${API}/me/households`, () =>
      HttpResponse.json([{ householdId: 'hh-1', name: 'Home', role: 'admin', joinedAt: '' }])
    ),
    http.get(`${API}/households/hh-1`, () =>
      HttpResponse.json({
        id: 'hh-1',
        name: 'Home',
        createdAt: '',
        createdBy: 'u1',
        members: [{ userId: 'u1', name: 'Me', role: 'admin', joinedAt: '' }],
      })
    ),
    http.get(`${API}/households/hh-1/climate`, () => HttpResponse.json({ configured: false })),
    http.get(`${API}/households/hh-1/activity`, () => HttpResponse.json([])),
    http.get(`${API}/households/hh-1/audit`, () =>
      HttpResponse.json({ retentionDays: 30, items: [], nextCursor: null })
    ),
    http.get(`${API}/households/hh-1/sitter-links`, () => HttpResponse.json([])),
    http.get(`${API}/households/hh-1/caretakers`, () => HttpResponse.json([])),
    http.get(`${API}/tasks/vacation`, () => HttpResponse.json([])),
    http.get(`${API}/tasks`, () => HttpResponse.json([])),
    http.get(`${API}/plants`, () => HttpResponse.json([])),
    http.get(`${API}/billing/me`, () => HttpResponse.json({ planId: 'garden' })),
    http.get(`${API}/billing/plans`, () =>
      HttpResponse.json({
        paymentsAvailable: false,
        commercialHold: { active: false, effectiveDate: '' },
        plans: [plan],
      })
    ),
    http.post(`${API}/plants/p1/share`, () => {
      mints += 1;
      return HttpResponse.json({
        code: 'c1',
        url: 'https://familygreenhouse.net/shared/c1',
        expiresAt: inDays(14),
      });
    }),
    http.post(`${API}/households/hh-1/invites`, () =>
      HttpResponse.json({
        code: 'i1',
        url: 'https://familygreenhouse.net/join/i1',
        expiresAt: inDays(7),
      })
    ),
    http.post(`${API}/households/hh-1/sitter-links`, () =>
      HttpResponse.json({
        id: 'l1',
        label: 'Neighbor',
        status: 'active',
        url: 'https://familygreenhouse.net/sit/s1',
        startsAt: inDays(0),
        expiresAt: inDays(7),
      })
    ),
    http.post(`${API}/households/hh-1/caretakers`, () =>
      HttpResponse.json({
        id: 'c1',
        name: 'Dana',
        status: 'active',
        url: 'https://familygreenhouse.net/caretaker/c1',
        startsAt: inDays(0),
        expiresAt: inDays(30),
      })
    )
  );
});

afterEach(() => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  onlineManager.setOnline(true);
});

type User = ReturnType<typeof userEvent.setup>;
const screens: Array<{
  name: string;
  ui: () => ReactElement;
  create: (user: User) => Promise<void>;
  path: string;
  url: string;
}> = [
  {
    name: 'household invite',
    ui: () => <HouseholdPage />,
    create: async (user) =>
      user.click(await screen.findByRole('button', { name: /generate invite link/i })),
    path: 'invites',
    url: 'https://familygreenhouse.net/join/i1',
  },
  {
    name: 'plant-sitter link',
    ui: () => <SitterLinksCard householdId="hh-1" members={[]} />,
    create: async (user) =>
      user.click(await screen.findByRole('button', { name: /create sitter link/i })),
    path: 'sitter-links',
    url: 'https://familygreenhouse.net/sit/s1',
  },
  {
    name: 'caretaker seat',
    ui: () => <CaretakerSeatsCard householdId="hh-1" />,
    create: async (user) => {
      const field = await screen.findByRole('textbox');
      await user.type(field, 'Dana{Enter}');
    },
    path: 'caretakers',
    url: 'https://familygreenhouse.net/caretaker/c1',
  },
  {
    name: 'first-run invite',
    ui: () => (
      <InviteStep
        headingId="h"
        headingRef={null}
        householdId="hh-1"
        onSkip={vi.fn()}
        onFinish={vi.fn()}
      />
    ),
    create: async (user) =>
      user.click(await screen.findByRole('button', { name: /create an invite link/i })),
    path: 'invites',
    url: 'https://familygreenhouse.net/join/i1',
  },
];

describe.each(screens)('$name', ({ ui, create, path, url }) => {
  it('in the app, opens the share sheet once and keeps the link on the page', async () => {
    pretendApp();
    share.mockRejectedValue(new Error('Share canceled'));
    const user = userEvent.setup();
    render(wrap(ui()));
    await create(user);

    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(share).toHaveBeenCalledWith({ url, dialogTitle: 'Share link' });
    await settle();
    expect(share).toHaveBeenCalledTimes(1);
    expect(screen.getByDisplayValue(url)).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Share link' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(2));
    expect(share).toHaveBeenLastCalledWith({ url, dialogTitle: 'Share link' });
  });

  it('in the app, keeps the link on the page when the sheet cannot open', async () => {
    pretendApp();
    share.mockRejectedValue(new Error('Unable to share'));
    const user = userEvent.setup();
    render(wrap(ui()));
    await create(user);
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    expect(await screen.findByDisplayValue(url)).toBeVisible();
  });

  it('in the app, a refused link shows why and opens no sheet', async () => {
    pretendApp();
    server.use(
      http.post(`${API}/households/hh-1/${path}`, () =>
        HttpResponse.json({ message: 'Not right now' }, { status: 403 })
      )
    );
    const user = userEvent.setup();
    render(wrap(ui()));
    await create(user);
    expect(await screen.findByText(/Not right now/)).toBeVisible();
    expect(share).not.toHaveBeenCalled();
  });

  it('on the website, shows the link with a Copy button and opens nothing', async () => {
    const user = userEvent.setup();
    render(wrap(ui()));
    await create(user);
    expect(await screen.findByDisplayValue(url)).toBeVisible();
    expect(screen.getByRole('button', { name: /^copy/i })).toBeVisible();
    await settle();
    expect(share).not.toHaveBeenCalled();
  });
});

describe.each([
  {
    name: 'plant-sitter link',
    ui: () => <SitterLinksCard householdId="hh-1" members={[]} />,
    path: 'sitter-links',
    list: { id: 'l1', label: 'Neighbor', status: 'active', createdBy: 'u1' },
    url: 'https://familygreenhouse.net/sit/s1',
  },
  {
    name: 'caretaker seat',
    ui: () => <CaretakerSeatsCard householdId="hh-1" />,
    path: 'caretakers',
    list: { id: 'c1', name: 'Dana', status: 'active' },
    url: 'https://familygreenhouse.net/caretaker/c1',
  },
])('a revoked $name', ({ name, ui, path, list, url }) => {
  it('is no longer shown as ready to share', async () => {
    server.use(
      http.get(`${API}/households/hh-1/${path}`, () =>
        HttpResponse.json([{ ...list, startsAt: inDays(0), expiresAt: inDays(7) }])
      ),
      http.delete(`${API}/households/hh-1/${path}/${list.id}`, () => HttpResponse.json({}))
    );
    const user = userEvent.setup();
    render(wrap(ui()));
    await screens.find((entry) => entry.name === name)!.create(user);
    expect(await screen.findByDisplayValue(url)).toBeVisible();

    await user.click(await screen.findByRole('button', { name: /^revoke/i }));
    const dialog = await screen.findByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: /^revoke/i }));

    await waitFor(() => expect(screen.queryByDisplayValue(url)).not.toBeInTheDocument());
  });
});

describe('share cutting', () => {
  const url = 'https://familygreenhouse.net/shared/c1';

  it('in the app, opens the share sheet with no dialog, and can be reached again', async () => {
    pretendApp();
    share.mockRejectedValue(new Error('Share canceled'));
    const onClose = vi.fn();
    // One client throughout, as on the plant page.
    const client = new QueryClient();
    const at = (isOpen: boolean) => (
      <QueryClientProvider client={client}>
        <ShareCuttingDialog plantId="p1" isOpen={isOpen} onClose={onClose} />
      </QueryClientProvider>
    );
    const { rerender } = render(at(true));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(share).toHaveBeenCalledWith({ url, dialogTitle: 'Share link' });
    expect(screen.queryByRole('dialog')).toBeNull();

    // What the link shows is still said, with a way back to the sheet.
    const [toast] = useToastStore.getState().toasts;
    expect(toast.message).toMatch(/name, photo and house rule.*14 days/);
    act(() => toast.action?.onAction());
    await waitFor(() => expect(share).toHaveBeenCalledTimes(2));

    // Choosing Share cutting again opens the same link, not a new one.
    rerender(at(false));
    rerender(at(true));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(3));
    expect(share).toHaveBeenLastCalledWith({ url, dialogTitle: 'Share link' });
    expect(mints).toBe(1);
  });

  it('in the app, a refused link shows why, opens no sheet, and closes', async () => {
    pretendApp();
    server.use(
      http.post(`${API}/plants/p1/share`, () =>
        HttpResponse.json({ message: 'Too many links today' }, { status: 429 })
      )
    );
    const onClose = vi.fn();
    render(wrap(<ShareCuttingDialog plantId="p1" isOpen onClose={onClose} />));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(useToastStore.getState().toasts).toMatchObject([
      { variant: 'error', message: 'Too many links today' },
    ]);
    expect(share).not.toHaveBeenCalled();
  });

  it('in the app offline, says so at once instead of waiting', async () => {
    pretendApp();
    onlineManager.setOnline(false);
    const onClose = vi.fn();
    render(wrap(<ShareCuttingDialog plantId="p1" isOpen onClose={onClose} />));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(useToastStore.getState().toasts).toMatchObject([{ variant: 'error' }]);
    expect(mints).toBe(0);
  });

  it('in the app, falls back to the dialog with the link when the sheet cannot open', async () => {
    pretendApp();
    share.mockRejectedValue(new Error('Unable to share'));
    const onClose = vi.fn();
    render(wrap(<ShareCuttingDialog plantId="p1" isOpen onClose={onClose} />));
    expect(await screen.findByDisplayValue(url)).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('on the website, keeps the dialog with the link and Copy, and opens nothing', async () => {
    render(wrap(<ShareCuttingDialog plantId="p1" isOpen onClose={vi.fn()} />));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(await screen.findByDisplayValue(url)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy link' })).toBeInTheDocument();
    await settle();
    expect(share).not.toHaveBeenCalled();
    expect(useToastStore.getState().toasts).toEqual([]);
  });
});
