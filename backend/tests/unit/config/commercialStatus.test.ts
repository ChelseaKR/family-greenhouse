import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  COMMERCIAL_HOLD_ACTIVE,
  COMMERCIAL_HOLD_EFFECTIVE_DATE,
  isPublicRegistrationAllowed,
  isPaymentActivityAllowed,
  paymentsAreAvailable,
  publicRegistrationIsAvailable,
} from '../../../src/config/commercialStatus.js';

describe('repository commercial status', () => {
  it('lifts the repository hold without that alone enabling payments', () => {
    // The hold was lifted by the dated decision of 2026-09-01. The property
    // that matters most is the LAST assertion: lifting the repository gate is
    // necessary but not sufficient. This process has no PAYMENTS_ENABLED, so
    // payment activity is still refused — which is exactly the state every
    // environment is in until its own runtime gate is deliberately opened.
    expect(COMMERCIAL_HOLD_ACTIVE).toBe(false);
    expect(COMMERCIAL_HOLD_EFFECTIVE_DATE).toBe('2026-09-01');
    expect(process.env.PAYMENTS_ENABLED).toBeUndefined();
    expect(paymentsAreAvailable()).toBe(false);
    expect(publicRegistrationIsAvailable()).toBe(true);
  });

  it.each([undefined, '', '0', 'true', 'TRUE', 'yes', '01', ' 1', '1 ', '\n1'])(
    'rejects a missing or non-exact runtime enablement value: %s',
    (value) => {
      expect(isPaymentActivityAllowed(false, value)).toBe(false);
      expect(isPaymentActivityAllowed(true, value)).toBe(false);
    }
  );

  it('requires both an inactive hold and the exact string 1', () => {
    expect(isPaymentActivityAllowed(true, '1')).toBe(false);
    expect(isPaymentActivityAllowed(false, '1')).toBe(true);
  });

  it.each([undefined, null, false, '', 'true', 'false', '1', 0, 1, {}, []])(
    'keeps public registration closed for any value except boolean true: %s',
    (value) => {
      expect(isPublicRegistrationAllowed(value)).toBe(false);
    }
  );

  it('allows registration eligibility only for an explicit boolean true', () => {
    expect(isPublicRegistrationAllowed(true)).toBe(true);
  });
});

describe('production IaC commercial-hold invariants', () => {
  /** The commercial_gate_guard resource body, preconditions and all. */
  const guardBlock = (): string =>
    rootModule.slice(
      rootModule.indexOf('resource "terraform_data" "commercial_gate_guard"'),
      rootModule.indexOf('check "web_push_vapid_configuration_complete"')
    );

  /** The price ids an environment's tfvars attests to, in file order. */
  const attestedIds = (vars: string): string[] => {
    const block = vars.match(/^stripe_price_ids_attested\s*=\s*\[([\s\S]*?)^\]/m);
    if (!block) return [];
    return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  };

  const root = new URL('../../../../', import.meta.url);
  const apiModule = readFileSync(new URL('infrastructure/modules/api/main.tf', root), 'utf8');
  const authModule = readFileSync(new URL('infrastructure/modules/auth/main.tf', root), 'utf8');
  const monitoringModule = readFileSync(
    new URL('infrastructure/modules/monitoring/main.tf', root),
    'utf8'
  );
  const rootModule = readFileSync(new URL('infrastructure/main.tf', root), 'utf8');
  const frontendModule = readFileSync(
    new URL('infrastructure/modules/frontend/main.tf', root),
    'utf8'
  );
  const rootVariables = readFileSync(new URL('infrastructure/variables.tf', root), 'utf8');
  const apiVariables = readFileSync(
    new URL('infrastructure/modules/api/variables.tf', root),
    'utf8'
  );
  const productionVars = readFileSync(
    new URL('infrastructure/environments/production/terraform.tfvars', root),
    'utf8'
  );
  const stagingVars = readFileSync(
    new URL('infrastructure/environments/staging/terraform.tfvars', root),
    'utf8'
  );
  const productionWorkflow = readFileSync(
    new URL('.github/workflows/cd-production.yml', root),
    'utf8'
  );
  const stagingWorkflow = readFileSync(new URL('.github/workflows/cd-staging.yml', root), 'utf8');
  const frontendSnapshotCleanup = readFileSync(
    new URL('.github/scripts/purge-frontend-snapshot-versions.sh', root),
    'utf8'
  );

  // PAYMENTS_ENABLED is now wired, because a paid launch needs a runtime gate
  // an operator can actually open — and, just as importantly, slam shut
  // without a code change or a frontend deploy. The invariant that replaced
  // "this variable must not exist" is "this variable must default closed and
  // must not be open anywhere yet", which is what these three assertions pin.
  it('wires PAYMENTS_ENABLED into the Lambda environment from a variable', () => {
    expect(apiModule).toMatch(/PAYMENTS_ENABLED\s*=\s*var\.payments_enabled/);
    // Never a literal: an inlined "1" would enable payments for every
    // environment at once and leave no per-environment kill switch.
    expect(apiModule).not.toMatch(/PAYMENTS_ENABLED\s*=\s*"1"/);
  });

  it('defaults payments_enabled closed at both the module and root layer', () => {
    expect(apiVariables).toMatch(/variable "payments_enabled"[\s\S]*?default\s*=\s*"0"[\s\S]*?\n}/);
    expect(rootVariables).toMatch(
      /variable "payments_enabled"[\s\S]*?default\s*=\s*"0"[\s\S]*?\n}/
    );
  });

  it('constrains payments_enabled to the exact strings the backend compares against', () => {
    // The backend tests above prove '01', ' 1', 'true' and friends fail
    // closed. This proves Terraform rejects them outright, so a typo in
    // tfvars is a failed plan rather than a silently disabled launch that
    // looks enabled.
    expect(rootVariables).toMatch(
      /condition\s*=\s*contains\(\["0", "1"\], var\.payments_enabled\)/
    );
  });

  it('constrains payment activity to the two values the backend accepts', () => {
    // Production is now open, so this can no longer assert "closed". What it
    // still pins is that neither environment can drift to a value the backend
    // silently treats as disabled — '01', 'true', ' 1' all fail closed at
    // runtime, and Terraform's own validation rejects them at plan time.
    for (const vars of [productionVars, stagingVars]) {
      expect(vars).toMatch(/^payments_enabled\s*=\s*"[01]"\s*$/m);
    }
  });

  it('never opens a runtime gate that the repository status still holds shut', () => {
    // The pairing that must never exist: an environment enabling payments
    // while commercial-status.json still reports the hold active. Terraform
    // blocks that combination too (see the guard below); this fails the suite
    // before it ever reaches a plan.
    const status = JSON.parse(readFileSync(new URL('commercial-status.json', root), 'utf8')) as {
      commercialHoldActive: boolean;
    };
    const anyGateOpen = [productionVars, stagingVars].some((v) =>
      /^payments_enabled\s*=\s*"1"\s*$/m.test(v)
    );
    if (anyGateOpen) expect(status.commercialHoldActive).toBe(false);
  });

  it('never pairs an open staging gate with live-mode price confirmation', () => {
    // Staging runs on sk_test_ keys and test-mode price ids. If this ever
    // flipped true while staging was open, a live key could reach the
    // environment we deliberately point real people at for testing.
    expect(stagingVars).toMatch(/^stripe_price_ids_are_live\s*=\s*false\s*$/m);
  });

  it('populates the staging price ids that an open gate requires', () => {
    // The Terraform precondition refuses payments_enabled="1" with blank
    // monthly ids; this keeps the tfvars side of that contract honest.
    for (const key of ['stripe_price_id_garden', 'stripe_price_id_greenhouse']) {
      expect(stagingVars).toMatch(new RegExp(`^${key}\\s*=\\s*"price_[A-Za-z0-9]+"\\s*$`, 'm'));
    }
  });

  it('blocks, rather than warns about, a misconfigured payment launch', () => {
    // These MUST be preconditions, not `check` blocks. A check block only
    // emits a warning and lets `terraform apply` proceed — and CI runs
    // `plan -out` then `apply tfplan`, so nobody would ever read it. A failed
    // precondition fails the plan, so the apply never happens.
    const guard = rootModule.slice(
      rootModule.indexOf('resource "terraform_data" "commercial_gate_guard"'),
      rootModule.indexOf('check "web_push_vapid_configuration_complete"')
    );
    expect(guard).not.toBe('');
    expect(guard.match(/precondition\s*{/g) ?? []).toHaveLength(5);

    // Opening the runtime gate while the committed status file still holds.
    expect(guard).toMatch(/commercialHoldActive == false/);
    // Opening it with blank Stripe configuration (buy buttons that 502).
    expect(guard).toMatch(/var\.stripe_price_id_greenhouse != ""/);
    // Garden's two CURRENT prices (ADR 0042) are set together or not at all,
    // and that pairing is enforced even while payments are off.
    expect(guard).toMatch(
      /\(var\.stripe_price_id_garden_299 == ""\) == \(var\.stripe_price_id_garden_annual_2499 == ""\)/
    );
    expect(guard).toMatch(/var\.stripe_webhook_secret != ""/);
    // Opening it with a live key against unverified price ids.
    expect(guard).toMatch(/var\.stripe_price_ids_are_live/);
    // Opening it with a live key against a price id the attestation never named.
    expect(guard).toMatch(/length\(local\.stripe_price_ids_unattested\) == 0/);

    // Every precondition must be inert while payments are off, so the guard
    // never blocks an ordinary deploy of the held configuration.
    // The one exception is the Garden price pair: it guards a tfvars mistake,
    // not a launch, so it holds in every state.
    for (const condition of guard.match(/condition\s*=[\s\S]*?\n\s*error_message/g) ?? []) {
      if (condition.includes('stripe_price_id_garden_299 ==')) continue;
      expect(condition).toContain('var.payments_enabled != "1"');
    }
  });

  it('scopes the live-mode attestation to named ids, not a bare boolean', () => {
    // `stripe_price_ids_are_live` records THAT the owner checked, never WHAT
    // she checked: once true it stays true while price ids are added, swapped
    // or re-pasted underneath it. That is not hypothetical — the ADR 0019
    // top-up id reached production under an attestation naming five ids.
    //
    // `stripe_price_ids_attested` names them, and the fourth precondition
    // refuses a live-mode apply that ships an id absent from the list.
    expect(rootVariables).toMatch(/variable "stripe_price_ids_attested"/);

    // It must default to EMPTY. A default that listed anything, or a condition
    // that skipped the check when the list is empty, would be a gate that
    // cannot fail: an environment with no attestation at all would sail past.
    const decl = rootVariables.slice(
      rootVariables.indexOf('variable "stripe_price_ids_attested"'),
      rootVariables.indexOf('variable "stripe_price_ids_attested"') + 2000
    );
    expect(decl).toMatch(/type\s*=\s*list\(string\)/);
    expect(decl).toMatch(/default\s*=\s*\[\]/);
    expect(guardBlock()).not.toMatch(/length\(var\.stripe_price_ids_attested\)\s*(==|>)\s*0/);

    // The failure has to name the offending ids, or the operator learns only
    // that something is wrong and not which price to go and verify.
    expect(guardBlock()).toMatch(/join\(", ", sort\(local\.stripe_price_ids_unattested\)\)/);
  });

  it('compares the attestation against EVERY declared Stripe price id', () => {
    // The comparison set is hand-written (Terraform cannot enumerate its own
    // variables), so a seventh stripe_price_id_* added later would silently
    // bypass the gate. This is the assertion that makes that impossible: every
    // declared price-id variable must appear in local.stripe_price_ids_in_use.
    const declared = [...rootVariables.matchAll(/variable "(stripe_price_id_[a-z0-9_]+)"/g)].map(
      (m) => m[1]
    );
    expect(declared.length).toBeGreaterThanOrEqual(6);

    const inUse = rootModule.slice(
      rootModule.indexOf('stripe_price_ids_in_use = toset(compact(['),
      rootModule.indexOf('stripe_price_ids_unattested')
    );
    expect(inUse).not.toBe('');
    for (const name of declared) {
      expect(inUse).toContain(`var.${name},`);
    }

    // And nothing else: an entry here that is not a declared variable would
    // not compile, but an entry that is a declared NON-price variable would
    // widen the set with something the attestation was never about.
    const referenced = [...inUse.matchAll(/var\.([a-z0-9_]+),/g)].map((m) => m[1]);
    expect([...referenced].sort()).toEqual([...declared].sort());
  });

  it('keeps the production attestation list a well-formed set of price ids', () => {
    // Shape only. WHICH ids belong here is the owner's attestation to make,
    // and the Terraform precondition — not this suite — is what refuses an
    // apply whose catalog has outrun it. Pinning the membership here as well
    // would jam every merge on an owner action, which is how a gate stops
    // being a gate and starts being a blocker people route around.
    const listed = attestedIds(productionVars);
    expect(listed.length).toBeGreaterThan(0);
    for (const id of listed) expect(id).toMatch(/^price_[A-Za-z0-9]+$/);
    expect(new Set(listed).size).toBe(listed.length);
  });

  it('makes staging buckets disposable while leaving production undestroyable', () => {
    // Staging is stood up per verification run and torn down after, so a
    // non-empty bucket must not block `terraform destroy`. Production must
    // never gain that property: there, an accidental destroy should hit the
    // wall a non-empty bucket puts up.
    const forceDestroys = frontendModule.match(/force_destroy\s*=\s*[^\n]+/g) ?? [];
    expect(forceDestroys).toHaveLength(2);
    for (const line of forceDestroys) {
      expect(line).toMatch(/var\.environment\s*!=\s*"production"/);
      expect(line).not.toMatch(/=\s*true\s*$/);
    }
  });

  it('populates every production SUBSCRIPTION Stripe price id, or none at all', () => {
    // Half-configured is the dangerous state: a blank MONTHLY id makes a tier
    // unbuyable while the rest of the catalog still advertises it. All five
    // subscription ids are now live-mode ids, so all five must be present.
    //
    // `stripe_price_id_identify_top_up` (ADR 0019) is deliberately excluded.
    // It is not a tier: a blank value advertises nothing, because the offer
    // itself is derived from the same env var — GET /billing/plans publishes
    // `identifyTopUp.available: false` and POST /billing/top-up/checkout
    // answers 400 TOP_UP_NOT_CONFIGURED. Blank is a complete, safe state for
    // it, which is exactly what the five above cannot be. Its own invariant
    // is below.
    //
    // The two `stripe_price_id_gift_*_month` ids (ADR 0028) are excluded for
    // the same reason: a blank one advertises nothing, because
    // `giftSubscriptions.plans[].available` is derived from that env var and
    // POST /billing/gift/checkout answers 400 GIFT_NOT_CONFIGURED. Their
    // shape is checked in the next test.
    const priceLines = productionVars
      .split('\n')
      .filter(
        (line) =>
          /^stripe_price_id_[a-z0-9_]+\s*=/.test(line.trim()) &&
          !/^stripe_price_id_identify_top_up\s*=/.test(line.trim()) &&
          !/^stripe_price_id_gift_[a-z]+_month\s*=/.test(line.trim())
      );

    // Seven declared: the five that were live before ADR 0042, plus Garden's
    // two current prices, which stay blank until the owner creates them in
    // Stripe and are paired (both blank or both set, enforced by Terraform).
    expect(priceLines).toHaveLength(7);
    const pair = /^stripe_price_id_garden(_annual)?_(299|2499)\s*=/;
    const pairLines = priceLines.filter((l) => pair.test(l.trim()));
    expect(pairLines).toHaveLength(2);
    for (const line of priceLines.filter((l) => !pair.test(l.trim()))) {
      expect(line).toMatch(/^stripe_price_id_[a-z0-9_]+\s*=\s*"price_[A-Za-z0-9]+"\s*$/);
    }
    const blank = pairLines.map((l) => /=\s*""\s*$/.test(l.trim()));
    expect(blank[0], 'Garden $2.99 and $24.99 ids must be set together').toBe(blank[1]);
  });

  it('sets each production gift-month price id to a price id or leaves it blank', () => {
    const giftLines = productionVars
      .split('\n')
      .filter((line) => /^stripe_price_id_gift_[a-z]+_month\s*=/.test(line.trim()));
    for (const line of giftLines) {
      expect(line.trim()).toMatch(
        /^stripe_price_id_gift_(garden|greenhouse)_month\s*=\s*"(price_[A-Za-z0-9]+)?"$/
      );
    }
    // One line per giftable tier at most, never the same id twice.
    const ids = giftLines.map((l) => /"([^"]*)"/.exec(l)?.[1]).filter(Boolean);
    expect(new Set(ids).size).toBe(ids.length);
    expect(giftLines.length).toBeLessThanOrEqual(2);
  });
  it('leaves the identification top-up price blank or a real price id — never a placeholder', () => {
    // The pack (ADR 0019) is unsold until the owner creates the Stripe price
    // and pastes it here. Both states are legitimate; a half-typed or
    // placeholder value is not, and would 502 every purchase attempt.
    for (const vars of [productionVars, stagingVars]) {
      expect(vars).toMatch(
        /^stripe_price_id_identify_top_up\s*=\s*("" |""|"price_[A-Za-z0-9]+")\s*$/m
      );
    }
  });

  it('pairs a populated production catalog with the live-mode attestation', () => {
    // Terraform cannot tell a live price id from a test one — they are
    // visually identical — so this flag is a human attestation, and the
    // check block in main.tf refuses an sk_live_ key without it. Pinning it
    // here means silently reverting the attestation while keeping live ids
    // fails the suite rather than passing unnoticed.
    expect(productionVars).toMatch(/^stripe_price_ids_are_live\s*=\s*true\s*$/m);
    expect(productionVars).toMatch(/created in Stripe LIVE mode/);
  });

  it('enables Cognito public self-signup explicitly while keeping the IaC default closed', () => {
    expect(authModule).toMatch(
      /allow_admin_create_user_only\s*=\s*!var\.public_registration_enabled/
    );
    expect(rootVariables).toMatch(
      /variable "public_registration_enabled"\s*{[\s\S]*?default\s*=\s*false\s*}/
    );
    expect(productionVars).toMatch(/^public_registration_enabled\s*=\s*true\s*$/m);
  });

  it('keeps Cognito default email configuration valid when SES addresses are blank', () => {
    expect(authModule).toMatch(
      /reply_to_email_address\s*=\s*var\.email_reply_to != "" \? var\.email_reply_to : \(var\.email_from_address != "" \? var\.email_from_address : null\)/
    );
    expect(authModule).not.toMatch(/reply_to_email_address\s*=\s*coalesce\(/);
  });

  it('creates the account-global Cost Explorer anomaly monitor only in production', () => {
    expect(rootModule).toMatch(
      /enable_cost_anomaly_monitor\s*=\s*var\.environment == "production"/
    );
    expect(monitoringModule).toMatch(
      /resource "aws_ce_anomaly_monitor" "services"\s*{[\s\S]*?count\s*=\s*var\.enable_cost_anomaly_monitor \? 1 : 0/
    );
    expect(monitoringModule).toMatch(/to\s*=\s*aws_ce_anomaly_monitor\.services\[0\]/);
    expect(monitoringModule).toMatch(
      /monitor_arn_list\s*=\s*\[aws_ce_anomaly_monitor\.services\[0\]\.arn\]/
    );
  });

  it('serializes first-time Lambda function URL policy updates', () => {
    expect(apiModule).toMatch(
      /resource "aws_lambda_permission" "chat_stream_url"\s*{[\s\S]*?depends_on\s*=\s*\[aws_lambda_function_url\.chat_stream\]/
    );
  });

  it('deploys the registration API before exposing the public frontend form', () => {
    const deployFrontend = productionWorkflow.slice(
      productionWorkflow.indexOf('  deploy-frontend:'),
      productionWorkflow.indexOf('  deploy-backend:')
    );
    const deployBackend = productionWorkflow.slice(
      productionWorkflow.indexOf('  deploy-backend:'),
      productionWorkflow.indexOf('  smoke-tests:')
    );
    expect(deployFrontend).toMatch(/needs:\s*\[[^\]]*deploy-backend[^\]]*\]/);
    expect(deployBackend).not.toMatch(/needs:\s*\[[^\]]*deploy-frontend[^\]]*\]/);
  });

  it('snapshots and restores a failed release as one coordinated rollback', () => {
    const terraform = productionWorkflow.slice(
      productionWorkflow.indexOf('  terraform:'),
      productionWorkflow.indexOf('  deploy-frontend:')
    );
    const deployFrontend = productionWorkflow.slice(
      productionWorkflow.indexOf('  deploy-frontend:'),
      productionWorkflow.indexOf('  deploy-backend:')
    );
    const deployBackend = productionWorkflow.slice(
      productionWorkflow.indexOf('  deploy-backend:'),
      productionWorkflow.indexOf('  smoke-tests:')
    );
    const smoke = productionWorkflow.slice(
      productionWorkflow.indexOf('  smoke-tests:'),
      productionWorkflow.indexOf('  rollback:')
    );
    const rollback = productionWorkflow.slice(
      productionWorkflow.indexOf('  rollback:'),
      productionWorkflow.indexOf('  notify:')
    );

    expect(terraform.indexOf('Snapshot Cognito registration policy')).toBeLessThan(
      terraform.indexOf('Terraform Plan')
    );
    expect(terraform).toMatch(/user_pool_id=\$\{USER_POOL_ID}/);
    expect(terraform).toMatch(/public_registration_enabled=\$\{REGISTRATION_ENABLED}/);
    expect(terraform).toMatch(/admin_create_user_only=\$\{ADMIN_ONLY}/);
    expect(terraform).toMatch(/admin_create_user_only=.*[\s\S]*ready=true/);

    expect(productionWorkflow).toMatch(
      /FRONTEND_SNAPSHOT_PREFIX: frontend-snapshots\/\$\{\{ github\.run_id }}/
    );
    expect(productionWorkflow).not.toMatch(/FRONTEND_SNAPSHOT_PREFIX:.*run_attempt/);
    expect(deployFrontend).toMatch(/Snapshot current frontend for rollback/);
    expect(deployFrontend).toMatch(/snapshot-complete/);
    expect(deployFrontend).toMatch(/SNAPSHOT_MARKER="\$\{RUNNER_TEMP\}\/snapshot-complete"/);
    expect(deployFrontend).toMatch(/--body "\$SNAPSHOT_MARKER"/);
    expect(deployFrontend).not.toMatch(/--body \/dev\/null/);
    expect(deployFrontend).toMatch(/cloudfront wait invalidation-completed/);
    expect(deployBackend.indexOf('Capture previous Lambda versions and packages')).toBeLessThan(
      deployBackend.indexOf('Mark Lambda rollback snapshot ready')
    );
    expect(deployBackend).toMatch(/aws lambda get-function[\s\S]*?--qualifier "\$ver"/);
    expect(deployBackend).toMatch(/Code\.Location/);
    expect(deployBackend).toMatch(/snapshot_size=.*aws s3api head-object/);
    expect(deployBackend).toMatch(/rollback package was not stored correctly/);
    expect(deployBackend).toMatch(/lambda wait function-updated-v2/);
    expect(deployBackend).toMatch(/API_URL:\s*\$\{\{ needs\.terraform\.outputs\.api_url }}/);
    expect(deployBackend).toMatch(/url="\$\{API_URL\}\/health"/);
    expect(deployBackend).toMatch(/components\?\.database\?\.status\s*!==\s*'ok'/);
    expect(deployBackend).not.toMatch(/vars\.PRODUCTION_API_URL/);
    expect(smoke).toMatch(/needs:\s*\[[^\]]*terraform[^\]]*\]/);
    expect(smoke).toMatch(/E2E_BASE_URL:\s*\$\{\{ needs\.terraform\.outputs\.site_url }}/);
    expect(smoke).toMatch(/E2E_API_URL:\s*\$\{\{ needs\.terraform\.outputs\.api_url }}/);
    expect(smoke).toMatch(/E2E_TABLE_NAME:/);
    expect(smoke).toMatch(
      /E2E_PUBLIC_SIGNUP_EMAIL_TEMPLATE:\s*\$\{\{ secrets\.E2E_PUBLIC_SIGNUP_EMAIL_TEMPLATE }}/
    );
    expect(rollback).toMatch(
      /needs:\s*\[[^\]]*terraform[^\]]*deploy-frontend[^\]]*smoke-tests[^\]]*\]/
    );
    expect(rollback).toMatch(/needs\.smoke-tests\.result != 'success'/);
    expect(rollback).toMatch(/needs\.terraform\.outputs\.registration_snapshot_ready == 'true'/);
    expect(rollback).toMatch(/-var="public_registration_enabled=\$\{REGISTRATION_ENABLED_BEFORE}/);
    expect(rollback).not.toMatch(/public_registration_enabled=false/);
    expect(rollback).toMatch(/AllowAdminCreateUserOnly/);
    expect(rollback).toMatch(/USER_POOL_ID_BEFORE/);
    expect(rollback).toMatch(/--exclude "snapshot-complete"/);
    expect(rollback).toMatch(/lambda wait function-updated-v2/);
    expect(rollback).toMatch(/steps\.download_versions\.outcome == 'success'/);
    expect(rollback).toMatch(/Verify rollback outcome/);
    expect(rollback).toMatch(/REGISTRATION_OUTCOME/);
    expect(rollback).toMatch(/BACKEND_OUTCOME/);

    for (const id of [
      'checkout',
      'aws_credentials',
      'terraform_setup',
      'restore_registration',
      'restore_frontend',
      'download_versions',
      'restore_backend',
    ]) {
      expect(rollback).toMatch(new RegExp(`id: ${id}[\\s\\S]{0,700}continue-on-error: true`));
    }

    const restoreRegistration = rollback.indexOf('Restore Cognito registration policy');
    const restoreFrontend = rollback.indexOf('Restore previous frontend');
    const restoreBackend = rollback.indexOf('Restore previous Lambda versions');
    expect(restoreRegistration).toBeGreaterThan(-1);
    expect(restoreFrontend).toBeGreaterThan(restoreRegistration);
    expect(restoreBackend).toBeGreaterThan(restoreFrontend);
  });

  it('purges every version of a run-scoped frontend snapshot only after recovery is safe', () => {
    const successCleanup = productionWorkflow.slice(
      productionWorkflow.indexOf('  cleanup-success-snapshot:'),
      productionWorkflow.indexOf('  rollback:')
    );
    const rollback = productionWorkflow.slice(
      productionWorkflow.indexOf('  rollback:'),
      productionWorkflow.indexOf('  notify:')
    );
    const notify = productionWorkflow.slice(productionWorkflow.indexOf('  notify:'));

    expect(successCleanup).toMatch(/needs:\s*smoke-tests/);
    expect(successCleanup).toMatch(/needs\.smoke-tests\.result == 'success'/);
    expect(successCleanup).toMatch(/purge-frontend-snapshot-versions\.sh/);
    expect(successCleanup).toMatch(/persist-credentials:\s*false/);

    const verifyRollback = rollback.indexOf('Verify rollback outcome');
    const purgeRollback = rollback.indexOf(
      'Purge completed rollback frontend snapshot versions and delete markers'
    );
    const reportRollback = rollback.indexOf('Report successful rollback');
    expect(verifyRollback).toBeGreaterThan(-1);
    expect(purgeRollback).toBeGreaterThan(verifyRollback);
    expect(reportRollback).toBeGreaterThan(purgeRollback);
    expect(rollback).toMatch(/steps\.verify_rollback\.outcome == 'success'/);
    expect(rollback).toMatch(/purge-frontend-snapshot-versions\.sh/);

    expect(notify).toMatch(/cleanup-success-snapshot/);
    expect(notify).toMatch(/CLEANUP_RESULT/);

    expect(frontendSnapshotCleanup).toContain('^frontend-snapshots/[0-9]+$');
    expect(frontendSnapshotCleanup).toMatch(/while true/);
    expect(frontendSnapshotCleanup).toMatch(/list-object-versions/);
    expect(frontendSnapshotCleanup).toMatch(/--prefix "\$exact_prefix"/);
    expect(frontendSnapshotCleanup).toMatch(/\.Versions \/\/ \[\]/);
    expect(frontendSnapshotCleanup).toMatch(/\.DeleteMarkers \/\/ \[\]/);
    expect(frontendSnapshotCleanup).toMatch(/delete-objects/);
    expect(frontendSnapshotCleanup).toMatch(/\.Errors \/\/ \[\]/);
  });

  it('runs the deployed staging smoke against Terraform outputs', () => {
    const buildFrontend = stagingWorkflow.slice(
      stagingWorkflow.indexOf('  build-frontend:'),
      stagingWorkflow.indexOf('  deploy-frontend:')
    );
    const deployFrontend = stagingWorkflow.slice(
      stagingWorkflow.indexOf('  deploy-frontend:'),
      stagingWorkflow.indexOf('  deploy-backend:')
    );
    const deployBackend = stagingWorkflow.slice(
      stagingWorkflow.indexOf('  deploy-backend:'),
      stagingWorkflow.indexOf('  e2e-tests:')
    );
    const smoke = stagingWorkflow.slice(
      stagingWorkflow.indexOf('  e2e-tests:'),
      stagingWorkflow.indexOf('  notify:')
    );

    expect(buildFrontend).toMatch(/needs:\s*terraform/);
    expect(buildFrontend).toMatch(/VITE_API_URL:\s*\$\{\{ needs\.terraform\.outputs\.api_url }}/);
    expect(buildFrontend).not.toMatch(/STAGING_API_URL/);
    expect(deployFrontend).toMatch(/needs:\s*\[[^\]]*build-frontend[^\]]*deploy-backend[^\]]*\]/);
    expect(deployFrontend).toMatch(/cloudfront wait invalidation-completed/);
    expect(deployBackend).toMatch(/needs:\s*\[[^\]]*terraform[^\]]*build-frontend[^\]]*\]/);
    expect(deployBackend).toMatch(/lambda wait function-updated-v2/);
    expect(deployBackend).toMatch(/API_URL:\s*\$\{\{ needs\.terraform\.outputs\.api_url }}/);
    expect(deployBackend).toMatch(/url="\$\{API_URL\}\/health"/);
    expect(deployBackend).toMatch(/components\?\.database\?\.status\s*!==\s*'ok'/);
    expect(deployBackend).not.toMatch(/STAGING_API_URL/);
    expect(smoke).toMatch(/needs:\s*\[[^\]]*terraform[^\]]*\]/);
    expect(smoke).toMatch(/E2E_BASE_URL:\s*\$\{\{ needs\.terraform\.outputs\.site_url }}/);
    expect(smoke).toMatch(/E2E_API_URL:\s*\$\{\{ needs\.terraform\.outputs\.api_url }}/);
    expect(smoke).toMatch(
      /E2E_USER_POOL_ID:\s*\$\{\{ needs\.terraform\.outputs\.cognito_user_pool_id }}/
    );
    expect(smoke).toMatch(
      /E2E_TABLE_NAME:\s*\$\{\{ needs\.terraform\.outputs\.dynamodb_table_name }}/
    );
    expect(smoke).toMatch(
      /E2E_PUBLIC_SIGNUP_EMAIL_TEMPLATE:\s*\$\{\{ secrets\.E2E_PUBLIC_SIGNUP_EMAIL_TEMPLATE }}/
    );
    expect(smoke).toMatch(/playwright\.smoke\.config\.ts/);
    expect(smoke).not.toMatch(/PLAYWRIGHT_BASE_URL/);
    expect(stagingWorkflow).not.toMatch(/STAGING_API_URL/);
    expect(stagingWorkflow).not.toMatch(/\$\{\{ vars\.STAGING_(?:URL|COGNITO)/);
  });

  it('collapses paginated Lambda version queries to a single maximum', () => {
    // The AWS CLI paginates list-versions-by-function at 50 and applies
    // --query to EACH page, concatenating the results. Past 50 versions the
    // rollback snapshot therefore read one maximum per page ("49\n50") and
    // get-function rejected it as an invalid qualifier — which is exactly how
    // the v0.23.4 deploy failed, the first time a function crossed the page
    // boundary. Several functions now sit near it, so this stays pinned.
    const snapshot = productionWorkflow.slice(
      productionWorkflow.indexOf('Capture previous Lambda versions and packages for rollback'),
      productionWorkflow.indexOf('Mark Lambda rollback snapshot ready')
    );
    expect(snapshot).not.toBe('');
    expect(snapshot).toMatch(/list-versions-by-function/);
    expect(snapshot).toMatch(/--output text \| sort -n \| tail -1/);
  });

  it('restricts manual production dispatches to main', () => {
    expect(productionWorkflow).toMatch(/Require main for manual production dispatch/);
    expect(productionWorkflow).toMatch(/refs\/heads\/main/);
  });
});
