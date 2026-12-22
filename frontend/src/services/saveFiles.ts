import { isNativeApp } from '@/lib/platform';

export interface SavedFile {
  name: string;
  /** e.g. `text/csv`. */
  type: string;
  content: string;
}

/**
 * Hands files to the person: a download on the website, the system share
 * sheet in the apps (Save to Files, Mail, AirDrop).
 *
 * In the iPhone app the download did nothing at all. WKWebView drops a click
 * on an `<a download>` unless the app handles it, so "Download my data" asked
 * the server for the export and then showed nothing (found on the simulator
 * 2026-12-21).
 *
 * The apps use the web view's own `navigator.share` with real files. Where it
 * is missing (Android's WebView) or refuses, because the export took longer
 * to arrive than a tap counts for, the same text goes to the share sheet
 * through `@capacitor/share`, so the export always reaches the person.
 */
export async function saveFiles(files: SavedFile[]): Promise<void> {
  if (!isNativeApp()) {
    for (const file of files) download(file);
    return;
  }
  const data = {
    files: files.map((f) => new File([f.content], f.name, { type: f.type })),
  };
  if (typeof navigator.share === 'function' && navigator.canShare?.(data)) {
    try {
      await navigator.share(data);
      return;
    } catch (error) {
      // Closing the sheet is an answer, not a failure.
      if (error instanceof DOMException && error.name === 'AbortError') return;
    }
  }
  const { Share } = await import('@capacitor/share');
  try {
    await Share.share({
      title: files[0].name,
      text: files.map((f) => f.content).join('\n\n'),
    });
  } catch (error) {
    if (!/cancel/i.test(error instanceof Error ? error.message : String(error))) throw error;
  }
}

function download({ name, type, content }: SavedFile): void {
  const url = URL.createObjectURL(new Blob([content], { type: `${type};charset=utf-8` }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
