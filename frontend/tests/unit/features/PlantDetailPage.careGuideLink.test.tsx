/**
 * The plant page links a plant to our own cited /care/<slug> guide when its
 * species (or, with no species, its name) is one of the guides, and shows
 * nothing when it is not, or when the page is in Spanish (the guides are
 * English only).
 */
import { ensureLocaleCatalog } from '@/i18n/nonEnglishCatalog';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import i18n from '@/i18n';
import { PlantDetailPage } from '@/features/plants/PlantDetailPage';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

const API = 'http://localhost:4000';

function plantWith(species: string | null, name = 'Big Red') {
  return {
    id: 'p1',
    householdId: 'hh',
    name,
    species,
    location: null,
    imageUrl: null,
    notes: null,
    createdAt: '',
    createdBy: '',
    updatedAt: '',
    upcomingTasks: [],
    recentCompletions: [],
  };
}

function renderDetail(plant: ReturnType<typeof plantWith>) {
  useAuthStore.setState({ accessToken: 'access-1' });
  server.use(http.get(`${API}/plants/p1`, () => HttpResponse.json(plant)));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={['/plants/p1']}>
        <Routes>
          <Route path="/plants/:plantId" element={<PlantDetailPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const AMARYLLIS_LINK = 'Amaryllis care guide: watering, light and common problems';

describe('the care guide link on the plant page', () => {
  it('links a Hippeastrum to the amaryllis guide', async () => {
    renderDetail(plantWith('Hippeastrum'));

    const link = await screen.findByRole('link', { name: AMARYLLIS_LINK });
    expect(link).toHaveAttribute('href', '/care/amaryllis');
  });

  it('links by name when no species is set', async () => {
    renderDetail(plantWith(null, 'amaryllis'));

    const link = await screen.findByRole('link', { name: AMARYLLIS_LINK });
    expect(link).toHaveAttribute('href', '/care/amaryllis');
  });

  it('shows no guide link for a species with no guide', async () => {
    renderDetail(plantWith('Solanum lycopersicum', 'Amaryllis'));

    await screen.findByRole('heading', { name: /Amaryllis/ });
    expect(screen.queryByRole('link', { name: /care guide/i })).not.toBeInTheDocument();
    expect(document.querySelector('a[href^="/care/"]')).toBeNull();
  });

  describe('in Spanish', () => {
    beforeAll(async () => {
      await ensureLocaleCatalog(i18n, 'es');
      await i18n.changeLanguage('es');
    });
    afterAll(async () => {
      await i18n.changeLanguage('en');
    });

    it('shows no link to the English-only guide', async () => {
      renderDetail(plantWith('Hippeastrum'));

      await screen.findByRole('heading', { name: /Big Red/ });
      expect(document.querySelector('a[href^="/care/"]')).toBeNull();
      expect(screen.queryByText(/Guía de cuidados/)).not.toBeInTheDocument();
    });
  });
});
