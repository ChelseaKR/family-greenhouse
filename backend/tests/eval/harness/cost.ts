/**
 * Money, and the only place it is handled.
 *
 * The live eval spends real Bedrock dollars under a hard cap the owner set
 * ($25 in total, everything included). Three things in this file exist so that
 * cap is a property of the code and not a promise in a README:
 *
 *   1. `priceFor` / `costUsd`: prices come from `evals/generation/pricing.json`
 *      (the AWS Price List API, dated). A model id with no entry THROWS, so a
 *      run can never proceed on a guessed price.
 *   2. `estimateRunCost` + `assertEstimateWithinBudget`: the estimate is built
 *      from case count x MEASURED token counts x that price, printed before
 *      anything is spent, and refuses to start above `REFUSE_ESTIMATE_ABOVE_USD`.
 *   3. `SpendGuard`: a running total that RESERVES the worst case of a call
 *      before it is made and settles the real cost after. When a call would
 *      take the total past the cap it throws `SpendCapError` and every later
 *      reservation throws too. There is no code path that retries around it.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '../../../..');

/**
 * The ceiling no cap can be configured above: the owner's $25 total for the
 * first engagement (#687). A later engagement passes its own, lower cap and
 * refusal threshold (see `LiveRunOptions.capUsd` / `refuseEstimateAboveUsd`).
 */
export const HARD_CAP_USD = 25;
/** The run refuses to start when its own estimate exceeds this, unless a lower threshold is passed. */
export const REFUSE_ESTIMATE_ABOVE_USD = 20;

/**
 * Upper bound on tokens per character used ONLY for the pre-call reservation.
 * Real English text is about 4 chars/token and JSON about 3; 2.5 chars/token
 * over-reserves on purpose. Reservation is a ceiling for the cap check, the
 * settled cost always comes from the token counts Bedrock returns.
 */
export const RESERVE_CHARS_PER_TOKEN = 2.5;

export interface ModelPrice {
  inputPerMTok: number;
  outputPerMTok: number;
  cacheReadPerMTok: number;
  cacheWritePerMTok: number;
}

interface PricingFile {
  retrievedOn: string;
  source: string;
  models: Record<string, ModelPrice & Record<string, unknown>>;
  embeddings: Record<string, { per1KTok: number }>;
}

let pricingCache: PricingFile | undefined;
export function loadPricing(
  path = resolve(REPO_ROOT, 'evals/generation/pricing.json')
): PricingFile {
  if (path === resolve(REPO_ROOT, 'evals/generation/pricing.json') && pricingCache)
    return pricingCache;
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as PricingFile;
  if (path === resolve(REPO_ROOT, 'evals/generation/pricing.json')) pricingCache = parsed;
  return parsed;
}

export class UnknownPriceError extends Error {
  constructor(modelId: string) {
    super(
      `No price on record for "${modelId}" in evals/generation/pricing.json. Refusing to run on a guessed price: look the price up, cite the source and date in that file, then retry.`
    );
    this.name = 'UnknownPriceError';
  }
}

export function priceFor(modelId: string, pricing: PricingFile = loadPricing()): ModelPrice {
  const price = pricing.models[modelId];
  if (!price || !Number.isFinite(price.inputPerMTok) || !Number.isFinite(price.outputPerMTok)) {
    throw new UnknownPriceError(modelId);
  }
  return price;
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/** Dollars for one response's usage. `inputTokens` is UNCACHED input only. */
export function costUsd(modelId: string, usage: Usage, pricing?: PricingFile): number {
  const p = priceFor(modelId, pricing);
  return (
    (usage.inputTokens / 1_000_000) * p.inputPerMTok +
    (usage.outputTokens / 1_000_000) * p.outputPerMTok +
    ((usage.cacheReadTokens ?? 0) / 1_000_000) * p.cacheReadPerMTok +
    ((usage.cacheWriteTokens ?? 0) / 1_000_000) * p.cacheWritePerMTok
  );
}

export function embedCostUsd(
  modelId: string,
  tokens: number,
  pricing: PricingFile = loadPricing()
): number {
  const e = pricing.embeddings[modelId];
  if (!e) throw new UnknownPriceError(modelId);
  return (tokens / 1000) * e.per1KTok;
}

/** The most one call could cost: every input char at the reserve ratio, plus the full max_tokens output. */
export function worstCaseCallUsd(
  modelId: string,
  requestChars: number,
  maxOutputTokens: number
): number {
  const inputTokens = Math.ceil(requestChars / RESERVE_CHARS_PER_TOKEN);
  return costUsd(modelId, { inputTokens, outputTokens: maxOutputTokens });
}

export class SpendCapError extends Error {
  constructor(
    message: string,
    readonly spentUsd: number,
    readonly capUsd: number
  ) {
    super(message);
    this.name = 'SpendCapError';
  }
}

export interface LedgerEntry {
  at: string;
  purpose: string;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
  /** True when this line is a counted retry of a throttled call. */
  retry?: boolean;
  note?: string;
}

export interface Reservation {
  id: number;
  worstCaseUsd: number;
}

/**
 * The running total. `priorSpentUsd` is what earlier invocations already
 * spent (read from the committed ledger), so the cap is on the whole
 * engagement, probes included.
 */
export class SpendGuard {
  private spent: number;
  private reserved = 0;
  private nextId = 1;
  private open = new Map<number, number>();
  private tripped = false;
  readonly entries: LedgerEntry[] = [];

  constructor(
    readonly capUsd: number = HARD_CAP_USD,
    priorSpentUsd = 0,
    private readonly onEntry?: (entry: LedgerEntry) => void
  ) {
    if (!(capUsd > 0) || capUsd > HARD_CAP_USD) {
      throw new RangeError(`cap must be in (0, ${HARD_CAP_USD}] USD, got ${capUsd}`);
    }
    this.spent = priorSpentUsd;
  }

  get spentUsd(): number {
    return this.spent;
  }
  get aborted(): boolean {
    return this.tripped;
  }

  /** Reserve the worst case of a call; throws BEFORE the call when it could pass the cap. */
  reserve(worstCaseUsd: number): Reservation {
    if (this.tripped) {
      throw new SpendCapError(
        'spend cap already tripped; no further calls',
        this.spent,
        this.capUsd
      );
    }
    if (this.spent + this.reserved + worstCaseUsd > this.capUsd) {
      this.tripped = true;
      throw new SpendCapError(
        `a call worth up to $${worstCaseUsd.toFixed(4)} would take the total ($${(this.spent + this.reserved).toFixed(4)} spent or reserved) past the $${this.capUsd} cap`,
        this.spent,
        this.capUsd
      );
    }
    const id = this.nextId++;
    this.open.set(id, worstCaseUsd);
    this.reserved += worstCaseUsd;
    return { id, worstCaseUsd };
  }

  /** Book the real cost. If the real total is past the cap, trips and throws. */
  settle(reservation: Reservation, entry: Omit<LedgerEntry, 'at'>): void {
    const held = this.open.get(reservation.id);
    if (held !== undefined) {
      this.open.delete(reservation.id);
      this.reserved -= held;
    }
    this.spent += entry.costUsd;
    const full: LedgerEntry = { at: new Date().toISOString(), ...entry };
    this.entries.push(full);
    this.onEntry?.(full);
    if (this.spent > this.capUsd) {
      this.tripped = true;
      throw new SpendCapError(
        `actual spend $${this.spent.toFixed(4)} passed the $${this.capUsd} cap`,
        this.spent,
        this.capUsd
      );
    }
  }

  /** Release a reservation for a call that never reached the model (failed before sending). */
  release(reservation: Reservation): void {
    const held = this.open.get(reservation.id);
    if (held !== undefined) {
      this.open.delete(reservation.id);
      this.reserved -= held;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Estimate                                                            */
/* ------------------------------------------------------------------ */

export interface EstimateCase {
  id: string;
  /** MEASURED tokens of this case's first-call payload (system + tools + user message). */
  firstCallTokens: number;
  /** Which tool-result size applies to its follow-up rounds. */
  toolKind: 'search' | 'household' | 'pet' | 'none';
  judged: boolean;
}

export interface EstimateInput {
  modelId: string;
  embedModelId: string;
  cases: EstimateCase[];
  /** Measured tokens of one tool-result round-trip, by kind. */
  toolResultTokens: Record<'search' | 'household' | 'pet' | 'none', number>;
  /** Model calls assumed per case: 1 initial + this many follow-ups (upper-side assumption). */
  followUpCalls: number;
  outputTokensPerCall: number;
  judgeInputTokens: number;
  judgeOutputTokens: number;
  calibrationItems: number;
  retrievalQueries: number;
  searchQueriesAssumedPerCase: number;
  embedTokensPerQuery: number;
  /** 'measured' when firstCallTokens came from CountTokens, else 'approximated'. */
  basis: 'measured' | 'approximated';
}

export interface Estimate {
  totalUsd: number;
  generationUsd: number;
  judgeUsd: number;
  calibrationUsd: number;
  embedUsd: number;
  inputTokens: number;
  outputTokens: number;
  caseCount: number;
  basis: 'measured' | 'approximated';
  assumptions: string[];
}

export function estimateRunCost(input: EstimateInput, pricing?: PricingFile): Estimate {
  let genIn = 0;
  let genOut = 0;
  for (const c of input.cases) {
    const rounds = 1 + input.followUpCalls;
    for (let k = 0; k < rounds; k++) {
      // Each follow-up re-sends the whole conversation: first payload + k tool round-trips.
      genIn += c.firstCallTokens + k * (input.toolResultTokens[c.toolKind] + 120);
      genOut += input.outputTokensPerCall;
    }
  }
  const judged = input.cases.filter((c) => c.judged).length;
  const judgeIn = (judged + input.calibrationItems) * input.judgeInputTokens;
  const judgeOut = (judged + input.calibrationItems) * input.judgeOutputTokens;
  const p = priceFor(input.modelId, pricing);
  const generationUsd = (genIn / 1e6) * p.inputPerMTok + (genOut / 1e6) * p.outputPerMTok;
  const judgeUsd =
    ((judged * input.judgeInputTokens) / 1e6) * p.inputPerMTok +
    ((judged * input.judgeOutputTokens) / 1e6) * p.outputPerMTok;
  const calibrationUsd =
    ((input.calibrationItems * input.judgeInputTokens) / 1e6) * p.inputPerMTok +
    ((input.calibrationItems * input.judgeOutputTokens) / 1e6) * p.outputPerMTok;
  const embeds = input.retrievalQueries + input.cases.length * input.searchQueriesAssumedPerCase;
  const embedUsd = embedCostUsd(input.embedModelId, embeds * input.embedTokensPerQuery, pricing);
  return {
    totalUsd: generationUsd + judgeUsd + calibrationUsd + embedUsd,
    generationUsd,
    judgeUsd,
    calibrationUsd,
    embedUsd,
    inputTokens: genIn + judgeIn,
    outputTokens: genOut + judgeOut,
    caseCount: input.cases.length,
    basis: input.basis,
    assumptions: [
      `${input.cases.length} generation cases, ${1 + input.followUpCalls} model calls each (1 initial + ${input.followUpCalls} tool follow-ups), ${input.outputTokensPerCall} output tokens per call`,
      `first-call input tokens ${input.basis} per case; tool-result allowance search=${input.toolResultTokens.search}, household=${input.toolResultTokens.household}, pet=${input.toolResultTokens.pet}`,
      `${judged} judged cases + ${input.calibrationItems} calibration items at ${input.judgeInputTokens} in / ${input.judgeOutputTokens} out tokens`,
      `${embeds} Titan embeddings at ${input.embedTokensPerQuery} tokens`,
    ],
  };
}

export class EstimateTooHighError extends Error {
  constructor(
    readonly estimateUsd: number,
    readonly limitUsd: number
  ) {
    super(
      `Estimated cost $${estimateUsd.toFixed(2)} exceeds the $${limitUsd.toFixed(2)} refusal threshold. Not starting. Reduce the case count or ask the owner to raise the limit.`
    );
    this.name = 'EstimateTooHighError';
  }
}

export function assertEstimateWithinBudget(
  estimate: Estimate,
  limitUsd = REFUSE_ESTIMATE_ABOVE_USD,
  priorSpentUsd = 0,
  capUsd = HARD_CAP_USD
): void {
  if (!Number.isFinite(estimate.totalUsd)) {
    throw new EstimateTooHighError(Number.POSITIVE_INFINITY, limitUsd);
  }
  if (estimate.totalUsd > limitUsd) throw new EstimateTooHighError(estimate.totalUsd, limitUsd);
  if (priorSpentUsd + estimate.totalUsd > capUsd) {
    throw new EstimateTooHighError(priorSpentUsd + estimate.totalUsd, capUsd);
  }
}

export function formatEstimate(
  e: Estimate,
  modelId: string,
  limits: { refuseAboveUsd: number; capUsd: number } = {
    refuseAboveUsd: REFUSE_ESTIMATE_ABOVE_USD,
    capUsd: HARD_CAP_USD,
  }
): string {
  return [
    `Estimated cost of the live eval on ${modelId}: $${e.totalUsd.toFixed(2)}  (refuses above $${limits.refuseAboveUsd}; hard stop at $${limits.capUsd})`,
    `  generation  $${e.generationUsd.toFixed(2)}   judge  $${e.judgeUsd.toFixed(2)}   calibration  $${e.calibrationUsd.toFixed(2)}   embeddings  $${e.embedUsd.toFixed(4)}`,
    `  ~${e.inputTokens.toLocaleString()} input tokens, ~${e.outputTokens.toLocaleString()} output tokens (${e.basis})`,
    ...e.assumptions.map((a) => `  - ${a}`),
  ].join('\n');
}
