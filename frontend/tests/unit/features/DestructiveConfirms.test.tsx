import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { HouseholdPage } from '@/features/household/HouseholdPage';
import { SitterLinksCard } from '@/features/household/SitterLinksCard';
import { CaretakerSeatsCard } from '@/features/household/CaretakerSeatsCard';
import { MemberVacation } from '@/features/household/MemberVacation';
import { SpaceManagerPanel } from '@/features/plants/SpaceManagerPanel';
import { KioskSettings } from '@/features/settings/KioskSettings';
import { HouseholdChannelSettings } from '@/features/settings/HouseholdChannelSettings';
import { TagPinSettings } from '@/features/tags/TagPinSettings';
import { PlantTagsPage } from '@/features/tags/PlantTagsPage';
import type { NativePresentRequest } from '@/config/nativePresent';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

/**
 * Actions that took effect on one tap and could not be taken back now ask
 * first: the web dialog on the website, the platform's own alert in the apps.
 * Every request that is not a GET is recorded, so "nothing happened" means
 * that list is empty, and "once" means it has one entry.
 */

const native = vi.hoisted(() => ({
  pending: [] as Array<{ request: unknown; answer: (result: unknown) => void }>,
}));

vi.mock('@/services/nativeChrome', () => ({
  NativeChrome: {
    present: (request: unknown) =>
      new Promise((resolve) => {
        native.pending.push({ request, answer: resolve });
      }),
    updatePresented: () => Promise.resolve(),
    dismissPresented: () => Promise.resolve(),
  },
}));

// The real one loads @capacitor/core, which replaces the pretend app's
// `getPlatform` with its own answer (web, in a test) partway through.
vi.mock('@/services/nativeHaptics', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/nativeHaptics')>()),
  playHaptic: vi.fn(),
}));

const API = 'http://localhost:4000';
const DAY = 24 * 60 * 60 * 1000;
const iso = (offsetMs: number) => new Date(Date.now() + offsetMs).toISOString();
let writes: string[] = [];

const alice = { userId: 'user-1', name: 'Alice', role: 'admin' as const, joinedAt: '' };
const bob = { userId: 'user-2', name: 'Bob', role: 'member' as const, joinedAt: '' };

function vacation(startDate: string, endDate: string) {
  return (
    <MemberVacation
      householdId="hh-1"
      member={alice}
      members={[alice, bob]}
      canManage
      window={{
        householdId: 'hh-1',
        userId: 'user-1',
        coveredBy: 'user-2',
        coveredByName: 'Bob',
        startDate,
        endDate,
        createdBy: 'user-1',
        createdAt: '',
      }}
    />
  );
}

interface Case {
  what: string;
  ui: () => ReactElement;
  /** The button on the page. */
  button: string;
  title: string;
  /** A part of the message that says what is lost. */
  says: RegExp;
  confirm: string;
  cancel?: string;
  sends: string;
}

const CASES: Case[] = [
  {
    what: 'turning off invite links',
    ui: () => <HouseholdPage />,
    button: 'Turn off invite links',
    title: 'Turn off invite links?',
    says: /Every link and emailed invitation made so far stops working/,
    confirm: 'Turn off',
    sends: 'DELETE /households/hh-1/invites',
  },
  {
    what: 'clearing the location',
    ui: () => <HouseholdPage />,
    button: 'Clear location',
    title: 'Clear this household’s location?',
    says: /Weather tips and seasonal care changes need a saved location/,
    confirm: 'Clear location',
    sends: 'PUT /households/hh-1/location',
  },
  {
    what: 'revoking a sitter link',
    ui: () => <SitterLinksCard householdId="hh-1" />,
    button: 'Revoke sitter link Neighbor',
    title: 'Revoke “Neighbor”?',
    says: /stops working right away/,
    confirm: 'Revoke',
    sends: 'DELETE /households/hh-1/sitter-links/l1',
  },
  {
    what: 'revoking a caretaker seat',
    ui: () => <CaretakerSeatsCard householdId="hh-1" />,
    button: 'Revoke — Dana',
    title: 'Revoke Dana’s caretaker link?',
    says: /Visits already recorded are kept/,
    confirm: 'Revoke',
    sends: 'DELETE /households/hh-1/caretakers/s1',
  },
  {
    what: 'canceling a vacation under way',
    ui: () => vacation(iso(-DAY), iso(DAY)),
    button: 'Cancel vacation',
    title: 'Cancel Alice’s vacation?',
    says: /go back to Alice right away/,
    confirm: 'Cancel vacation',
    cancel: 'Keep vacation',
    sends: 'DELETE /tasks/vacation/user-1',
  },
  {
    what: 'canceling a vacation that has not started',
    ui: () => vacation(iso(DAY), iso(2 * DAY)),
    button: 'Cancel vacation',
    title: 'Cancel Alice’s vacation?',
    says: /Nobody will cover for Alice on those dates/,
    confirm: 'Cancel vacation',
    cancel: 'Keep vacation',
    sends: 'DELETE /tasks/vacation/user-1',
  },
  {
    what: 'deleting a space',
    ui: () => <SpaceManagerPanel />,
    button: 'Delete Living room',
    title: 'Delete Living room?',
    says: /This can’t be undone/,
    confirm: 'Delete',
    sends: 'DELETE /spaces/sp-1',
  },
  {
    what: 'turning the wall display off',
    ui: () => <KioskSettings />,
    button: 'Turn the display off',
    title: 'Turn the wall display off?',
    says: /stops working right away/,
    confirm: 'Turn the display off',
    sends: 'DELETE /households/hh-1/kiosk-link',
  },
  {
    what: 'replacing the wall display link',
    ui: () => <KioskSettings />,
    button: 'Issue a new link (revokes the old one)',
    title: 'Issue a new link?',
    says: /old link stops working right away/,
    confirm: 'Issue new link',
    sends: 'POST /households/hh-1/kiosk-link',
  },
  {
    what: 'disconnecting the chat channel',
    ui: () => <HouseholdChannelSettings />,
    button: 'Disconnect',
    title: 'Disconnect this chat channel?',
    says: /saved webhook address and settings are deleted/,
    confirm: 'Disconnect',
    sends: 'DELETE /households/hh-1/channel',
  },
  {
    what: 'switching the scan PIN off',
    ui: () => <TagPinSettings />,
    button: 'Switch the PIN off',
    title: 'Switch the PIN off?',
    says: /without a PIN/,
    confirm: 'Switch the PIN off',
    sends: 'PUT /households/hh-1/plant-tags/pin',
  },
  {
    what: 'replacing a plant tag’s code',
    ui: () => <PlantTagsPage />,
    button: 'Print a new code for Monstera and stop the old one',
    title: 'Make a new code for Monstera?',
    says: /current label stops working right away/,
    confirm: 'Make new code',
    sends: 'POST /plants/p1/tag',
  },
];

const kioskLink = {
  id: 'k1',
  householdId: 'hh-1',
  createdBy: 'user-1',
  createdAt: '2026-08-01T00:00:00.000Z',
  status: 'active',
  pollIntervalSeconds: 300,
};

const tag = {
  id: 'tag-1',
  householdId: 'hh-1',
  plantId: 'p1',
  plantName: 'Monstera',
  plantSpecies: null,
  plantStatus: 'active',
  createdBy: 'user-1',
  createdAt: '2026-09-01T00:00:00.000Z',
  status: 'active',
  revokedAt: null,
  token: null,
  url: null,
};

beforeEach(() => {
  native.pending.length = 0;
  writes = [];
  useAuthStore.setState({
    accessToken: 'access-1',
    isAuthenticated: true,
    isLoading: false,
    activeHouseholdId: 'hh-1',
    user: {
      id: 'user-1',
      email: 'alice@example.com',
      name: 'Alice',
      householdId: 'hh-1',
      householdRole: 'admin',
    },
  } as never);
  const location = { city: 'Austin', lat: 30, lon: -97 };
  server.use(
    http.get(`${API}/me/households`, () =>
      HttpResponse.json([{ householdId: 'hh-1', name: 'Home', role: 'admin', joinedAt: '' }])
    ),
    http.get(`${API}/households/hh-1`, () =>
      HttpResponse.json({
        id: 'hh-1',
        name: 'Home',
        createdAt: '',
        createdBy: 'user-1',
        location,
        members: [alice, bob],
      })
    ),
    http.get(`${API}/households/hh-1/climate`, () =>
      HttpResponse.json({ configured: true, location, weather: null, tips: [] })
    ),
    http.get(`${API}/households/hh-1/activity`, () => HttpResponse.json([])),
    http.get(`${API}/households/hh-1/audit`, () =>
      HttpResponse.json({ retentionDays: 30, items: [], nextCursor: null })
    ),
    http.get(`${API}/tasks/vacation`, () => HttpResponse.json([])),
    http.get(`${API}/tasks`, () => HttpResponse.json([])),
    http.get(`${API}/plants`, () => HttpResponse.json([])),
    http.get(`${API}/billing/me`, () => HttpResponse.json({ planId: 'greenhouse' })),
    http.get(`${API}/billing/plans`, () =>
      HttpResponse.json({
        paymentsAvailable: false,
        commercialHold: { active: false, effectiveDate: '' },
        plans: [],
      })
    ),
    http.get(`${API}/households/hh-1/sitter-links`, () =>
      HttpResponse.json([
        {
          id: 'l1',
          label: 'Neighbor',
          status: 'active',
          createdBy: 'user-1',
          startsAt: iso(-DAY),
          expiresAt: iso(5 * DAY),
        },
      ])
    ),
    http.get(`${API}/households/hh-1/caretakers`, () =>
      HttpResponse.json([
        { id: 's1', name: 'Dana', status: 'active', startsAt: iso(-DAY), expiresAt: iso(DAY) },
      ])
    ),
    http.get(`${API}/spaces`, () =>
      HttpResponse.json([
        { id: 'sp-1', householdId: 'hh-1', name: 'Living room', environment: 'inside' },
      ])
    ),
    http.get(`${API}/households/hh-1/kiosk-link`, () => HttpResponse.json({ link: kioskLink })),
    http.get(`${API}/households/hh-1/channel`, () =>
      HttpResponse.json({
        available: true,
        channel: {
          platform: 'discord',
          maskedUrl: 'discord.com/…uvwx',
          events: { dailyDue: true, upForGrabs: true },
          quietStart: '',
          quietEnd: '',
          timezone: 'America/New_York',
          locale: 'en',
          status: 'active',
          disabledReason: null,
          lastFailure: null,
          lastDeliveredAt: null,
          nextAttemptAt: null,
          connectedAt: '2026-09-01T00:00:00.000Z',
        },
      })
    ),
    http.get(`${API}/households/hh-1/plant-tags`, () =>
      HttpResponse.json({
        tags: [tag],
        pinEnabled: true,
        allowance: { enabled: true, max: 50, used: 1 },
        planId: 'garden',
      })
    ),
    // Every write under test is refused after being recorded, so the page
    // stays as it was and its button can be looked at again.
    ...(['post', 'put', 'delete'] as const).map((method) =>
      http[method](`${API}/*`, ({ request }) => {
        writes.push(`${request.method} ${new URL(request.url).pathname}`);
        return HttpResponse.json({ message: 'Refused for the test' }, { status: 409 });
      })
    )
  );
});

afterEach(() => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

function pretendToBeTheIosApp() {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    PluginHeaders: [
      {
        name: 'NativeChrome',
        methods: ['present', 'updatePresented', 'dismissPresented'].map((name) => ({ name })),
      },
    ],
  };
}

function show(ui: ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>
  );
}

async function presented(count: number) {
  await waitFor(() => expect(native.pending).toHaveLength(count));
  const { request, answer } = native.pending[count - 1]!;
  return {
    request: request as NativePresentRequest,
    answer: (id: string | null) =>
      act(async () => {
        answer({ id });
        await Promise.resolve();
      }),
  };
}

describe.each(CASES)('$what', (c) => {
  it('on the website: Cancel sends nothing, the confirm button sends it once', async () => {
    const user = userEvent.setup();
    show(c.ui());
    const button = await screen.findByRole('button', { name: c.button });

    await user.click(button);
    let dialog = await screen.findByRole('dialog', { name: c.title });
    expect(dialog).toHaveTextContent(c.says);
    await user.click(within(dialog).getByRole('button', { name: c.cancel ?? 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(writes).toEqual([]);
    expect(button).toHaveFocus();

    await user.click(button);
    dialog = await screen.findByRole('dialog', { name: c.title });
    await user.dblClick(within(dialog).getByRole('button', { name: c.confirm }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(writes).toEqual([c.sends]);
    // The refusal closed the dialog, and focus is back where it started.
    await waitFor(() => expect(button).toHaveFocus());
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'));
    expect(native.pending).toHaveLength(0);
  });

  it('in the iOS app: a native alert with a red button, and only that button sends it', async () => {
    pretendToBeTheIosApp();
    const user = userEvent.setup();
    show(c.ui());
    const button = await screen.findByRole('button', { name: c.button });

    await user.click(button);
    const first = await presented(1);
    expect(first.request).toMatchObject({
      kind: 'alert',
      title: c.title,
      message: expect.stringMatching(c.says),
      actions: [
        { id: 'confirm', title: c.confirm, style: 'destructive' },
        { id: 'cancel', title: c.cancel ?? 'Cancel', style: 'cancel' },
      ],
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    // Cancel, a tap outside, or the app going to the background.
    await first.answer(null);
    expect(writes).toEqual([]);

    await user.click(button);
    const second = await presented(2);
    await second.answer('confirm');
    await waitFor(() => expect(writes).toEqual([c.sends]));

    // It was refused; the button asks again.
    await waitFor(() => expect(button).not.toHaveAttribute('aria-disabled'));
    await user.click(button);
    await presented(3);
    expect(writes).toEqual([c.sends]);
  });
});

it('setting up the first wall display does not ask: there is no old link to stop', async () => {
  server.use(
    http.get(`${API}/households/hh-1/kiosk-link`, () => HttpResponse.json({ link: null }))
  );
  show(<KioskSettings />);
  await userEvent.click(await screen.findByRole('button', { name: 'Set up a wall display' }));
  await waitFor(() => expect(writes).toEqual(['POST /households/hh-1/kiosk-link']));
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});
