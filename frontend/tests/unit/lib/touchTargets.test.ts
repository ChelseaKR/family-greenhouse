import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { correctTouchTargets, initTouchTargets } from '@/lib/touchTargets';

/**
 * iOS can report a touch's position correctly and its target too low. The
 * element under the finger must get the whole touch, and the wrong one none
 * of it.
 */
let above: HTMLElement;
let below: HTMLElement;
let under: Element | null;
let stop: (() => void) | null = null;
const heard: string[] = [];

const originalFromPoint = document.elementFromPoint;

function pointer(type: string, target: Element, init: PointerEventInit = {}) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      pointerType: 'touch',
      pointerId: 7,
      clientX: 10,
      clientY: 20,
      ...init,
    })
  );
}

function touch(type: string, target: Element, fingers = 1) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = { clientX: 10, clientY: 20 };
  Object.assign(event, {
    touches: type === 'touchend' ? [] : Array(fingers).fill(point),
    targetTouches: [],
    changedTouches: [point],
  });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  heard.length = 0;
  document.body.innerHTML = '<div id="above"></div><div id="below"></div>';
  above = document.getElementById('above')!;
  below = document.getElementById('below')!;
  under = above;
  document.elementFromPoint = () => under;
  // The browser's constructor refuses anything but real Touch objects.
  vi.stubGlobal(
    'TouchEvent',
    class extends Event {
      touches: unknown;
      changedTouches: unknown;
      constructor(type: string, init: EventInit & { touches: unknown; changedTouches: unknown }) {
        super(type, init);
        this.touches = init.touches;
        this.changedTouches = init.changedTouches;
      }
    }
  );
  for (const node of [above, below]) {
    for (const type of [
      'pointerdown',
      'pointermove',
      'pointerup',
      'pointercancel',
      'touchstart',
      'touchmove',
      'touchend',
    ]) {
      node.addEventListener(type, () => heard.push(`${node.id} ${type}`));
    }
  }
});

afterEach(() => {
  stop?.();
  stop = null;
  document.elementFromPoint = originalFromPoint;
  vi.unstubAllGlobals();
  delete (window as unknown as { Capacitor?: unknown }).Capacitor;
});

describe('correctTouchTargets', () => {
  it('sends a misdirected swipe to the element under the finger, start to end', () => {
    stop = correctTouchTargets();
    pointer('pointerdown', below);
    under = below; // the finger moves off; the touch still belongs to where it began
    pointer('pointermove', below, { clientX: 60 });
    pointer('pointerup', below, { clientX: 90 });
    expect(heard).toEqual(['above pointerdown', 'above pointermove', 'above pointerup']);
  });

  it('keeps the position and the finger', () => {
    stop = correctTouchTargets();
    const seen = vi.fn();
    above.addEventListener('pointerdown', (e) => seen(e.pointerId, e.clientX, e.clientY));
    pointer('pointerdown', below);
    expect(seen).toHaveBeenCalledExactlyOnceWith(7, 10, 20);
  });

  it('leaves a touch alone when the target is right, or nothing is there', () => {
    stop = correctTouchTargets();
    under = below;
    pointer('pointerdown', below);
    pointer('pointerup', below);
    under = null;
    pointer('pointerdown', below);
    expect(heard).toEqual(['below pointerdown', 'below pointerup', 'below pointerdown']);
  });

  it('leaves a mouse alone, and forgets a touch once it ends', () => {
    stop = correctTouchTargets();
    pointer('pointerdown', below, { pointerType: 'mouse' });
    pointer('pointerdown', below);
    pointer('pointercancel', below);
    pointer('pointermove', below);
    expect(heard).toEqual([
      'below pointerdown',
      'above pointerdown',
      'above pointercancel',
      'below pointermove',
    ]);
  });

  it('corrects touch events too, and passes on a refusal to scroll', () => {
    stop = correctTouchTargets();
    above.addEventListener('touchmove', (e) => e.preventDefault());
    touch('touchstart', below);
    expect(touch('touchmove', below).defaultPrevented).toBe(true);
    touch('touchend', below);
    // Over: the next move is not part of a corrected touch.
    expect(touch('touchmove', below).defaultPrevented).toBe(false);
    expect(heard).toEqual([
      'above touchstart',
      'above touchmove',
      'above touchend',
      'below touchmove',
    ]);
  });
});

describe('initTouchTargets', () => {
  const app = (platform: string, plugin: boolean) => {
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => platform,
      PluginHeaders: plugin ? [{ name: 'NativeChrome' }] : [],
    };
  };
  it('listens only in the iPhone app with native bars', () => {
    const listen = vi.spyOn(window, 'addEventListener').mockImplementation(() => {});
    initTouchTargets(); // the website
    app('android', true);
    initTouchTargets();
    app('ios', false);
    initTouchTargets();
    expect(listen).not.toHaveBeenCalled();
    app('ios', true);
    initTouchTargets();
    expect(listen).toHaveBeenCalled();
    listen.mockRestore();
  });
});
