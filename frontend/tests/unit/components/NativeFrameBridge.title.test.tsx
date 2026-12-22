import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const update = vi.hoisted(() => vi.fn((_update: { title: string }) => Promise.resolve()));
vi.mock('@/services/nativeChrome', () => ({
  NativeChrome: {
    configure: () => Promise.resolve(),
    update,
    addListener: () => Promise.resolve({ remove: () => Promise.resolve() }),
  },
}));
vi.mock('@/services/householdService', async (original) => ({
  ...(await original<object>()),
  listMyHouseholds: () => Promise.resolve([]),
}));

import NativeFrameBridge from '@/components/NativeFrameBridge';
import { useAuthStore } from '@/store/authStore';

const signedOut = useAuthStore.getState();

function open(path: string, title: string, householdId: string | null) {
  useAuthStore.setState({
    isAuthenticated: true,
    user: { id: 'u1', email: 'a@example.com', name: 'A', householdId },
  } as never);
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <div id="main-content">
          <h1>{title}</h1>
        </div>
        <NativeFrameBridge />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

describe('the page title and the native bar', () => {
  afterEach(() => {
    cleanup();
    update.mockClear();
    useAuthStore.setState(signedOut, true);
  });

  it('stays in the page on the setup screen, which has no bar', async () => {
    const { container } = open('/onboarding', 'Set up your household', null);
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][0]).toMatchObject({ chrome: 'none' });
    expect(container.querySelector('h1')).not.toHaveAttribute('data-native-title');
  });

  it('moves to the bar on a screen that has one', async () => {
    const { container } = open('/settings', 'Settings', 'h1');
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][0]).toMatchObject({ chrome: 'tabs' });
    expect(container.querySelector('h1')).toHaveAttribute('data-native-title', 'bar');
  });
});
