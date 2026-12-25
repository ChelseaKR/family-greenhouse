/**
 * Shared repository-level commercial status; see /commercial-status.json.
 *
 * Plain named re-exports on purpose. The README's `publicMessage` is not
 * shipped to browsers, and the bundler sees each value as a constant, so a
 * build carries only the copy for the state it was built in. Testing them here
 * (`=== true`) would hide that, so scripts/check-commercial-status.mjs refuses
 * a value that is not a real boolean instead.
 */
import {
  commercialHoldActive,
  webSalesPaused,
} from '../../../commercial-status.json' with { type: 'json' };

export {
  commercialHoldActive as COMMERCIAL_HOLD_ACTIVE,
  effectiveDate as COMMERCIAL_HOLD_EFFECTIVE_DATE,
  /** Public registration is independent from the paid-plan commercial hold. */
  publicRegistrationAvailable as PUBLIC_REGISTRATION_AVAILABLE,
  /** The website sells nothing new; the iPhone app is unaffected. */
  webSalesPaused as WEB_SALES_PAUSED,
} from '../../../commercial-status.json' with { type: 'json' };

/**
 * What website copy asks: are paid plans unavailable here, for either reason?
 * Never read it on a screen the apps also show without an `isNativeApp` check.
 */
export const PAID_PLANS_PAUSED_ON_WEB = commercialHoldActive || webSalesPaused;
