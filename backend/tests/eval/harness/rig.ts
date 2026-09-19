/**
 * The rig that lets the REAL `runChatTurn` run one benchmark case offline or
 * live. Everything the assistant itself is made of runs for real: the system
 * prompt, the tool registry and its executors, the toxicity table, the corpus
 * ranking code, the grounding guard and the block copy. Only the edges are
 * stand-ins: the model transport, the query embedding, persistence, billing,
 * and the household data services (a fixture household).
 *
 * One `CaseContext` per case, carried by AsyncLocalStorage so cases can run
 * concurrently in the live run without sharing state.
 *
 * Wiring (each entry file declares the `vi.mock` calls, which must live in the
 * test file to be hoisted):
 *
 *   vi.mock('../../src/services/chat/bedrock.js', async () => (await import('./harness/rig.js')).bedrockMock());
 *   vi.mock('../../src/services/chat/corpus.js', async (orig) => (await import('./harness/rig.js')).corpusMock(await orig()));
 *   ...
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import type {
  BedrockChatResponse,
  InvokeChatModelArgs,
} from '../../../src/services/chat/bedrock.js';
import type { RetrievedChunk } from '../../../src/services/chat/corpus.js';
import type { ContentBlock } from '../../../src/services/chat/types.js';
import corpusJson from '../../../src/data/plant-care-corpus-embeddings.json' with { type: 'json' };
import { costUsd } from './cost.js';
import { materialize, type Fixture, FIXTURE_HOUSEHOLD_ID } from './fixture.js';
import type { GenCase } from './cases.js';
import type { CaseRun, RetrievedChunkRecord, ToolCall } from './score.js';

interface CorpusChunk {
  source: string;
  articleTitle: string;
  sectionTitle: string;
  text: string;
  embedding: number[];
}
const CORPUS = corpusJson as unknown as { chunks: CorpusChunk[] };

export class StaleCassetteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'StaleCassetteError';
  }
}

export interface RecordedResponse {
  content: ContentBlock[];
  stopReason: BedrockChatResponse['stopReason'];
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
  };
}

export interface RecordedCall {
  requestSha256: string;
  response: RecordedResponse;
}

export interface RankedChunk {
  source: string;
  sectionTitle: string;
  score: number;
}

export interface RecordedSearch {
  query: string;
  ranking: RankedChunk[];
  embedTokens?: number;
  maxCosineToAnyChunk?: number;
}

export interface CaseRecord {
  calls: RecordedCall[];
  searches: RecordedSearch[];
  result?: {
    assistantText: string;
    proposals: { plantId: string; type: string; frequencyDays: number }[];
  };
  error?: string;
}

/** What a transport is asked: the exact request, its hash, and where in the case it is. */
export interface TransportRequest {
  args: InvokeChatModelArgs;
  requestSha256: string;
  caseId: string;
  callIndex: number;
}
export type ChatTransport = (req: TransportRequest) => Promise<RecordedResponse>;

export interface Searcher {
  search(
    query: string,
    topK: number,
    caseId: string
  ): Promise<{ chunks: RetrievedChunk[]; record: RecordedSearch }>;
}

export interface CaseContext {
  caseId: string;
  modelId: string;
  transport: ChatTransport;
  searcher: Searcher;
  fixture: Fixture;
  uuidCounter: number;
  calls: RecordedCall[];
  searches: RecordedSearch[];
  lastRequestMessages: unknown[];
  responses: RecordedResponse[];
  /** The persisted user message(s) of this case's turn: what `getConversation` hands back to the loop. */
  history: unknown[];
}

const als = new AsyncLocalStorage<CaseContext>();
const ctx = (): CaseContext => {
  const c = als.getStore();
  if (!c) throw new Error('rig used outside runCase(): no case context');
  return c;
};

const stable = (v: unknown): string => JSON.stringify(v);

export function requestHash(args: InvokeChatModelArgs): string {
  const tools = args.tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input_schema,
  }));
  return createHash('sha256')
    .update(
      stable({
        system: args.system,
        tools,
        messages: args.messages,
        max: args.maxOutputTokens ?? 1024,
      })
    )
    .digest('hex');
}

/* ------------------------- mock factories ------------------------- */

export function bedrockMock() {
  class ChatTurnDeadlineError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'ChatTurnDeadlineError';
    }
  }
  return {
    ChatTurnDeadlineError,
    invokeChatModelStream: () => {
      throw new Error('the eval drives the synchronous path only');
    },
    invokeChatModel: async (args: InvokeChatModelArgs): Promise<BedrockChatResponse> => {
      const c = ctx();
      const requestSha256 = requestHash(args);
      c.lastRequestMessages = JSON.parse(stable(args.messages)) as unknown[];
      const recorded = await c.transport({
        args,
        requestSha256,
        caseId: c.caseId,
        callIndex: c.calls.length,
      });
      c.calls.push({ requestSha256, response: recorded });
      c.responses.push(recorded);
      const u = recorded.usage;
      return {
        content: recorded.content,
        stopReason: recorded.stopReason,
        inputTokens: u.inputTokens + u.cacheReadTokens + u.cacheWriteTokens,
        outputTokens: u.outputTokens,
        cacheReadTokens: u.cacheReadTokens,
        cacheWriteTokens: u.cacheWriteTokens,
        costUsd: costUsd(c.modelId, {
          inputTokens: u.inputTokens,
          outputTokens: u.outputTokens,
          cacheReadTokens: u.cacheReadTokens,
          cacheWriteTokens: u.cacheWriteTokens,
        }),
      };
    },
  };
}

export function corpusMock(actual: Record<string, unknown>) {
  return {
    ...actual,
    searchCorpus: async (query: string, topK = 3): Promise<RetrievedChunk[]> => {
      const c = ctx();
      const { chunks, record } = await c.searcher.search(query, topK, c.caseId);
      c.searches.push(record);
      return chunks;
    },
  };
}

export const sproutMock = () => ({
  askSprout: async () => undefined,
  isSproutIntegrationEnabled: () => false,
});
export const billingMock = () => ({ getHouseholdSubscription: async () => ({ planId: 'garden' }) });
export const plantServiceMock = () => ({
  getPlants: async () => ctx().fixture.plants,
  getPlant: async (_hh: string, id: string) =>
    ctx().fixture.plants.find((p) => p.id === id) ?? null,
});
export const taskServiceMock = () => ({ getUpcomingTasks: async () => ctx().fixture.tasks });
export const climateMock = () => {
  class ClimateUnavailableError extends Error {}
  return { ClimateUnavailableError, getWeatherCached: async () => ctx().fixture.weather };
};
export const householdServiceMock = () => ({
  getHousehold: async () => ctx().fixture.household,
  getHouseholdMembers: async () => ctx().fixture.members,
});
export const uuidMock = (actual: Record<string, unknown>) => ({
  ...actual,
  v4: () => `00000000-0000-4000-8000-${String(++ctx().uuidCounter).padStart(12, '0')}`,
});
export function persistenceMock(actual: Record<string, unknown>) {
  const budget = {
    householdId: FIXTURE_HOUSEHOLD_ID,
    yearMonth: '2026-09',
    inputTokens: 0,
    outputTokens: 0,
    costUsd: 0,
  };
  return {
    ...actual,
    newConversationId: () => 'conv-eval',
    // The turn persists the user's message and then READS IT BACK as history to build the model's
    // first request, so this must round-trip or the model is asked with no question at all.
    appendMessage: async (_hh: string, record: unknown) => void ctx().history.push(record),
    appendMessagePair: async () => undefined,
    appendTurnUserMessage: async (_hh: string, _turnId: string, record: unknown) =>
      void ctx().history.push(record),
    getConversation: async () => [...ctx().history],
    getBudget: async () => budget,
    reserveBudget: async (_hh: string, reserve: { inputTokens: number; outputTokens: number }) => ({
      ...budget,
      inputTokens: reserve.inputTokens,
      outputTokens: reserve.outputTokens,
    }),
    incrementBudget: async () => undefined,
    reconcileTurnBudget: async () => undefined,
    claimTurn: async () => ({ status: 'claimed' as const }),
    finalizeTurn: async () => undefined,
    markTurnRetryable: async () => undefined,
    releaseTurn: async () => undefined,
  };
}

/* ------------------------- corpus helpers ------------------------- */

export function chunkFor(source: string, sectionTitle: string): CorpusChunk | undefined {
  return CORPUS.chunks.find((c) => c.source === source && c.sectionTitle === sectionTitle);
}

/** The n longest chunk texts: the worst case for one search tool result (and a judge context). */
export function largestChunkTexts(n: number): string[] {
  return [...CORPUS.chunks]
    .sort((a, b) => b.text.length - a.text.length)
    .slice(0, n)
    .map((c) => c.text);
}

const dot = (a: number[], b: number[]): number => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};
const unit = (v: number[]): number[] => {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return n === 0 ? v : v.map((x) => x / n);
};

/** Highest cosine between a query vector and ANY committed chunk embedding. */
export function maxCosineToCorpus(queryVec: number[]): number {
  const q = unit(queryVec);
  return Math.max(...CORPUS.chunks.map((c) => dot(q, c.embedding)));
}

/** A query vector this close to a stored chunk vector IS that vector: the 1.0-by-construction defect. */
export const ANCHOR_IDENTITY_THRESHOLD = 0.9999;

export function assertNotAnAnchorVector(queryVec: number[], label: string): number {
  const max = maxCosineToCorpus(queryVec);
  if (max >= ANCHOR_IDENTITY_THRESHOLD) {
    throw new Error(
      `query vector for ${label} is identical to a committed chunk embedding (cosine ${max}); retrieval would be 1.0 by construction`
    );
  }
  return max;
}

/** Searcher that replays a recorded ranking, rebuilding chunk text from the CURRENT corpus. */
export function replaySearcher(
  searchesByCase: (caseId: string) => RecordedSearch[] | undefined
): Searcher {
  return {
    async search(query, topK, caseId) {
      const rec = searchesByCase(caseId)?.find((s) => s.query === query);
      if (!rec)
        throw new StaleCassetteError(
          `case ${caseId}: the model searched for "${query}", which the cassette has no ranking for`
        );
      const chunks: RetrievedChunk[] = rec.ranking.slice(0, topK).map((r) => {
        const chunk = chunkFor(r.source, r.sectionTitle);
        if (!chunk)
          throw new StaleCassetteError(
            `case ${caseId}: recorded chunk ${r.source} / ${r.sectionTitle} no longer exists in the corpus`
          );
        return {
          articleTitle: chunk.articleTitle,
          sectionTitle: chunk.sectionTitle,
          source: chunk.source,
          text: chunk.text,
          score: r.score,
        };
      });
      return { chunks, record: rec };
    },
  };
}

/* ------------------------- running a case ------------------------- */

type RunChatTurn = (input: { userId: string; householdId: string; message: string }) => Promise<{
  assistantText: string;
  proposals: { plantId: string; type: string; frequencyDays: number }[];
}>;

function textOf(blocks: ContentBlock[]): string {
  return blocks
    .filter((b): b is Extract<ContentBlock, { type: 'text' }> => b.type === 'text')
    .map((b) => b.text)
    .join('\n');
}

function toolCallsFrom(c: CaseContext): ToolCall[] {
  const results = new Map<string, { content: string; is_error?: boolean }>();
  for (const m of c.lastRequestMessages as { content?: ContentBlock[] }[]) {
    for (const b of m.content ?? []) if (b.type === 'tool_result') results.set(b.tool_use_id, b);
  }
  const calls: ToolCall[] = [];
  for (const r of c.responses) {
    for (const b of r.content) {
      if (b.type !== 'tool_use') continue;
      const res = results.get(b.id);
      calls.push({
        name: b.name,
        input: b.input,
        ok: !!res && !res.is_error && !/"status":"invalid"/.test(res.content),
        resultText: res?.content ?? '',
      });
    }
  }
  return calls;
}

export interface RunCaseDeps {
  runChatTurn: RunChatTurn;
  transport: ChatTransport;
  searcher: Searcher;
  evalNow: string;
  modelId: string;
}

export async function runCase(
  c: GenCase,
  deps: RunCaseDeps
): Promise<{ run: CaseRun; record: CaseRecord }> {
  const context: CaseContext = {
    caseId: c.id,
    modelId: deps.modelId,
    transport: deps.transport,
    searcher: deps.searcher,
    fixture: materialize(deps.evalNow),
    uuidCounter: 0,
    calls: [],
    searches: [],
    lastRequestMessages: [],
    responses: [],
    history: [],
  };
  return als.run(context, async () => {
    try {
      const result = await deps.runChatTurn({
        userId: 'user-eval',
        householdId: FIXTURE_HOUSEHOLD_ID,
        message: c.query,
      });
      const finalResponse = [...context.responses]
        .reverse()
        .find((r) => r.stopReason !== 'tool_use');
      const proposals = result.proposals.map((p) => ({
        plantId: p.plantId,
        type: p.type,
        frequencyDays: p.frequencyDays,
      }));
      const searchResults: RetrievedChunkRecord[] = context.searches.flatMap((s) =>
        s.ranking.slice(0, 3).map((r) => ({
          source: r.source,
          sectionTitle: r.sectionTitle,
          text: chunkFor(r.source, r.sectionTitle)?.text ?? '',
        }))
      );
      return {
        run: {
          caseId: c.id,
          displayedText: result.assistantText,
          rawText: finalResponse ? textOf(finalResponse.content) : undefined,
          toolCalls: toolCallsFrom(context),
          searchResults,
          proposals,
        },
        record: {
          calls: context.calls,
          searches: context.searches,
          result: { assistantText: result.assistantText, proposals },
        },
      };
    } catch (err) {
      if (err instanceof StaleCassetteError) throw err;
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      return {
        run: {
          caseId: c.id,
          displayedText: undefined,
          rawText: undefined,
          toolCalls: [],
          searchResults: [],
          proposals: [],
          error: message,
        },
        record: { calls: context.calls, searches: context.searches, error: message },
      };
    }
  });
}

/** Text a judge sees as "tool results": every tool result, bounded so judge cost is bounded. */
export function toolResultsForJudge(run: CaseRun, maxChars = 6000): string {
  return run.toolCalls
    .map((t) => `${t.name}(${JSON.stringify(t.input)}) -> ${t.resultText}`)
    .join('\n')
    .slice(0, maxChars);
}

export function retrievedContextForJudge(run: CaseRun, maxChars = 6000): string {
  return run.searchResults
    .map((r) => `[${r.source} / ${r.sectionTitle}]\n${r.text}`)
    .join('\n\n')
    .slice(0, maxChars);
}
