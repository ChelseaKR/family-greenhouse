import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AskFamilyDialog } from '@/features/tasks/AskFamilyDialog';
import { ReportResponseControl } from '@/features/chat/ReportResponseControl';
import { chatService } from '@/services/chatService';
import type { NativeFormSheetRequest, NativeFormSheetResult } from '@/config/nativeFormSheet';

/**
 * "Ask family" and "Report response" in the apps: native form sheets. Only
 * the sheet's own submit button sends; Cancel or a swipe down sends nothing.
 * The bridge is stubbed at NativeChrome, so the real presentFormSheet runs.
 */
const chrome = vi.hoisted(() => ({ presentForm: vi.fn(), dismissPresented: vi.fn() }));
vi.mock('@/services/nativeChrome', () => ({ NativeChrome: chrome }));

function pretendApp(methods: string[]) {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
    PluginHeaders: [{ name: 'NativeChrome', methods: methods.map((name) => ({ name })) }],
  };
}

const request = (call: number) => chrome.presentForm.mock.calls[call][0] as NativeFormSheetRequest;
const answer = (values: NativeFormSheetResult['values']) =>
  chrome.presentForm.mockResolvedValueOnce({ values });
const settle = () => new Promise((resolve) => setTimeout(resolve, 50));

beforeEach(() => {
  chrome.presentForm.mockReset();
  chrome.presentForm.mockResolvedValue({ values: null });
  chrome.dismissPresented.mockReset();
  chrome.dismissPresented.mockResolvedValue(undefined);
  pretendApp(['present', 'presentForm']);
});

afterEach(() => {
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
  vi.restoreAllMocks();
});

describe('Ask family as a native form sheet', () => {
  function renderAsk() {
    const onClose = vi.fn();
    const onConfirm = vi.fn();
    const utils = render(
      <AskFamilyDialog
        isOpen
        plantName="Monstera"
        isPending={false}
        onClose={onClose}
        onConfirm={onConfirm}
      />
    );
    return { onClose, onConfirm, ...utils };
  }

  it('asks for one optional note, says who is told, and sends what was typed', async () => {
    answer({ note: 'Away until Sunday' });
    const { onConfirm, onClose } = renderAsk();
    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith('Away until Sunday'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(request(0)).toMatchObject({ title: 'Ask about Monstera', submit: 'Ask' });
    expect(request(0)).not.toHaveProperty('message');
    expect(request(0).fields).toHaveLength(1);
    expect(request(0).fields[0]).toMatchObject({
      kind: 'text',
      id: 'note',
      value: '',
      multiline: true,
      maxLength: 200,
      label: expect.stringMatching(/optional.*tells everyone at home except you/i),
    });
    expect(request(0).fields[0]).not.toHaveProperty('required');
  });

  it('sends with no note, and never more than the server accepts', async () => {
    answer({ note: '' });
    const first = renderAsk();
    await waitFor(() => expect(first.onConfirm).toHaveBeenCalledWith(''));
    first.unmount();

    // Swift counts an emoji as one character; the server counts two units.
    answer({ note: `a${'🌱'.repeat(150)}` });
    const second = renderAsk();
    await waitFor(() => expect(second.onConfirm).toHaveBeenCalledWith(`a${'🌱'.repeat(99)}`));
  });

  it('Cancel or a swipe down closes and sends nothing', async () => {
    const { onConfirm, onClose } = renderAsk();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    await settle();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('shows the web dialog if the sheet cannot be shown', async () => {
    chrome.presentForm.mockRejectedValueOnce(new Error('refused'));
    const { onConfirm, onClose } = renderAsk();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(onConfirm).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closes the sheet if the page goes away', async () => {
    chrome.presentForm.mockReturnValueOnce(new Promise(() => {}));
    const { unmount } = renderAsk();
    await waitFor(() => expect(chrome.presentForm).toHaveBeenCalled());
    const { token } = request(0);
    unmount();
    await waitFor(() => expect(chrome.dismissPresented).toHaveBeenCalledWith({ token }));
  });

  it.each([
    ['the website', () => delete (window as unknown as { Capacitor?: unknown }).Capacitor],
    ['an app without form sheets', () => pretendApp(['present'])],
  ])('%s keeps the web dialog', async (_name, setUp) => {
    setUp();
    renderAsk();
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/tells everyone at home except you/)).toBeInTheDocument();
    await settle();
    expect(chrome.presentForm).not.toHaveBeenCalled();
  });
});

describe('Report response as a native form sheet', () => {
  function renderReport() {
    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    return render(
      <QueryClientProvider client={client}>
        <ReportResponseControl conversationId="conv-1" responseText="Use twice as much." />
      </QueryClientProvider>
    );
  }
  const openReport = () => userEvent.click(screen.getByRole('button', { name: 'Report response' }));

  it('offers every reason and details, sends them, and confirms', async () => {
    const send = vi
      .spyOn(chatService, 'reportResponse')
      .mockResolvedValue({ accepted: true, reportId: 'r1' });
    answer({ reason: 'unsafe', details: ' Dangerous dose ' });
    renderReport();
    await openReport();
    expect(await screen.findByText('Response reported. Thank you.')).toBeVisible();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      conversationId: 'conv-1',
      responseText: 'Use twice as much.',
      reason: 'unsafe',
      details: 'Dangerous dose',
    });
    expect(request(0)).toMatchObject({
      title: 'Report response',
      submit: 'Send',
      fields: [
        {
          kind: 'choice',
          id: 'reason',
          label: 'What went wrong?',
          value: 'incorrect',
          options: [
            { id: 'incorrect', title: 'Incorrect or misleading' },
            { id: 'unsafe', title: 'Unsafe advice' },
            { id: 'offensive', title: 'Offensive content' },
            { id: 'other', title: 'Something else' },
          ],
        },
        { kind: 'text', id: 'details', multiline: true, maxLength: 1000 },
      ],
    });
  });

  it('Cancel, a swipe down, or a reason it never offered sends nothing', async () => {
    const send = vi.spyOn(chatService, 'reportResponse');
    answer(null);
    answer({ reason: 'made-up', details: '' });
    renderReport();
    await openReport();
    await settle();
    await openReport();
    await waitFor(() => expect(chrome.presentForm).toHaveBeenCalledTimes(2));
    await settle();
    expect(send).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Report response' })).toBeVisible();
  });

  it('a refused report opens again with what was entered and why, and stays on the page', async () => {
    vi.spyOn(chatService, 'reportResponse').mockRejectedValue(new Error('Server is resting'));
    answer({ reason: 'offensive', details: 'Rude' });
    renderReport();
    await openReport();
    await waitFor(() => expect(chrome.presentForm).toHaveBeenCalledTimes(2));
    const { message, fields } = request(1);
    expect(message).toBeTruthy();
    expect(fields).toMatchObject([{ value: 'offensive' }, { value: 'Rude' }]);
    // That second sheet was closed: the page still says it was not sent.
    expect(await screen.findByRole('alert')).toHaveTextContent(message!);
    expect(screen.queryByText('Response reported. Thank you.')).toBeNull();
    expect(screen.getByRole('button', { name: 'Report response' })).toBeVisible();
  });

  it('opens the web form if the sheet cannot be shown', async () => {
    chrome.presentForm.mockRejectedValueOnce(new Error('refused'));
    renderReport();
    await openReport();
    expect(await screen.findByLabelText('What went wrong?')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Submit report' })).toBeVisible();
  });

  it.each([
    ['the website', () => delete (window as unknown as { Capacitor?: unknown }).Capacitor],
    ['an app without form sheets', () => pretendApp(['present'])],
  ])('%s keeps the web form', async (_name, setUp) => {
    setUp();
    renderReport();
    await openReport();
    expect(screen.getByLabelText('What went wrong?')).toBeVisible();
    expect(chrome.presentForm).not.toHaveBeenCalled();
  });
});
