import { beforeEach, describe, expect, it } from 'vitest';
import { http, HttpResponse } from 'msw';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AddTaskModal } from '@/features/plants/AddTaskModal';
import { EditPlantModal } from '@/features/plants/EditPlantModal';
import { EditTaskModal } from '@/features/plants/EditTaskModal';
import type { Plant, Task } from '@/services/plantService';
import { useAuthStore } from '@/store/authStore';
import { server } from '../../msw/server';

/** A refused save always says why, in the app's own words. */
const API = 'http://localhost:4000';
const PLANT: Plant = {
  id: 'p1',
  householdId: 'hh-1',
  name: 'Monstera',
  species: null,
  location: null,
  imageUrl: null,
  notes: null,
  createdAt: '',
  createdBy: 'u1',
  updatedAt: '',
};
const TASK: Task = {
  id: 't1',
  plantId: 'p1',
  plantName: 'Monstera',
  type: 'water',
  frequency: 7,
  lastCompleted: null,
  nextDue: '2026-05-01T00:00:00.000Z',
  assignedTo: null,
  assignedToName: null,
  notes: null,
  createdBy: 'u1',
  createdAt: '',
};

function show(ui: React.ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

beforeEach(() => {
  useAuthStore.setState({ accessToken: 'access-1', activeHouseholdId: 'hh-1' });
  server.use(
    http.get(`${API}/species/search`, () => HttpResponse.json({ source: 'perenual', results: [] })),
    http.get(`${API}/spaces`, () => HttpResponse.json([]))
  );
});

describe('plant and task form messages', () => {
  it('Edit plant says the notes are too long instead of doing nothing', async () => {
    show(<EditPlantModal plant={PLANT} isOpen onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'x'.repeat(1001) } });
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Notes are too long')).toBeInTheDocument();
    expect(screen.getByLabelText('Notes')).toHaveAccessibleDescription('Notes are too long');
  });

  it('Edit plant words a too-long name as the app does', async () => {
    show(<EditPlantModal plant={PLANT} isOpen onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/^plant name/i), { target: { value: 'x'.repeat(101) } });
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Name is too long')).toBeInTheDocument();
  });

  it.each([
    ['Add', <AddTaskModal key="a" plantId="p1" isOpen onClose={() => {}} />, /^add task$/i],
    ['Edit', <EditTaskModal key="e" task={TASK} isOpen onClose={() => {}} />, /save changes/i],
  ])('%s task says the notes are too long', async (_name, ui, submit) => {
    show(ui);
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'x'.repeat(501) } });
    await userEvent.click(screen.getByRole('button', { name: submit }));
    expect(await screen.findByText('Notes are too long')).toBeInTheDocument();
  });

  it.each(['', '400'])('Edit task explains a frequency of "%s"', async (value) => {
    show(<EditTaskModal task={TASK} isOpen onClose={() => {}} />);
    fireEvent.change(screen.getByLabelText(/frequency/i), { target: { value } });
    await userEvent.click(screen.getByRole('button', { name: /save changes/i }));
    expect(await screen.findByText('Enter a number of days from 1 to 365')).toBeInTheDocument();
  });
});
