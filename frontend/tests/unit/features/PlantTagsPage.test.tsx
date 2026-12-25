/**
 * The print sheet is the only place a household can see which labels are live
 * and turn one off, so a FAILED read must never render as "you have no
 * labels" — the labels in the pots keep working either way (ADR 0010/0016).
 * The rest pins the plan gate and that a printed label carries a real QR code
 * for the tag's own URL rather than a placeholder.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { http, HttpResponse } from 'msw';
import { PlantTagsPage } from '@/features/tags/PlantTagsPage';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

const API = 'http://localhost:4000';

// Website sales are open unless a test flips this (tests/setup.ts starts every file that way).
const build = vi.hoisted(() => ({ webSalesPaused: false }));
vi.mock('@/config/commercialStatus', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/config/commercialStatus')>()),
  get PAID_PLANS_PAUSED_ON_WEB() {
    return build.webSalesPaused;
  },
}));
const TOKEN = 'a3f9'.repeat(16);

const monsteraTag = {
  id: 'tag-1',
  householdId: 'hh-1',
  plantId: 'p1',
  plantName: 'Monstera',
  plantSpecies: 'Monstera deliciosa',
  plantStatus: 'active',
  createdBy: 'u1',
  createdAt: '2026-09-01T00:00:00.000Z',
  status: 'active',
  revokedAt: null,
  token: TOKEN,
  url: `https://familygreenhouse.net/tag/${TOKEN}`,
};

const plants = [
  { id: 'p1', name: 'Monstera', species: null, imageUrl: null, notes: null, tags: [] },
  { id: 'p2', name: 'Pothos', species: null, imageUrl: null, notes: null, tags: [] },
];

function renderPage() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <PlantTagsPage />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function tagsResponse(overrides: Record<string, unknown> = {}) {
  return {
    tags: [monsteraTag],
    pinEnabled: false,
    allowance: { enabled: true, max: 50, used: 1 },
    planId: 'garden',
    ...overrides,
  };
}

describe('PlantTagsPage', () => {
  afterEach(() => {
    build.webSalesPaused = false;
  });

  beforeEach(() => {
    useAuthStore.setState({
      accessToken: 'access-1',
      user: {
        id: 'u1',
        email: 'test@example.com',
        name: 'Test',
        householdId: 'hh-1',
        householdRole: 'admin',
      },
      activeHouseholdId: 'hh-1',
    });
    server.use(
      http.get(`${API}/me/households`, () =>
        HttpResponse.json([{ householdId: 'hh-1', name: 'Home', role: 'admin', joinedAt: '' }])
      ),
      http.get(`${API}/plants`, () => HttpResponse.json(plants))
    );
  });

  it('prints a real QR code for each label, encoding that tag’s own URL', async () => {
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () => HttpResponse.json(tagsResponse()))
    );
    renderPage();

    const sheet = await screen.findByRole('region', { name: 'Printable labels' });
    const code = within(sheet).getByRole('img', {
      name: 'QR code linking to the care page for Monstera',
    });
    // A real encoded symbol, not a placeholder: the version-8 Q-level matrix
    // for this URL is 49 modules, plus two 4-module quiet zones.
    expect(code.getAttribute('viewBox')).toBe('0 0 57 57');
    expect(code.querySelector('path')?.getAttribute('d')?.length ?? 0).toBeGreaterThan(500);
    expect(within(sheet).getByText('Monstera')).toBeInTheDocument();
  });

  // #450: the server keeps a digest of each tag's token, not the token, so a
  // listed tag issued since then comes back with `token: null, url: null`.
  const hashedMonstera = { ...monsteraTag, token: null, url: null };

  it('lists a label issued before this visit as printed — no QR code, no print button', async () => {
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () =>
        HttpResponse.json(tagsResponse({ tags: [hashedMonstera] }))
      )
    );
    renderPage();

    expect(await screen.findByText(/Printed — this label keeps working/)).toBeInTheDocument();
    expect(screen.getByText(/1 label you’ve already printed isn’t shown here/)).toBeInTheDocument();
    // Nothing to print, and crucially no label built from a missing code: a
    // QR for `/tag/null` would be a dead label stuck in a pot.
    expect(screen.queryByRole('region', { name: 'Printable labels' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Print the sheet/ })).not.toBeInTheDocument();
    expect(document.body.innerHTML).not.toContain('/tag/null');
    // It is still managed from here: re-issue and turn off are both offered.
    expect(screen.getByRole('button', { name: 'Turn off the label for Monstera' })).toBeEnabled();
    expect(
      screen.getByRole('button', { name: 'Print a new code for Monstera and stop the old one' })
    ).toBeEnabled();
  });

  it('prints a label issued on this visit from the issue response, though the list never returns its code', async () => {
    const POTHOS_TOKEN = 'b7c1'.repeat(16);
    const pothosIssued = {
      ...monsteraTag,
      id: 'tag-2',
      plantId: 'p2',
      plantName: 'Pothos',
      plantSpecies: null,
      token: POTHOS_TOKEN,
      url: `https://familygreenhouse.net/tag/${POTHOS_TOKEN}`,
    };
    let issued = false;
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () =>
        HttpResponse.json(
          tagsResponse({
            tags: issued
              ? [{ ...pothosIssued, token: null, url: null }, hashedMonstera]
              : [hashedMonstera],
            allowance: { enabled: true, max: 50, used: issued ? 2 : 1 },
          })
        )
      ),
      http.post(`${API}/plants/p2/tag`, () => {
        issued = true;
        return HttpResponse.json(pothosIssued, { status: 201 });
      })
    );
    renderPage();

    await userEvent.click(await screen.findByRole('button', { name: 'Pothos' }));

    const sheet = await screen.findByRole('region', { name: 'Printable labels' });
    // Sabotage-landed check for this fixture: the refetched list really does
    // carry no code for Pothos, so the QR below can only have come from the
    // issue response.
    await waitFor(() => expect(screen.getByText(/2 of 50 labels in use/)).toBeInTheDocument());
    const code = within(sheet).getByRole('img', {
      name: 'QR code linking to the care page for Pothos',
    });
    expect(code.querySelector('path')?.getAttribute('d')?.length ?? 0).toBeGreaterThan(500);
    // Only the fresh label is on the sheet; Monstera's is already in its pot.
    expect(within(sheet).queryByText('Monstera')).not.toBeInTheDocument();
    expect(screen.getByText(/Print these now/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Print the sheet/ })).toBeInTheDocument();
    expect(screen.getByText(/1 label you’ve already printed/)).toBeInTheDocument();
  });

  it('says the labels could not be loaded instead of implying there are none', async () => {
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () => new HttpResponse(null, { status: 500 }))
    );
    renderPage();

    expect(await screen.findByText('We couldn’t load your plant tags')).toBeInTheDocument();
    expect(
      screen.getByText(/Any labels you have already printed are still working/)
    ).toBeInTheDocument();
    // Crucially NOT the empty state.
    expect(screen.queryByText(/No labels yet/)).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Printable labels' })).not.toBeInTheDocument();
  });

  it('shows the upgrade path instead of the sheet when the plan has no tags', async () => {
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () =>
        HttpResponse.json(
          tagsResponse({
            tags: [],
            allowance: { enabled: false, max: 0, used: 0 },
            planId: 'seedling',
          })
        )
      )
    );
    renderPage();

    expect(await screen.findByText('Plant tags come with the Garden plan')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See the plans' })).toHaveAttribute('href', '/pricing');
    expect(screen.queryByRole('button', { name: /Print the sheet/ })).not.toBeInTheDocument();
  });

  it('while website sales are paused, says so and links to no plans page', async () => {
    build.webSalesPaused = true;
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () =>
        HttpResponse.json(
          tagsResponse({
            tags: [],
            allowance: { enabled: false, max: 0, used: 0 },
            planId: 'seedling',
          })
        )
      )
    );
    renderPage();

    expect(await screen.findByText('Plant tags come with the Garden plan')).toBeInTheDocument();
    expect(
      screen.getByText('New paid plans are not sold on the website right now.')
    ).toBeInTheDocument();
    expect(document.querySelector('a[href="/pricing"]')).toBeNull();
  });

  it.each([
    ['open', false],
    ['paused', true],
  ])(
    'inside the iOS app (website sales %s), shows the locked plan with no link to the plans',
    async (_state, paused) => {
      build.webSalesPaused = paused;
      (window as unknown as { Capacitor?: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
      };
      try {
        server.use(
          http.get(`${API}/households/hh-1/plant-tags`, () =>
            HttpResponse.json(
              tagsResponse({
                tags: [],
                allowance: { enabled: false, max: 0, used: 0 },
                planId: 'seedling',
              })
            )
          )
        );
        renderPage();

        expect(await screen.findByText('Plant tags come with the Garden plan')).toBeInTheDocument();
        expect(screen.getByText("Plan changes aren't available in the app.")).toBeInTheDocument();
        expect(screen.queryByText(/not sold on the website/)).not.toBeInTheDocument();
        expect(screen.queryByRole('link', { name: 'See the plans' })).not.toBeInTheDocument();
        expect(document.querySelector('a[href="/pricing"]')).toBeNull();
      } finally {
        delete (window as unknown as { Capacitor?: unknown }).Capacitor;
      }
    }
  );

  it('offers a label for each untagged plant and issues one on click', async () => {
    const issued = vi.fn();
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () => HttpResponse.json(tagsResponse())),
      http.post(`${API}/plants/p2/tag`, () => {
        issued();
        return HttpResponse.json({
          ...monsteraTag,
          id: 'tag-2',
          plantId: 'p2',
          plantName: 'Pothos',
        });
      })
    );
    renderPage();

    const addButton = await screen.findByRole('button', { name: 'Pothos' });
    await userEvent.click(addButton);
    await waitFor(() => expect(issued).toHaveBeenCalledTimes(1));
    // The already-tagged plant is not offered again.
    expect(screen.queryByRole('button', { name: 'Monstera' })).not.toBeInTheDocument();
  });

  it('stops offering new labels at the plan cap', async () => {
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () =>
        HttpResponse.json(tagsResponse({ allowance: { enabled: true, max: 1, used: 1 } }))
      )
    );
    renderPage();

    expect(await screen.findByRole('button', { name: 'Pothos' })).toBeDisabled();
    expect(screen.getByText(/used every label your plan includes/)).toBeInTheDocument();
  });

  it('confirms before turning a label off, then revokes it', async () => {
    const revoked = vi.fn();
    server.use(
      http.get(`${API}/households/hh-1/plant-tags`, () => HttpResponse.json(tagsResponse())),
      http.delete(`${API}/plants/p1/tag`, () => {
        revoked();
        return new HttpResponse(null, { status: 204 });
      })
    );
    renderPage();

    await userEvent.click(
      await screen.findByRole('button', { name: 'Turn off the label for Monstera' })
    );
    expect(await screen.findByText('Turn off this label?')).toBeInTheDocument();
    expect(revoked).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    await waitFor(() => expect(revoked).toHaveBeenCalledTimes(1));
  });
});
