import { getNativePlatform } from '@/lib/platform';

/**
 * Whether the Add plant screen offers "Identify from photo" here.
 *
 * The website and the Android app always offer it, as before: the server
 * answers honestly when identification is not configured or the month's
 * allowance is spent.
 *
 * The iPhone app offers it only when the store build sets
 * `VITE_IOS_PLANT_IDENTIFICATION=true`. Off by default, like every other
 * per-build switch in `.env.mobile.production.example`. The reason is App
 * Review (Guideline 2.1, app completeness): production has no Plant.id key,
 * so every attempt ends at "Photo identification is unavailable right now",
 * and the no-card Garden trial a reviewer's household is on includes no
 * identifications anyway (ADR 0042). A button that can only refuse, behind a
 * permission dialog for a service that is never called, is a dead end on a
 * first review. Turn it on in the build once production has the key.
 */
export function photoIdentificationOffered(): boolean {
  if (getNativePlatform() !== 'ios') return true;
  return import.meta.env.VITE_IOS_PLANT_IDENTIFICATION === 'true';
}
