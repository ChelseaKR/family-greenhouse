import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveFiles } from '@/services/saveFiles';

const share = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/share', () => ({ Share: { share } }));

const FILE = { name: 'export.json', type: 'application/json', content: '{"a":1}' };
const web = navigator as unknown as { share?: unknown; canShare?: unknown };

function pretendApp() {
  (window as unknown as { Capacitor?: unknown }).Capacitor = {
    isNativePlatform: () => true,
    getPlatform: () => 'ios',
  };
}

describe('saveFiles', () => {
  let clicked: string[] = [];

  beforeEach(() => {
    clicked = [];
    share.mockReset().mockResolvedValue({});
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      clicked.push(this.download);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    delete web.share;
    delete web.canShare;
  });

  it('downloads each file on the website and never opens a share sheet', async () => {
    web.share = vi.fn();
    await saveFiles([FILE, { ...FILE, name: 'two.json' }]);
    expect(clicked).toEqual(['export.json', 'two.json']);
    expect(web.share).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
  });

  it('shares the real file in the app, where a download does nothing', async () => {
    pretendApp();
    const webShare = vi.fn().mockResolvedValue(undefined);
    web.share = webShare;
    web.canShare = () => true;
    await saveFiles([FILE]);
    const [file] = webShare.mock.calls[0][0].files as File[];
    expect([file.name, file.type]).toEqual(['export.json', 'application/json']);
    expect(clicked).toEqual([]);
    expect(share).not.toHaveBeenCalled();
  });

  it('takes a closed sheet as an answer', async () => {
    pretendApp();
    web.share = vi.fn().mockRejectedValue(new DOMException('x', 'AbortError'));
    web.canShare = () => true;
    await expect(saveFiles([FILE])).resolves.toBeUndefined();
    expect(share).not.toHaveBeenCalled();
  });

  it('shares the text when the web view refuses the file', async () => {
    pretendApp();
    web.share = vi.fn().mockRejectedValue(new DOMException('x', 'NotAllowedError'));
    web.canShare = () => true;
    await saveFiles([FILE]);
    expect(share).toHaveBeenCalledWith({ title: 'export.json', text: '{"a":1}' });
  });

  it('reports a share that failed', async () => {
    pretendApp();
    share.mockRejectedValue(new Error('Error sharing item'));
    await expect(saveFiles([FILE])).rejects.toThrow('Error sharing item');
  });
});
