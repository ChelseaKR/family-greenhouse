/**
 * Sign-up handoff: lets the confirm-email page sign a new person in once
 * Cognito has accepted their code, instead of sending them to /login to type
 * the password they chose a minute ago.
 *
 * Why: between "Create account" and a first plant there were two screens a
 * cold visitor had to clear, the 6-digit code and then a second sign-in. The
 * second one asked for nothing new. (Owner decision 2026-12-19: sign in only
 * AFTER the code is accepted, same tab only, web and the apps.)
 *
 * What this module holds, and where:
 *   - The email and password from the sign-up form, in a module variable of
 *     THIS page's JavaScript and nowhere else. Never localStorage,
 *     sessionStorage, a cookie, the URL or router state. A reload, a new tab,
 *     another device or the code link opened from the email all start with
 *     nothing held, and those people get today's path: the sign-in page with
 *     their email filled in.
 *   - For at most HOLD_MS. A timer drops it then, so it does not sit in the
 *     memory of a tab left open, and the age is checked again when it is
 *     taken, because a sleeping phone or background tab runs timers late.
 *     Someone who takes longer signs in by hand, as before.
 *   - Taken once. `takeSignUpCredentials` clears the hold whether or not it
 *     matches, so a password is never read twice.
 *
 * The hold grants nothing by itself: the sign-in it enables is the ordinary
 * `POST /auth/login`, which Cognito refuses for an unconfirmed account. An
 * unverified account still never gets in.
 */

export interface HeldCredentials {
  email: string;
  password: string;
}

/** Thirty minutes: well past a slow inbox, short enough not to linger. */
export const HOLD_MS = 30 * 60 * 1000;

let held: (HeldCredentials & { heldAt: number }) | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;

function sameAddress(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/** Called once the sign-up API has accepted the account. */
export function holdSignUpCredentials(credentials: HeldCredentials, now = Date.now()): void {
  forgetSignUpCredentials();
  held = { email: credentials.email, password: credentials.password, heldAt: now };
  expiry = setTimeout(forgetSignUpCredentials, HOLD_MS);
}

/**
 * Hands back the held credentials if they are for `email` and still fresh,
 * and forgets them either way.
 */
export function takeSignUpCredentials(email: string, now = Date.now()): HeldCredentials | null {
  const current = held;
  forgetSignUpCredentials();
  if (!current) return null;
  if (now - current.heldAt > HOLD_MS || now < current.heldAt) return null;
  if (!sameAddress(current.email, email)) return null;
  return { email: current.email, password: current.password };
}

/** Drops anything held (e.g. the person starts over on the sign-up form). */
export function forgetSignUpCredentials(): void {
  clearTimeout(expiry);
  expiry = undefined;
  held = null;
}
