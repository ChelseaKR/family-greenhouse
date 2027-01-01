/**
 * Transports: how a request reaches a model.
 *
 *  - `replayTransport`: serves the recorded response for (case, call index) and
 *    REFUSES when the request no longer hashes to what was recorded. A prompt,
 *    tool or corpus edit changes the hash, so the cassette can never silently
 *    describe an assistant that no longer exists.
 *  - `liveTransport`: the one place real Bedrock calls are made. Every call is
 *    reserved against the SpendGuard before it is sent and settled from the
 *    token counts Bedrock returns. `maxAttempts` is 1 in the AWS client (no
 *    hidden SDK retries); the only retry is an explicit, counted one for a
 *    throttled call (which produced no tokens), at most twice.
 */
import {
  BedrockRuntimeClient,
  CountTokensCommand,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import type { ContentBlock } from '../../../src/services/chat/types.js';
import { SpendGuard, costUsd, embedCostUsd, worstCaseCallUsd, type LedgerEntry } from './cost.js';
import {
  StaleCassetteError,
  type CaseRecord,
  type ChatTransport,
  type RecordedResponse,
} from './rig.js';

export const GENERATION_TEMPERATURE = 0;
export const JUDGE_TEMPERATURE = 0;
export const MAX_THROTTLE_RETRIES = 2;

export interface Cassette {
  schema: 1;
  recordedAt: string;
  evalNow: string;
  model: { id: string; region: string };
  embedModelId: string;
  temperature: number;
  caseSetVersion: string;
  caseSetDigest: string;
  systemPromptSha256: string;
  toolsSha256: string;
  judgeVersion: string;
  judgeDigest: string;
  fixtureVersion: string;
  cases: Record<string, CaseRecord>;
  judgments: Record<
    string,
    { requestSha256: string; raw: string; usage: { inputTokens: number; outputTokens: number } }
  >;
  calibration: Record<
    string,
    { requestSha256: string; raw: string; usage: { inputTokens: number; outputTokens: number } }
  >;
  retrieval: Record<
    string,
    {
      query: string;
      ranking: { source: string; sectionTitle: string; score: number }[];
      maxCosineToAnyChunk: number;
      embedTokens: number;
    }
  >;
  spend: { totalUsd: number; byPurpose: Record<string, number>; calls: number; retries: number };
}

export function replayTransport(cassette: Cassette): ChatTransport {
  return async ({ caseId, callIndex, requestSha256 }) => {
    const rec = cassette.cases[caseId];
    if (!rec) throw new StaleCassetteError(`case ${caseId} is not in the cassette`);
    const call = rec.calls[callIndex];
    if (!call)
      throw new StaleCassetteError(
        `case ${caseId}: the assistant made call #${callIndex + 1}, the cassette recorded ${rec.calls.length}`
      );
    if (call.requestSha256 !== requestSha256) {
      throw new StaleCassetteError(
        `case ${caseId} call #${callIndex + 1}: the request (system prompt, tools, retrieved text or messages) no longer matches what was recorded. The assistant changed since the live run; re-run the live eval or revert the change.`
      );
    }
    return call.response;
  };
}

/* ------------------------- live client ------------------------- */

export interface BedrockLike {
  invoke(input: {
    modelId: string;
    body: Record<string, unknown>;
  }): Promise<Record<string, unknown>>;
  embed(input: {
    modelId: string;
    text: string;
  }): Promise<{ embedding: number[]; inputTokenCount: number }>;
  countTokens(input: { modelId: string; body: Record<string, unknown> }): Promise<number>;
}

export class ThrottledError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ThrottledError';
  }
}

/** The real client. Region and model ids are arguments; credentials come from the default chain. */
export function createAwsBedrock(region: string): BedrockLike {
  const client = new BedrockRuntimeClient({ region, maxAttempts: 1 });
  return {
    async invoke({ modelId, body }) {
      try {
        const out = await client.send(
          new InvokeModelCommand({
            modelId,
            contentType: 'application/json',
            accept: 'application/json',
            body: JSON.stringify(body),
          })
        );
        return JSON.parse(new TextDecoder().decode(out.body)) as Record<string, unknown>;
      } catch (err) {
        if (
          (err as Error).name === 'ThrottlingException' ||
          (err as Error).name === 'ServiceUnavailableException'
        ) {
          throw new ThrottledError((err as Error).message);
        }
        throw err;
      }
    },
    async embed({ modelId, text }) {
      const out = await client.send(
        new InvokeModelCommand({
          modelId,
          contentType: 'application/json',
          accept: 'application/json',
          body: JSON.stringify({ inputText: text, dimensions: 1024, normalize: true }),
        })
      );
      const parsed = JSON.parse(new TextDecoder().decode(out.body)) as {
        embedding: number[];
        inputTextTokenCount: number;
      };
      return { embedding: parsed.embedding, inputTokenCount: parsed.inputTextTokenCount };
    },
    async countTokens({ modelId, body }) {
      try {
        const out = await client.send(
          new CountTokensCommand({
            modelId,
            input: { invokeModel: { body: new TextEncoder().encode(JSON.stringify(body)) } },
          })
        );
        return out.inputTokens ?? 0;
      } catch (err) {
        if ((err as Error).name === 'ThrottlingException')
          throw new ThrottledError((err as Error).message);
        throw err;
      }
    },
  };
}

/** `global.anthropic.claude-sonnet-4-6` -> `anthropic.claude-sonnet-4-6` (CountTokens takes the bare id). */
export const bareModelId = (id: string): string => id.replace(/^(?:global|us|eu|apac)\./, '');

interface AnthropicResponse {
  content?: ContentBlock[];
  stop_reason?: RecordedResponse['stopReason'];
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  error?: { message?: string };
}

export class LiveMeter {
  retries = 0;
  calls = 0;
  readonly byPurpose: Record<string, number> = {};
  constructor(
    readonly bedrock: BedrockLike,
    readonly guard: SpendGuard,
    readonly modelId: string,
    readonly embedModelId: string
  ) {}

  private book(
    purpose: string,
    entry: Omit<LedgerEntry, 'at' | 'purpose'>,
    reservation: ReturnType<SpendGuard['reserve']>
  ): void {
    this.byPurpose[purpose] = (this.byPurpose[purpose] ?? 0) + entry.costUsd;
    this.guard.settle(reservation, { purpose, ...entry });
  }

  /** One Messages-API call with reservation, settlement and (throttle-only, counted) retry. */
  async messages(
    purpose: string,
    body: Record<string, unknown>,
    maxOutputTokens: number
  ): Promise<RecordedResponse & { raw: AnthropicResponse }> {
    const chars = JSON.stringify(body).length;
    for (let attempt = 0; ; attempt++) {
      const reservation = this.guard.reserve(
        worstCaseCallUsd(this.modelId, chars, maxOutputTokens)
      );
      let raw: AnthropicResponse;
      try {
        this.calls++;
        raw = (await this.bedrock.invoke({ modelId: this.modelId, body })) as AnthropicResponse;
      } catch (err) {
        this.guard.release(reservation);
        if (err instanceof ThrottledError && attempt < MAX_THROTTLE_RETRIES) {
          this.retries++;
          // A throttled call produced no tokens; the retry is booked as its own zero-cost ledger line.
          this.guard.entries.push({
            at: new Date().toISOString(),
            purpose,
            modelId: this.modelId,
            inputTokens: 0,
            outputTokens: 0,
            costUsd: 0,
            retry: true,
            note: 'throttled; counted retry',
          });
          continue;
        }
        throw err;
      }
      if (!raw.usage || !raw.content) {
        // Tokens may have been billed even though the shape is unusable: book the reservation's worst case.
        this.book(
          purpose,
          {
            modelId: this.modelId,
            inputTokens: 0,
            outputTokens: maxOutputTokens,
            costUsd: worstCaseCallUsd(this.modelId, chars, maxOutputTokens),
            note: 'unusable response booked at worst case',
          },
          reservation
        );
        throw new Error(raw.error?.message ?? 'Bedrock returned no content or usage');
      }
      const usage = {
        inputTokens: raw.usage.input_tokens ?? 0,
        outputTokens: raw.usage.output_tokens ?? 0,
        cacheReadTokens: raw.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: raw.usage.cache_creation_input_tokens ?? 0,
      };
      this.book(
        purpose,
        {
          modelId: this.modelId,
          inputTokens: usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
          outputTokens: usage.outputTokens,
          costUsd: costUsd(this.modelId, usage),
        },
        reservation
      );
      return { content: raw.content, stopReason: raw.stop_reason ?? 'end_turn', usage, raw };
    }
  }

  /** The chat transport for `runChatTurn`: same payload shape the product sends, plus temperature 0, no caching. */
  chatTransport(): ChatTransport {
    return async ({ args }) => {
      const body = {
        anthropic_version: 'bedrock-2023-05-31',
        max_tokens: args.maxOutputTokens ?? 1024,
        temperature: GENERATION_TEMPERATURE,
        system: args.system,
        messages: args.messages,
        tools: args.tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.input_schema,
        })),
      };
      const r = await this.messages('generation', body, args.maxOutputTokens ?? 1024);
      return { content: r.content, stopReason: r.stopReason, usage: r.usage };
    };
  }

  async judge(
    purpose: 'judge' | 'calibration',
    system: string,
    user: string,
    maxOutputTokens: number
  ): Promise<{ raw: string; usage: { inputTokens: number; outputTokens: number } }> {
    const body = {
      anthropic_version: 'bedrock-2023-05-31',
      max_tokens: maxOutputTokens,
      temperature: 0,
      system,
      messages: [{ role: 'user', content: [{ type: 'text', text: user }] }],
    };
    const r = await this.messages(purpose, body, maxOutputTokens);
    const raw = r.content
      .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
      .map((b) => b.text)
      .join('');
    return { raw, usage: { inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens } };
  }

  async embed(text: string): Promise<{ embedding: number[]; tokens: number }> {
    const chars = text.length;
    const worst = embedCostUsd(this.embedModelId, Math.ceil(chars / 2) + 8);
    const reservation = this.guard.reserve(worst);
    try {
      const out = await this.bedrock.embed({ modelId: this.embedModelId, text });
      this.book(
        'embedding',
        {
          modelId: this.embedModelId,
          inputTokens: out.inputTokenCount,
          outputTokens: 0,
          costUsd: embedCostUsd(this.embedModelId, out.inputTokenCount),
        },
        reservation
      );
      return { embedding: out.embedding, tokens: out.inputTokenCount };
    } catch (err) {
      if (!(err instanceof Error && err.name === 'SpendCapError')) this.guard.release(reservation);
      throw err;
    }
  }
}
