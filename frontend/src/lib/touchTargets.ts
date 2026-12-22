import { getNativePlatform, hasNativeFrame } from './platform';

/**
 * Sends each touch in the iPhone app to the element under the finger.
 *
 * Under the native bars the web view has a top content inset, and WebKit then
 * reports a touch's position correctly but its `target` too low by that inset
 * (about 167pt under a large title; seen on iOS 26.5, reported since 18.4:
 * developer.apple.com/forums/thread/777756 and /788051). Clicks are not
 * affected, so buttons work, but a swipe on one task row moved a row further
 * down, and a dialog could take a tap inside it for one outside.
 *
 * When the target is wrong, the event is stopped before anything else hears
 * it and sent again to the right element, which then gets the rest of that
 * touch too, as the platform does. When the target is right, nothing changes.
 */
const POINTER_EVENTS = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const;
const TOUCH_EVENTS = ['touchstart', 'touchmove', 'touchend', 'touchcancel'] as const;

/** The element that should have had the event, or null if it did. */
function missed(target: EventTarget | null, x: number, y: number): Element | null {
  const real = document.elementFromPoint(x, y);
  return real && real !== target ? real : null;
}

/** What this module sent itself, so it is not looked at twice. */
const copies = new WeakSet<Event>();

function resend(event: Event, copy: Event, to: Element) {
  event.stopImmediatePropagation();
  copies.add(copy);
  to.dispatchEvent(copy);
  if (copy.defaultPrevented && event.cancelable) event.preventDefault();
}

export function correctTouchTargets(): () => void {
  const pointers = new Map<number, Element>();
  let touched: Element | null = null;

  const onPointer = (event: PointerEvent) => {
    if (copies.has(event) || event.pointerType !== 'touch') return;
    if (event.type === 'pointerdown') {
      const real = missed(event.target, event.clientX, event.clientY);
      if (real) pointers.set(event.pointerId, real);
      else pointers.delete(event.pointerId);
    }
    const to = pointers.get(event.pointerId);
    if (event.type === 'pointerup' || event.type === 'pointercancel') {
      pointers.delete(event.pointerId);
    }
    if (to) resend(event, new PointerEvent(event.type, event), to);
  };

  const onTouch = (event: TouchEvent) => {
    if (copies.has(event)) return;
    if (event.type === 'touchstart' && event.touches.length === 1) {
      const { clientX, clientY } = event.touches[0];
      touched = missed(event.target, clientX, clientY);
      // Listened for only during a touch that needs it: a standing listener
      // that can cancel would hold up every scroll.
      window.removeEventListener('touchmove', onTouch, true);
      if (touched) window.addEventListener('touchmove', onTouch, { capture: true, passive: false });
    }
    const to = touched;
    if (event.type !== 'touchstart' && event.type !== 'touchmove' && event.touches.length === 0) {
      touched = null;
      window.removeEventListener('touchmove', onTouch, true);
    }
    if (!to) return;
    const copy = new TouchEvent(event.type, {
      bubbles: event.bubbles,
      cancelable: event.cancelable,
      composed: event.composed,
      touches: Array.from(event.touches),
      targetTouches: Array.from(event.targetTouches),
      changedTouches: Array.from(event.changedTouches),
    });
    resend(event, copy, to);
  };

  for (const type of POINTER_EVENTS) window.addEventListener(type, onPointer, true);
  for (const type of TOUCH_EVENTS) {
    if (type !== 'touchmove') {
      window.addEventListener(type, onTouch, { capture: true, passive: false });
    }
  }
  return () => {
    for (const type of POINTER_EVENTS) window.removeEventListener(type, onPointer, true);
    for (const type of TOUCH_EVENTS) window.removeEventListener(type, onTouch, true);
  };
}

/** At startup; does nothing on the website or on Android. */
export function initTouchTargets(): void {
  if (getNativePlatform() === 'ios' && hasNativeFrame()) correctTouchTargets();
}
