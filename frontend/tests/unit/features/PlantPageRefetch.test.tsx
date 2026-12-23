import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { http, HttpResponse } from 'msw';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider, onlineManager } from '@tanstack/react-query';
import { Toaster } from '@/components/Toaster';
import { useToastStore } from '@/store/toastStore';
import { PlantDetailPage } from '@/features/plants/PlantDetailPage';
import { PlantsPage } from '@/features/plants/PlantsPage';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

const API = 'http://localhost:4000';
const PLANT = {
  id: 'p1',
  householdId: 'hh-1',
  name: 'Peace Lily',
  species: null,
  location: null,
  imageUrl: null,
  notes: null,
  createdAt: '2026-04-25T12:00:00.000Z',
  createdBy: 'u1',
  updatedAt: '',
  upcomingTasks: [],
  recentCompletions: [],
};

let client: QueryClient;
let detailStatus = 200;

beforeEach(() => {
  detailStatus = 200;
  useToastStore.setState({ toasts: [] });
  useAuthStore.setState({ accessToken: 'access-1', activeHouseholdId: 'hh-1' });
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const answer = (body: unknown) =>
    detailStatus === 200
      ? HttpResponse.json(body as object)
      : HttpResponse.json({ message: 'It broke' }, { status: detailStatus });
  server.use(
    http.get(`${API}/plants/p1`, () => answer(PLANT)),
    http.get(`${API}/plants`, () => answer([PLANT])),
    http.get(`${API}/tasks`, () => HttpResponse.json([])),
    http.get(`${API}/spaces`, () => HttpResponse.json([])),
    http.get(`${API}/plants/p1/photos`, () =>
      HttpResponse.json(
        ['a', 'b'].map((id) => ({
          id,
          plantId: 'p1',
          imageUrl: `https://photos.example/${id}`,
          uploadedBy: 'u1',
          uploadedAt: '2026-04-25T12:00:00.000Z',
          caption: null,
        }))
      )
    )
  );
});
afterEach(() => {
  onlineManager.setOnline(true);
  vi.unstubAllGlobals();
});

function phone() {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('max-width'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
}

function show(path: string) {
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/plants/:plantId" element={<PlantDetailPage />} />
          <Route path="/plants" element={<PlantsPage />} />
        </Routes>
        <Toaster />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const refetchFailing = async (status: number) => {
  detailStatus = status;
  await act(() => client.invalidateQueries({ queryKey: ['plants', 'hh-1'] }));
};

describe('a refresh that fails after the page has loaded', () => {
  it('keeps the plant page, and says so', async () => {
    show('/plants/p1');
    await screen.findByRole('heading', { name: 'Peace Lily' });
    await refetchFailing(500);
    expect(await screen.findByText('It broke')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Peace Lily' })).toBeInTheDocument();
  });

  it('does drop a plant the server says is gone', async () => {
    show('/plants/p1');
    await screen.findByRole('heading', { name: 'Peace Lily' });
    await refetchFailing(404);
    expect(await screen.findByText('It broke')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Peace Lily' })).not.toBeInTheDocument();
  });

  it('keeps the Plants list, and says so', async () => {
    phone();
    show('/plants');
    await screen.findByRole('link', { name: /Peace Lily/ });
    await refetchFailing(500);
    expect(await screen.findByText('It broke')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Peace Lily/ })).toBeInTheDocument();
  });
});

describe('the plant page on a phone', () => {
  it('shows the photo timeline', async () => {
    phone();
    show('/plants/p1');
    expect(await screen.findByRole('heading', { name: 'Photo timeline' })).toBeInTheDocument();
  });
});

describe('the Plants search', () => {
  it('ignores the space the iPhone keyboard adds after a suggested word', async () => {
    phone();
    show('/plants');
    await screen.findByRole('link', { name: /Peace Lily/ });
    await userEvent.type(screen.getByRole('searchbox'), 'lily ');
    expect(screen.getByRole('link', { name: /Peace Lily/ })).toBeInTheDocument();
  });
});

describe('offline on the plant page', () => {
  it('refuses a delete at once instead of waiting with a spinner', async () => {
    let deletes = 0;
    server.use(
      http.delete(`${API}/plants/p1`, () => {
        deletes += 1;
        return new HttpResponse(null, { status: 204 });
      })
    );
    const user = userEvent.setup();
    show('/plants/p1');
    await screen.findByRole('heading', { name: 'Peace Lily' });
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(await screen.findByRole('button', { name: /trash/i }));
    const confirm = await screen.findByRole('button', { name: 'Move to trash' });
    onlineManager.setOnline(false);
    await user.click(confirm);
    expect(await screen.findByText(/Nothing was saved/)).toBeInTheDocument();
    onlineManager.setOnline(true);
    await waitFor(() => expect(client.isMutating()).toBe(0));
    expect(deletes).toBe(0);
  });
});
