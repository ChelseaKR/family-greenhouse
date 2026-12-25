import status from '../../../commercial-status.json' with { type: 'json' };

/**
 * Repository-wide commercial status. The JSON file is imported by both the
 * backend and frontend so changing the hold requires one explicit,
 * review-visible source change.
 */
export const COMMERCIAL_HOLD_ACTIVE = status.commercialHoldActive === true;
export const COMMERCIAL_HOLD_EFFECTIVE_DATE = status.effectiveDate;
export const COMMERCIAL_HOLD_MESSAGE = status.publicMessage;

/** Public self-registration is fail-closed and requires an exact boolean true. */
export function isPublicRegistrationAllowed(publicRegistrationAvailable: unknown): boolean {
  return publicRegistrationAvailable === true;
}

export function publicRegistrationIsAvailable(): boolean {
  return isPublicRegistrationAllowed(status.publicRegistrationAvailable);
}

/**
 * Payment activity requires both a repository-level status decision and an
 * exact runtime enablement value. Variants such as "true", "01", or padded
 * values stay disabled.
 */
export function isPaymentActivityAllowed(
  commercialHoldActive: boolean,
  paymentsEnabled: string | undefined
): boolean {
  return !commercialHoldActive && paymentsEnabled === '1';
}

export function paymentsAreAvailable(): boolean {
  return isPaymentActivityAllowed(COMMERCIAL_HOLD_ACTIVE, process.env.PAYMENTS_ENABLED);
}

/**
 * New sales through Stripe on the website: plans, gifts and identification
 * packs. Narrower than `paymentsAreAvailable` on purpose. Pausing it leaves
 * Apple In-App Purchase, the billing portal and existing subscriptions alone,
 * which `PAYMENTS_ENABLED=0` would not. Terraform sets `WEB_SALES_PAUSED` from
 * `webSalesPaused` in commercial-status.json, the value the website reads.
 */
export function webSalesArePaused(): boolean {
  return process.env.WEB_SALES_PAUSED === '1';
}

export function webSalesAreAvailable(): boolean {
  return paymentsAreAvailable() && !webSalesArePaused();
}

export class PaymentActivityDisabledError extends Error {
  readonly code = 'PAYMENTS_DISABLED';

  constructor() {
    super('Payment collection and billing-portal access are currently paused.');
    this.name = 'PaymentActivityDisabledError';
  }
}

export function assertPaymentActivityAllowed(): void {
  if (!paymentsAreAvailable()) {
    throw new PaymentActivityDisabledError();
  }
}

/** Guards every new Stripe Checkout. The billing portal uses the check above. */
export function assertWebSalesAllowed(): void {
  if (!webSalesAreAvailable()) {
    throw new PaymentActivityDisabledError();
  }
}

export function isPaymentActivityDisabledError(
  error: unknown
): error is PaymentActivityDisabledError {
  return (
    error instanceof PaymentActivityDisabledError ||
    (error instanceof Error && (error as Error & { code?: string }).code === 'PAYMENTS_DISABLED')
  );
}
