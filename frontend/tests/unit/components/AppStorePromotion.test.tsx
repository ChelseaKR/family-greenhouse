import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate, type NavigateFunction } from 'react-router';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

const site = vi.hoisted(() => ({ id: null as string | null }));
vi.mock('@/config/site', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/config/site')>();
  return Object.defineProperty({ ...actual }, 'WEB_APP_STORE_ID', { get: () => site.id });
});

import '@/i18n';
import { AppBannerGuard } from '@/components/AppBannerGuard';
import { Footer } from '@/components/Footer';

const TAG = 'meta[name="apple-itunes-app"]';

function pretendNative() {
  vi.stubGlobal('Capacitor', { isNativePlatform: () => true, getPlatform: () => 'ios' });
}

function shipTag() {
  document.head.insertAdjacentHTML(
    'beforeend',
    '<meta name="apple-itunes-app" content="app-id=6812185914" />'
  );
}

let navigate: NavigateFunction;
function Navigator() {
  navigate = useNavigate();
  return null;
}

function renderAt(path: string) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <Navigator />
        <AppBannerGuard />
        <Footer />
      </MemoryRouter>
    </QueryClientProvider>
  );
}

const link = () => screen.queryByRole('link', { name: 'iPhone app' });

afterEach(() => {
  cleanup();
  site.id = null;
  vi.unstubAllGlobals();
  document.querySelector(TAG)?.remove();
});

describe('footer App Store link', () => {
  it('is absent while the id is unset', () => {
    renderAt('/pricing');
    expect(link()).toBeNull();
  });

  it('opens the App Store page once the id is set', () => {
    site.id = '6812185914';
    renderAt('/pricing');
    expect(link()).toHaveAttribute('href', 'https://apps.apple.com/app/id6812185914');
  });

  it('is absent on a sitter link, on /gift and inside the apps', () => {
    site.id = '6812185914';
    for (const path of ['/sit/secret-token', '/gift']) {
      renderAt(path);
      expect(link(), path).toBeNull();
      cleanup();
    }
    pretendNative();
    renderAt('/pricing');
    expect(link()).toBeNull();
  });
});

describe('AppBannerGuard', () => {
  it('keeps the tag between public pages and drops it on a private one', () => {
    shipTag();
    renderAt('/');
    act(() => void navigate('/care/monstera'));
    expect(document.querySelector(TAG)).not.toBeNull();
    act(() => void navigate('/sit/secret-token'));
    expect(document.querySelector(TAG)).toBeNull();
  });

  it('drops the tag inside the apps, even on a public page', () => {
    shipTag();
    pretendNative();
    renderAt('/');
    expect(document.querySelector(TAG)).toBeNull();
  });
});
