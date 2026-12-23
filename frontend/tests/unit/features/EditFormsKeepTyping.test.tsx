import { beforeEach, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { EditPlantModal } from '@/features/plants/EditPlantModal';
import { MovePlantsDialog } from '@/features/plants/MovePlantsDialog';
import type { Plant } from '@/services/plantService';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

/**
 * The plant page refetches the plant while these forms are open (a "Watered"
 * tap commits 5 seconds later, an expired photo URL asks for fresh ones), and
 * each refetch hands them a new `plant` object. That must not undo typing.
 */
const API = 'http://localhost:4000';

const plant = (overrides: Partial<Plant> = {}): Plant => ({
  id: 'p1',
  householdId: 'hh-1',
  name: 'Monstera',
  species: null,
  location: null,
  spaceId: null,
  imageUrl: 'https://photos.example/a?X-Amz-Signature=1',
  notes: null,
  createdAt: '',
  createdBy: 'u1',
  updatedAt: '',
  ...overrides,
});
const refetched = { imageUrl: 'https://photos.example/a?X-Amz-Signature=2' };

beforeEach(() => {
  useAuthStore.setState({ accessToken: 'access-1', activeHouseholdId: 'hh-1' });
  server.use(
    http.get(`${API}/species/search`, () => HttpResponse.json({ source: 'perenual', results: [] })),
    http.get(`${API}/spaces`, () =>
      HttpResponse.json([{ id: 's1', name: 'Kitchen', environment: 'inside' }])
    )
  );
});

function wrap(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const tree = (node: React.ReactElement) => (
    <QueryClientProvider client={client}>{node}</QueryClientProvider>
  );
  const view = render(tree(ui));
  return (next: React.ReactElement) => view.rerender(tree(next));
}

describe('a plant refetch while a form is open', () => {
  it('keeps what was typed in Edit plant', async () => {
    const user = userEvent.setup();
    const update = wrap(<EditPlantModal plant={plant()} isOpen onClose={() => {}} />);
    const name = screen.getByLabelText(/^plant name/i);
    await user.clear(name);
    await user.type(name, 'Swiss cheese');

    update(<EditPlantModal plant={plant(refetched)} isOpen onClose={() => {}} />);
    expect(screen.getByLabelText(/^plant name/i)).toHaveValue('Swiss cheese');
  });

  it('keeps a space picked in Edit plant', async () => {
    const user = userEvent.setup();
    const update = wrap(<EditPlantModal plant={plant()} isOpen onClose={() => {}} />);
    await waitFor(() => expect(screen.getAllByRole('option', { name: 'Kitchen' })).toHaveLength(3));
    const space = document.getElementById('plant-space') as HTMLSelectElement;
    await user.selectOptions(space, 's1');

    update(<EditPlantModal plant={plant(refetched)} isOpen onClose={() => {}} />);
    expect(space).toHaveValue('s1');
  });

  it('still shows newer saved values in an untouched Edit plant form', () => {
    const update = wrap(<EditPlantModal plant={plant()} isOpen onClose={() => {}} />);
    update(<EditPlantModal plant={plant({ name: 'Renamed' })} isOpen onClose={() => {}} />);
    expect(screen.getByLabelText(/^plant name/i)).toHaveValue('Renamed');
  });

  it('keeps the chosen destination in Move', async () => {
    const user = userEvent.setup();
    const update = wrap(<MovePlantsDialog plant={plant()} isOpen onClose={() => {}} />);
    await screen.findByRole('option', { name: 'Kitchen' });
    await user.selectOptions(screen.getByRole('combobox'), 's1');

    update(<MovePlantsDialog plant={plant(refetched)} isOpen onClose={() => {}} />);
    expect(screen.getByRole('combobox')).toHaveValue('s1');
  });
});
