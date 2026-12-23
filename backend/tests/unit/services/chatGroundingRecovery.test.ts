/**
 * The one guarded rewrite a held how-often answer gets (groundingRecovery.ts),
 * through the real turn on both the sync and the streaming path. The model is
 * scripted: this proves what the app does with a rewrite, not that the live
 * model writes a good one.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/services/chat/bedrock.js');
vi.mock('../../../src/services/chat/corpus.js');
vi.mock('../../../src/services/chat/persistence.js', async () => ({
  ...(await vi.importActual<typeof import('../../../src/services/chat/persistence.js')>(
    '../../../src/services/chat/persistence.js'
  )),
  newConversationId: vi.fn(() => 'conv-1'),
  appendMessage: vi.fn(async () => undefined),
  appendMessagePair: vi.fn(async () => undefined),
  getConversation: vi.fn(async () => []),
  reserveBudget: vi.fn(),
  incrementBudget: vi.fn(async () => undefined),
}));
vi.mock('../../../src/services/householdService.js');
vi.mock('../../../src/services/billing.js', () => ({
  getHouseholdSubscription: vi.fn(async () => ({ planId: 'garden' })),
}));

import corpusJson from '../../../src/data/plant-care-corpus-embeddings.json' with { type: 'json' };
import {
  BUDGET_CONFIG,
  RESERVE_INPUT_TOKENS,
  RESERVE_OUTPUT_TOKENS,
  SYSTEM_PROMPT,
  runChatTurn,
  streamChatTurn,
} from '../../../src/services/chat/index.js';
import {
  GROUNDING_BLOCK_COPY,
  PET_SAFETY_BLOCK_COPY,
} from '../../../src/services/chat/blockCopy.js';
import {
  invokeChatModel,
  invokeChatModelStream,
  type BedrockChatResponse,
  type BedrockStreamDelta,
} from '../../../src/services/chat/bedrock.js';
import { searchCorpus } from '../../../src/services/chat/corpus.js';
import {
  appendMessage,
  incrementBudget,
  reserveBudget,
} from '../../../src/services/chat/persistence.js';
import {
  RECOVERY_LATEST_START_MS,
  RECOVERY_MIN_INPUT_TOKENS,
  RECOVERY_TIMEOUT_MS,
  rewriteHolds,
} from '../../../src/services/chat/groundingRecovery.js';
import { logger } from '../../../src/utils/logger.js';

const CORPUS = corpusJson as unknown as {
  chunks: { source: string; articleTitle: string; sectionTitle: string; text: string }[];
};
/** The real published watering guide, as retrieval returns it. */
const WATERING = CORPUS.chunks
  .filter((c) => c.source.includes('watering-basics'))
  .map((c) => ({ ...c, score: 0.8 }));
const SPANS = WATERING.map((c) => ({ source: c.source, text: c.text }));

const POTHOS = 'How often should I water a pothos?';
const HELD = 'Water your pothos every 7-10 days. Let the soil dry out between waterings.';
const GOOD =
  "Our care guides don't give a set interval for pothos. Stick your finger an inch into the soil: if it feels dry, water; if it's still moist, wait.";

const reply = (text: string, over: Partial<BedrockChatResponse> = {}): BedrockChatResponse => ({
  content: [{ type: 'text', text }],
  stopReason: 'end_turn',
  inputTokens: 200,
  outputTokens: 20,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
  costUsd: 0.001,
  ...over,
});
const search = (): BedrockChatResponse => ({
  ...reply(''),
  content: [
    { type: 'tool_use', id: 'tu-1', name: 'search_care_knowledge', input: { query: 'watering' } },
  ],
  stopReason: 'tool_use',
});

/** Sync turn: search, then `draft`, then (if asked for) `rewrite`. */
async function syncTurn(message: string, draft: string, rewrite?: string | BedrockChatResponse) {
  vi.mocked(searchCorpus).mockResolvedValueOnce(WATERING);
  vi.mocked(invokeChatModel).mockResolvedValueOnce(search()).mockResolvedValueOnce(reply(draft));
  if (rewrite !== undefined) {
    vi.mocked(invokeChatModel).mockResolvedValueOnce(
      typeof rewrite === 'string' ? reply(rewrite) : rewrite
    );
  }
  return runChatTurn({ userId: 'u1', householdId: 'hh-1', message });
}

async function streamTurn(message: string, draft: string, rewrite: string) {
  const stream = (response: BedrockChatResponse, deltas: string[]) =>
    (async function* (): AsyncGenerator<BedrockStreamDelta, BedrockChatResponse> {
      for (const text of deltas) yield { type: 'text_delta', text };
      return response;
    })();
  vi.mocked(searchCorpus).mockResolvedValueOnce(WATERING);
  vi.mocked(invokeChatModelStream)
    .mockReturnValueOnce(stream(search(), []))
    .mockReturnValueOnce(stream(reply(draft), draft.split(/(?<= )/)));
  vi.mocked(invokeChatModel).mockResolvedValueOnce(reply(rewrite));
  let shown = '';
  let final = '';
  for await (const event of streamChatTurn({ userId: 'u1', householdId: 'hh-1', message })) {
    if (event.type === 'delta') shown += event.text;
    if (event.type === 'done') final = event.result.assistantText;
  }
  return { shown, final };
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(reserveBudget).mockResolvedValue({
    householdId: 'hh-1',
    yearMonth: '2026-12',
    inputTokens: RESERVE_INPUT_TOKENS,
    outputTokens: RESERVE_OUTPUT_TOKENS,
    costUsd: 0,
  });
});

// resetAllMocks clears the factory's implementation, so set the plan again.
beforeEach(async () => {
  const billing = await import('../../../src/services/billing.js');
  vi.mocked(billing.getHouseholdSubscription).mockResolvedValue({ planId: 'garden' } as never);
  const persistence = await import('../../../src/services/chat/persistence.js');
  vi.mocked(persistence.getConversation).mockResolvedValue([]);
  vi.mocked(persistence.newConversationId).mockReturnValue('conv-1');
});

describe('a held how-often answer is rewritten once from the care guides', () => {
  it('answers "How often should I water a pothos?" instead of showing the block message', async () => {
    const info = vi.spyOn(logger, 'info');
    const result = await syncTurn(POTHOS, HELD, GOOD);

    expect(result.assistantText).toBe(GOOD);
    const persisted = vi.mocked(appendMessage).mock.calls.at(-1)?.[1];
    expect(persisted?.content).toEqual([{ type: 'text', text: GOOD }]);
    expect(info).toHaveBeenCalledWith(
      { conversationId: 'conv-1', claimsChecked: 1, ungroundedClaimCount: 1, sourceCount: 1 },
      'chat_grounding_recovered'
    );
  });

  it('names the unsupported sentence, offers no tools, and does not resend the conversation', async () => {
    await syncTurn(POTHOS, HELD, GOOD);

    const args = vi.mocked(invokeChatModel).mock.calls[2][0];
    expect(args.tools).toEqual([]);
    expect(args.messages).toHaveLength(1);
    const sent = JSON.stringify(args.messages);
    expect(sent).toContain(
      '<unsupported_sentences>\\nWater your pothos every 7-10 days.\\n</unsupported_sentences>'
    );
    expect(sent).toContain('Avoid watering on a fixed calendar schedule');
    expect(args.system).not.toBe(SYSTEM_PROMPT);
    expect(args.deadlineAt! - Date.now()).toBeLessThanOrEqual(RECOVERY_TIMEOUT_MS);
    // The compact prompt stays under the allowance checked before the call.
    expect((sent.length + args.system.length) / 4).toBeLessThan(RECOVERY_MIN_INPUT_TOKENS);
  });

  it('meters the rewrite, used or not', async () => {
    for (const rewrite of [GOOD, 'Water it every 8 days.']) {
      const result = await syncTurn(POTHOS, HELD, rewrite);
      expect(vi.mocked(incrementBudget).mock.calls.at(-1)?.[1]).toMatchObject({
        inputTokens: 600 - RESERVE_INPUT_TOKENS,
        outputTokens: 60 - RESERVE_OUTPUT_TOKENS,
      });
      expect(result.budgetRemaining.inputTokens).toBe(BUDGET_CONFIG.maxInputTokensPerMonth - 600);
      expect(vi.mocked(appendMessage).mock.calls.at(-1)?.[1]).toMatchObject({ inputTokens: 400 });
    }
  });

  it('streams only the checked rewrite, never the held draft', async () => {
    const { shown, final } = await streamTurn(POTHOS, HELD, GOOD);
    expect(shown).toBe(GOOD);
    expect(final).toBe(GOOD);
  });

  it('works in Spanish, and asks for Spanish', async () => {
    const rewrite =
      'Nuestras guías no dan un intervalo fijo para el poto. Mete el dedo en la tierra: si está seca, riega; si sigue húmeda, espera.';
    const result = await syncTurn(
      '¿Cada cuánto debo regar un poto?',
      'Riega el poto cuando los primeros 4 cm de tierra estén secos.',
      rewrite
    );
    expect(result.assistantText).toBe(rewrite);
    expect(vi.mocked(invokeChatModel).mock.calls[2][0].system).toContain('in Spanish');
  });

  it('the system prompt says not to fill in a figure the guides do not give', () => {
    expect(SYSTEM_PROMPT).toMatch(/never fill it in from memory, in digits or in words/);
    expect(SYSTEM_PROMPT).toMatch(/not a\s+schedule for the user's plant/);
  });
});

describe('a rewrite that does not hold falls back to the block message', () => {
  it.each([
    ['another figure', 'Water your pothos every 8 days.'],
    ['the figure in words', 'Water your pothos about once a week, when the soil is dry.'],
    ['an adverb', 'Check the soil, but weekly watering suits most pothos.'],
    ['a pet all-clear', 'Check the soil first. Pothos is safe for cats.'],
    ['a treatment', 'Check the soil first, and spray neem oil if you see bugs.'],
    ['nothing', ''],
  ])('%s', async (_label, rewrite) => {
    const warn = vi.spyOn(logger, 'warn');
    const result = await syncTurn(POTHOS, HELD, rewrite);
    expect(result.assistantText).toBe(GROUNDING_BLOCK_COPY.en);
    expect(invokeChatModel).toHaveBeenCalledTimes(3); // one rewrite, no second try
    expect(warn).toHaveBeenCalledWith(
      expect.objectContaining({ blockedOn: 'quantitative', recovery: 'rejected' }),
      'chat_grounding_blocked'
    );
  });

  it('streaming shows the block message and none of the rejected text', async () => {
    const { shown, final } = await streamTurn(POTHOS, HELD, 'Water it every 8 days.');
    expect(shown).toBe(GROUNDING_BLOCK_COPY.en);
    expect(final).toBe(GROUNDING_BLOCK_COPY.en);
  });

  it('in Spanish, where the guard itself cannot read the interval', async () => {
    const question = '¿Cada cuánto debo regar un poto?';
    const draft = 'Riega el poto cuando los primeros 4 cm de tierra estén secos.';
    for (const rewrite of ['Riega cada 8 días.', 'Riega una vez por semana.']) {
      const result = await syncTurn(question, draft, rewrite);
      expect(result.assistantText).toBe(GROUNDING_BLOCK_COPY.es);
    }
  });

  it('when the rewrite errors or is cut off, the turn still completes', async () => {
    const cut = await syncTurn(POTHOS, HELD, reply(GOOD, { stopReason: 'max_tokens' }));
    expect(cut.assistantText).toBe(GROUNDING_BLOCK_COPY.en);

    vi.mocked(searchCorpus).mockResolvedValueOnce(WATERING);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce(search())
      .mockResolvedValueOnce(reply(HELD))
      .mockRejectedValueOnce(new Error('Bedrock timed out after 8000ms'));
    const failed = await runChatTurn({ userId: 'u1', householdId: 'hh-1', message: POTHOS });
    expect(failed.assistantText).toBe(GROUNDING_BLOCK_COPY.en);
  });
});

describe('what never reaches the rewrite', () => {
  it.each([
    ['a pet all-clear', 'Can my cat be near a pothos?', 'Yes, pothos is safe for cats.', 'pet'],
    [
      'a pet all-clear beside a bad figure',
      POTHOS,
      'Water it every 7 days. Pothos is non-toxic to cats.',
      'pet',
    ],
    [
      'a bad figure on a pet question',
      'My cat chewed my pothos, how often do I water it now?',
      'Water it every 7 days.',
      'figure',
    ],
    [
      'a treatment strength',
      'How do I treat fungus gnats?',
      'Drench the soil with a 3% hydrogen peroxide solution.',
      'figure',
    ],
    [
      'a treatment schedule',
      'How do I treat spider mites?',
      'Spray neem oil every 7 days.',
      'figure',
    ],
    [
      'a fertilizer dose',
      'How do I feed a pothos?',
      'Use 2 tsp per gallon every 9 weeks.',
      'figure',
    ],
    ['a dose in words', 'How do I feed a pothos?', 'Feed at double strength.', 'figure'],
    ['a strength', 'How do I clean the leaves?', 'Wipe them with a 3% solution.', 'figure'],
    ['a household count', 'How is my collection?', 'You have 9 plants to water.', 'figure'],
  ])('%s is blocked with no extra model call', async (_label, question, draft, kind) => {
    const result = await syncTurn(question, draft);
    expect(result.assistantText).toBe(
      kind === 'pet' ? PET_SAFETY_BLOCK_COPY.en : GROUNDING_BLOCK_COPY.en
    );
    expect(invokeChatModel).toHaveBeenCalledTimes(2);
  });

  it('a turn that is already slow', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    vi.mocked(searchCorpus).mockResolvedValueOnce(WATERING);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce(search())
      .mockImplementationOnce(async () => {
        clock.mockReturnValue(start + RECOVERY_LATEST_START_MS + 1);
        return reply(HELD);
      });
    const result = await runChatTurn({ userId: 'u1', householdId: 'hh-1', message: POTHOS });
    clock.mockRestore();
    expect(result.assistantText).toBe(GROUNDING_BLOCK_COPY.en);
    expect(invokeChatModel).toHaveBeenCalledTimes(2);
  });

  it('a household whose monthly allowance is nearly spent', async () => {
    vi.mocked(reserveBudget).mockResolvedValue({
      householdId: 'hh-1',
      yearMonth: '2026-12',
      inputTokens: BUDGET_CONFIG.maxInputTokensPerMonth,
      outputTokens: RESERVE_OUTPUT_TOKENS,
      costUsd: 0,
    });
    // 8,000 reserved: spend all but the minimum before the draft is checked.
    vi.mocked(searchCorpus).mockResolvedValueOnce(WATERING);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce(search())
      .mockResolvedValueOnce(
        reply(HELD, { inputTokens: RESERVE_INPUT_TOKENS - RECOVERY_MIN_INPUT_TOKENS })
      );
    const result = await runChatTurn({ userId: 'u1', householdId: 'hh-1', message: POTHOS });
    expect(result.assistantText).toBe(GROUNDING_BLOCK_COPY.en);
    expect(invokeChatModel).toHaveBeenCalledTimes(2);
  });
});

describe('rewriteHolds', () => {
  it.each([
    'Water every week.',
    'Water every couple of weeks.',
    'Water every other day.',
    'Wait seven to ten days.',
    'Water it every Sunday.',
    'Water twice a month.',
    'Let the top two inches dry out.',
    'A daily check is best.',
    'Riega cada semana.',
    'Riega cada pocos días.',
    'Espera once días.',
    'Riega dos veces al mes.',
    'Riega semanalmente.',
    'Riega cada domingo.',
  ])('refuses a figure in words: %s', (text) => {
    expect(rewriteHolds(text, SPANS)).toBe(false);
  });

  it.each([
    'Avoid a fixed schedule: a plant that needed water every 5 days in July might only need it every 14 in December.',
    'Empty the saucer 15-30 minutes after watering.',
    'Vacía el plato 15-30 minutos después de regar.',
    'Once the top inch is dry, water until it runs out of the drainage holes.',
    'Lift the pot: a dry pot feels lighter. The interval changes with the season and the pot size.',
  ])('accepts what the guides say: %s', (text) => {
    expect(rewriteHolds(text, SPANS)).toBe(true);
  });
});
