import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { SitPage } from '@/features/sitter/SitPage';
import { gaPageLocation, gaReferrer } from '@/services/googleAnalytics';
import {
  sitterService,
  SitterLinkInactiveError,
  type SitterTask,
  type SitterView,
} from '@/services/sitterService';

vi.mock('@/services/sitterService', async () => {
  const actual = await vi.importActual<typeof import('@/services/sitterService')>(
    '@/services/sitterService'
  );
  return {
    ...actual,
    sitterService: { getView: vi.fn(), completeTask: vi.fn() },
  };
});

const getView = vi.mocked(sitterService.getView);
const completeTask = vi.mocked(sitterService.completeTask);

function renderPage(token = 'a'.repeat(64)) {
  return render(
    <MemoryRouter initialEntries={[`/sit/${token}`]}>
      <Routes>
        <Route path="/sit/:token" element={<SitPage />} />
        <Route path="/" element={<div>Home</div>} />
      </Routes>
    </MemoryRouter>
  );
}

const waterTask: SitterTask = {
  taskId: 't1',
  plantName: 'Monstera',
  taskType: 'water',
  // Two days ago: overdue by the calendar day the page reads. A due date a
  // second ago is today's job, whatever the server's instant-rule flag says.
  dueDate: new Date(Date.now() - 2 * 86_400_000).toISOString(),
  spaceName: 'Living Room',
  placementNote: 'east window, top shelf',
  overdue: true,
};

const view: SitterView = {
  label: 'The Smiths’ plants',
  expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  tasks: [waterTask],
};

const SITTER_TOKEN = 'b'.repeat(64);
/** Every place in a link's address a sitter token could hide. */
const carriesToken = (href: string) => decodeURIComponent(href).includes(SITTER_TOKEN);

describe('SitPage footer link', () => {
  beforeEach(() => vi.clearAllMocks());

  async function footerHref(): Promise<string> {
    getView.mockResolvedValue(view);
    renderPage(SITTER_TOKEN);
    const link = await screen.findByRole('link', { name: 'Family Greenhouse' });
    return link.getAttribute('href') ?? '';
  }

  it('is tagged with a fixed source and medium, so the loop can be read in GA', async () => {
    const href = await footerHref();
    const url = new URL(href, 'https://familygreenhouse.net');
    expect(url.pathname).toBe('/');
    expect(Array.from(url.searchParams.keys())).toEqual(['utm_source', 'utm_medium']);
    expect(url.searchParams.get('utm_source')).toBe('sitter_link');
    expect(url.searchParams.get('utm_medium')).toBe('referral');
  });

  it('never carries the token', async () => {
    expect(carriesToken(await footerHref())).toBe(false);
  });

  it('GA receives the tag unchanged on the home page, and no token from the sitter page', async () => {
    const href = await footerHref();
    const url = new URL(href, 'https://familygreenhouse.net');
    expect(gaPageLocation(url.origin, url.pathname, url.search)).toBe(url.href);
    expect(gaPageLocation(url.origin, `/sit/${SITTER_TOKEN}`, '')).toBe(`${url.origin}/sit/:token`);
    expect(gaPageLocation(url.origin, `/sit/${SITTER_TOKEN}/brief`, '')).toBe(
      `${url.origin}/sit/:token/brief`
    );
    expect(gaReferrer(`${url.origin}/sit/${SITTER_TOKEN}`, url.origin)).toBe(
      `${url.origin}/sit/:token`
    );
  });

  it('negative control: the token check catches a token in the path, query or encoded', () => {
    expect(carriesToken(`/sit/${SITTER_TOKEN}`)).toBe(true);
    expect(carriesToken(`/?utm_content=${SITTER_TOKEN}`)).toBe(true);
    expect(carriesToken(`/?next=${encodeURIComponent(`/sit/${SITTER_TOKEN}`)}`)).toBe(true);
  });
});

describe('SitPage handoff-brief link', () => {
  beforeEach(() => vi.clearAllMocks());

  it('offers the brief only when the household’s plan includes it', async () => {
    getView.mockResolvedValue({ ...view, briefAvailable: true });
    renderPage();
    expect(await screen.findByRole('link', { name: /full plant-care brief/i })).toBeInTheDocument();
  });

  it('does not offer a brief the link cannot open', async () => {
    getView.mockResolvedValue({ ...view, briefAvailable: false });
    renderPage();
    await screen.findByText(/Water the Monstera/i);
    expect(screen.queryByRole('link', { name: /full plant-care brief/i })).not.toBeInTheDocument();
  });

  it('treats an older backend that omits the flag as "no brief", not as available', async () => {
    getView.mockResolvedValue(view);
    renderPage();
    await screen.findByText(/Water the Monstera/i);
    expect(screen.queryByRole('link', { name: /full plant-care brief/i })).not.toBeInTheDocument();
  });
});

describe('SitPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders the due-task list with a warm, plain instruction', async () => {
    getView.mockResolvedValue(view);
    renderPage();

    expect(await screen.findByText(/Water the Monstera/i)).toBeInTheDocument();
    expect(screen.getByText(/Living Room · east window, top shelf/i)).toBeInTheDocument();
    expect(screen.getByText(/Overdue/i)).toBeInTheDocument();
    // Single h1 for accessibility.
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    // The token is passed straight through to the service.
    expect(getView).toHaveBeenCalledWith('a'.repeat(64), expect.anything());
  });

  it('tells the sitter how long they are covering for', async () => {
    // The window is the whole scope of what a sitter has been handed, and the
    // API has always returned it — the page just never said.
    getView.mockResolvedValue(view);
    renderPage();

    expect(await screen.findByText(/You’re covering until/)).toBeInTheDocument();
    expect(screen.getByText(/stops working on its own/)).toBeInTheDocument();
  });

  it('checks a task off and removes it from the list (optimistic)', async () => {
    getView.mockResolvedValue(view);
    completeTask.mockResolvedValue({ ...waterTask, overdue: false });
    const user = userEvent.setup();
    renderPage();

    const doneBtn = await screen.findByRole('button', {
      name: /mark .*Water the Monstera.* as done/i,
    });
    await user.click(doneBtn);

    await waitFor(() => expect(screen.queryByText(/Water the Monstera/i)).not.toBeInTheDocument());
    expect(completeTask).toHaveBeenCalledWith('a'.repeat(64), 't1', waterTask.dueDate);
    expect(await screen.findByText(/all caught up/i)).toBeInTheDocument();
    expect(screen.getByText(/Everything on the list has been looked after/)).toBeInTheDocument();
  });

  it('does not thank a sitter who arrived to an empty list', async () => {
    // `remaining.length === 0` is true before anything is done, so a window
    // with nothing scheduled used to greet a sitter with "All caught up —
    // you're a star / Every plant has been looked after", crediting them with
    // work nobody did on a page they cannot check against (#604).
    getView.mockResolvedValue({ ...view, tasks: [] });
    renderPage();

    expect(await screen.findByText('Nothing to do right now')).toBeInTheDocument();
    expect(screen.queryByText(/all caught up/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/has been looked after/)).not.toBeInTheDocument();
  });

  it('shows a friendly message for an expired / revoked link', async () => {
    getView.mockRejectedValue(new SitterLinkInactiveError());
    renderPage();

    expect(await screen.findByText(/no longer active/i)).toBeInTheDocument();
    // No raw error / stack — just the friendly copy.
    expect(screen.queryByText(/something went wrong/i)).not.toBeInTheDocument();
  });

  it('shows a generic error for an unexpected failure', async () => {
    getView.mockRejectedValue(new Error('boom'));
    renderPage();
    expect(await screen.findByText(/something went wrong/i)).toBeInTheDocument();
  });

  it('falls back to the inactive screen if the link expires mid-session', async () => {
    getView.mockResolvedValue(view);
    completeTask.mockRejectedValue(new SitterLinkInactiveError());
    const user = userEvent.setup();
    renderPage();

    const doneBtn = await screen.findByRole('button', { name: /as done/i });
    await user.click(doneBtn);
    expect(await screen.findByText(/no longer active/i)).toBeInTheDocument();
  });
});

describe('SitPage when Done does not save', () => {
  beforeEach(() => vi.clearAllMocks());

  // Anything other than "link inactive" (a 5xx, a timeout, no signal) used
  // to stop the spinner and leave the row with no word about why.
  it('says it did not save, inside the live region, and leaves the task to retry', async () => {
    getView.mockResolvedValue(view);
    completeTask.mockRejectedValueOnce(new Error('Service unavailable'));
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /as done/i }));

    const message = await screen.findByText(
      'That didn’t save. Check your connection and tap Done again.'
    );
    expect(message.closest('[aria-live="polite"]')).not.toBeNull();
    // Still undone, still actionable.
    const retry = screen.getByRole('button', { name: /mark .*Water the Monstera.* as done/i });
    expect(retry).toBeEnabled();
    expect(screen.queryByText(/all caught up/i)).not.toBeInTheDocument();

    // A retry that works clears the error.
    completeTask.mockResolvedValueOnce(undefined as never);
    await user.click(retry);
    expect(await screen.findByText(/all caught up/i)).toBeInTheDocument();
    expect(
      screen.queryByText('That didn’t save. Check your connection and tap Done again.')
    ).not.toBeInTheDocument();
  });
});

describe('SitPage completion hands the sitter something to hold on to', () => {
  beforeEach(() => vi.clearAllMocks());

  const second: SitterTask = {
    taskId: 't2',
    plantName: 'Fern',
    taskType: 'water',
    dueDate: new Date(Date.now() + 86_400_000).toISOString(),
    spaceName: 'Kitchen',
    placementNote: null,
    overdue: false,
  };

  // The completed row is removed from the list. Both of the things that row
  // carried have to be replaced deliberately: a polite region announces
  // insertions and says nothing at all about a deletion, and the focus the
  // removed <li> held falls to <body>. This page is a single interaction
  // repeated, for a guest with no account and no other way back in.
  it('moves focus to the next task and says what was done', async () => {
    getView.mockResolvedValue({ ...view, tasks: [waterTask, second] });
    completeTask.mockResolvedValue(undefined as never);
    const user = userEvent.setup();
    renderPage();

    const first = await screen.findByRole('button', { name: /Water the Monstera/i });
    await user.click(first);

    const next = await screen.findByRole('button', { name: /Water the Fern/i });
    await waitFor(() => expect(document.activeElement).toBe(next));
    expect(screen.getByText('Marked as done: Monstera.')).toBeInTheDocument();
  });

  it('moves focus to the closing summary when that was the last task', async () => {
    getView.mockResolvedValue({ ...view, tasks: [waterTask] });
    completeTask.mockResolvedValue(undefined as never);
    const user = userEvent.setup();
    renderPage();

    await user.click(await screen.findByRole('button', { name: /Water the Monstera/i }));

    const summaryTitle = await screen.findByText(/All caught up/i);
    await waitFor(() => {
      // `<body>` contains everything, so "contains the summary" alone would
      // pass on exactly the bug this asserts against.
      expect(document.activeElement).not.toBe(document.body);
      expect(document.activeElement).toHaveAttribute('tabindex', '-1');
      expect(document.activeElement?.contains(summaryTitle)).toBe(true);
    });
  });
});

describe('SitPage after a failed load', () => {
  beforeEach(() => vi.clearAllMocks());

  it('can be tried again without leaving the page', async () => {
    // The link opens inside the iPhone app, which has no reload button.
    getView.mockRejectedValueOnce(new TypeError('Load failed')).mockResolvedValue(view);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(/Water the Monstera/)).toBeInTheDocument();
    expect(getView).toHaveBeenCalledTimes(2);
  });
});
