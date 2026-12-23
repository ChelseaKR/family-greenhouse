import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The plant care chat in the apps' native frame. Its height was 100dvh inside a
 * page at least 100vh tall, so with the keyboard up the page could slide by the
 * navigation bar's height, and did: an empty band between the message box and
 * the keyboard (seen on an iPhone, iOS 27.4 beta). jsdom lays nothing out, so
 * the rules that leave the page nothing to scroll are pinned here.
 */
const read = (path: string) => readFileSync(resolve(__dirname, '../../../src', path), 'utf8');
const css = read('index.css').replace(/\/\*[\s\S]*?\*\//g, '');
const chat = read('features/chat/ChatPage.tsx');

/** The body of the rule for exactly `selector`. */
function rule(selector: string): string {
  const at = css.indexOf(`${selector} {`);
  expect(at, `index.css: ${selector}`).toBeGreaterThan(-1);
  return css.slice(at, css.indexOf('}', at));
}

describe('a screen that fills the native frame', () => {
  it('takes the page’s own layout height, not the viewport units’', () => {
    expect(rule('html[data-native-frame]:has([data-fills-frame])')).toMatch(
      /height: min\(100%, 100dvh\)/
    );
    expect(chat).toContain('data-fills-frame');
    expect(chat).not.toMatch(/native-frame:h-dvh/);
  });

  it('leaves no ancestor taller than it, so the page cannot slide', () => {
    expect(rule('html[data-native-frame] :has([data-fills-frame])')).toMatch(/min-height: 0/);
    expect(chat).toMatch(/className="[^"]*min-h-0 flex-1 flex-col overflow-hidden/);
    // Layout's min-h-screen is a utility: only the same layer outranks it.
    const layer = css.lastIndexOf('@layer', css.indexOf('[data-fills-frame]'));
    expect(css.slice(layer, layer + 20)).toContain('@layer utilities');
  });

  it('clips the screen-reader-only names inside the log', () => {
    // Absolutely positioned, they made the page as tall as the conversation.
    expect(chat).toMatch(/className="relative min-h-0 flex-1 [^"]*overflow-y-auto/);
  });
});
