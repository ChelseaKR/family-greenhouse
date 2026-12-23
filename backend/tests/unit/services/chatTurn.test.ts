/**
 * Exercises the runChatTurn loop end-to-end with Bedrock + DDB mocked.
 * Catches the regressions you can't see in the tool-registry tests: tool
 * call cap, history fetching, budget gating, persistence shape.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../../src/services/chat/bedrock.js');
vi.mock('../../../src/services/chat/corpus.js');
vi.mock('../../../src/services/sprout.js', () => ({
  askSprout: vi.fn(),
  isSproutIntegrationEnabled: vi.fn(() => false),
}));
vi.mock('../../../src/services/chat/persistence.js', async () => {
  const actual = await vi.importActual<typeof import('../../../src/services/chat/persistence.js')>(
    '../../../src/services/chat/persistence.js'
  );
  return {
    ...actual,
    newConversationId: vi.fn(() => 'conv-1'),
    appendMessage: vi.fn(async () => undefined),
    appendMessagePair: vi.fn(async () => undefined),
    appendTurnUserMessage: vi.fn(async () => undefined),
    getConversation: vi.fn(async () => []),
    getBudget: vi.fn(async () => ({
      householdId: 'hh-1',
      yearMonth: '2026-07',
      inputTokens: 100,
      outputTokens: 20,
      costUsd: 0,
    })),
    // The atomic gate: returns the POST-reservation committed totals. Default to
    // a fresh budget (committed 0 → post-reserve == the reservation).
    reserveBudget: vi.fn(
      async (_hh: string, reserve: { inputTokens: number; outputTokens: number }) => ({
        householdId: 'hh-1',
        yearMonth: '2026-05',
        inputTokens: reserve.inputTokens,
        outputTokens: reserve.outputTokens,
        costUsd: 0,
      })
    ),
    incrementBudget: vi.fn(async () => undefined),
    reconcileTurnBudget: vi.fn(async () => undefined),
    claimTurn: vi.fn(async () => ({
      status: 'claimed' as const,
      conversationId: 'conv-1',
      userMessagePersisted: false,
      attemptId: 'attempt-1',
    })),
    finalizeTurn: vi.fn(async () => undefined),
    markTurnRetryable: vi.fn(async () => undefined),
    releaseTurn: vi.fn(async () => undefined),
  };
});
vi.mock('../../../src/services/plantService.js');
vi.mock('../../../src/services/taskService.js');
vi.mock('../../../src/services/climate.js');
vi.mock('../../../src/services/householdService.js');
// Default every test to a paid household so the plan gate doesn't interfere
// with tests that aren't about it; the gate itself gets its own describe
// block below with per-test overrides.
vi.mock('../../../src/services/billing.js', () => ({
  getHouseholdSubscription: vi.fn(async () => ({ planId: 'garden' })),
}));

import {
  runChatTurn,
  trimHistory,
  BUDGET_CONFIG,
  GROUNDING_BLOCK_MESSAGE,
  HOUSEHOLD_COVERAGE_BLOCK_MESSAGE,
  PET_SAFETY_BLOCK_MESSAGE,
  RESERVE_INPUT_TOKENS,
  RESERVE_OUTPUT_TOKENS,
  SYSTEM_PROMPT,
} from '../../../src/services/chat/index.js';
import { HOUSEHOLD_COVERAGE_BLOCK_COPY } from '../../../src/services/chat/blockCopy.js';
import { lookupPetToxicityForModel } from '../../../src/services/chat/tools.js';
import * as billing from '../../../src/services/billing.js';
import { askSprout, isSproutIntegrationEnabled } from '../../../src/services/sprout.js';
import {
  invokeChatModel,
  type BedrockChatResponse,
  type BedrockMessage,
} from '../../../src/services/chat/bedrock.js';
import {
  appendMessage,
  appendMessagePair,
  appendTurnUserMessage,
  claimTurn,
  finalizeTurn,
  getConversation,
  incrementBudget,
  markTurnRetryable,
  reconcileTurnBudget,
  releaseTurn,
  reserveBudget,
  ChatBudgetExceededError,
} from '../../../src/services/chat/persistence.js';
import type {
  ChatMessageRecord,
  ToolResultBlock,
  ToolUseBlock,
} from '../../../src/services/chat/types.js';
import { PLANS } from '../../../src/models/plans.js';
import * as plantService from '../../../src/services/plantService.js';
import * as climateService from '../../../src/services/climate.js';
import * as householdService from '../../../src/services/householdService.js';
import { searchCorpus } from '../../../src/services/chat/corpus.js';
import { logger } from '../../../src/utils/logger.js';

beforeEach(() => {
  vi.clearAllMocks();
  delete process.env.CHAT_ENABLED;
  vi.mocked(isSproutIntegrationEnabled).mockReturnValue(false);
});

/**
 * Mirrors Bedrock's validation: every assistant tool_use block must be
 * answered by a tool_result with the same id in the immediately-following
 * user message, and every tool_result must reference a tool_use in the
 * immediately-preceding assistant message. Payloads that violate either
 * direction get a ValidationException in production.
 */
function expectValidToolPairing(messages: BedrockMessage[]): void {
  messages.forEach((m, i) => {
    if (m.role === 'assistant') {
      const toolUseIds = m.content
        .filter((b): b is ToolUseBlock => b.type === 'tool_use')
        .map((b) => b.id);
      if (toolUseIds.length === 0) return;
      const next = messages[i + 1];
      expect(next?.role).toBe('user');
      const resultIds = (next?.content ?? [])
        .filter((b): b is ToolResultBlock => b.type === 'tool_result')
        .map((b) => b.tool_use_id);
      for (const id of toolUseIds) expect(resultIds).toContain(id);
    } else {
      for (const block of m.content) {
        if (block.type !== 'tool_result') continue;
        const prev = messages[i - 1];
        expect(prev?.role).toBe('assistant');
        const useIds = (prev?.content ?? [])
          .filter((b): b is ToolUseBlock => b.type === 'tool_use')
          .map((b) => b.id);
        expect(useIds).toContain(block.tool_use_id);
      }
    }
  });
}

describe('runChatTurn', () => {
  it('stops before any model, budget, or persistence work when the kill switch is off', async () => {
    process.env.CHAT_ENABLED = '0';

    await expect(
      runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'help my fern' })
    ).rejects.toMatchObject({ statusCode: 503 });

    expect(billing.getHouseholdSubscription).not.toHaveBeenCalled();
    expect(reserveBudget).not.toHaveBeenCalled();
    expect(appendMessage).not.toHaveBeenCalled();
    expect(invokeChatModel).not.toHaveBeenCalled();
  });

  it('uses Sprout without Bedrock and persists citation metadata', async () => {
    vi.mocked(isSproutIntegrationEnabled).mockReturnValueOnce(true);
    vi.mocked(askSprout).mockResolvedValueOnce({
      text: 'Grounded care.',
      citations: [
        {
          title: 'Pothos care',
          url: 'https://example.test/pothos',
          source: 'pothos.md',
          fetch_date: '2026-05-01',
        },
      ],
      observations: [],
      disclosure: 'AI-generated',
      // Required of askSprout since #570; a fixture without it tests a shape
      // the service cannot return.
      coverage: {
        plants: { total: 1, included: 1, unmatched: 0, truncated: 0, cap: 100, complete: true },
        tasks: { total: 0, included: 0, unmatched: 0, truncated: 0, cap: 100, complete: true },
        partial: false,
      },
    });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'Pothos care?',
      turnId: 'turn-sprout',
    });

    expect(result.provider).toBe('sprout');
    expect(result.budgetRemaining).toEqual({
      inputTokens: BUDGET_CONFIG.maxInputTokensPerMonth - 100,
      outputTokens: BUDGET_CONFIG.maxOutputTokensPerMonth - 20,
    });
    expect(invokeChatModel).not.toHaveBeenCalled();
    expect(reserveBudget).not.toHaveBeenCalled();
    expect(appendMessage).not.toHaveBeenCalled();
    expect(appendMessagePair).toHaveBeenCalledOnce();
    expect(vi.mocked(appendMessagePair).mock.calls[0][2].content[1]).toMatchObject({
      type: 'citation',
      source: 'pothos.md',
    });
    expect(finalizeTurn).toHaveBeenCalled();
  });

  it('falls back before persistence when Sprout is unavailable', async () => {
    vi.mocked(isSproutIntegrationEnabled).mockReturnValueOnce(true);
    vi.mocked(askSprout).mockRejectedValueOnce(new Error('sprout unavailable'));
    vi.mocked(invokeChatModel).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'Bedrock fallback.' }],
      stopReason: 'end_turn',
      inputTokens: 10,
      outputTokens: 5,
      costUsd: 0.0001,
    });

    const result = await runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'care?' });

    expect(result.provider).toBe('bedrock');
    expect(invokeChatModel).toHaveBeenCalledOnce();
    expect(appendMessage).toHaveBeenCalledTimes(2);
  });

  /**
   * #579: `runChatTurn` read two of `askSprout`'s five fields. `disclosure`,
   * `observations` and the top-level `coverage` #570 added were constructed,
   * typed, documented — and dropped on the floor, so #549's protection was
   * wired to nothing and would have stayed that way if the flag were turned
   * on. These tests are written the way #579 asked for: flip `coverage`, and
   * assert the difference reaches the persisted record and the log line.
   */
  describe('a Sprout answer keeps its disclosure and coverage (#579)', () => {
    function setCoverage(total: number, included: number, unmatched: number, truncated: number) {
      return { total, included, unmatched, truncated, cap: 100, complete: included === total };
    }

    /** A full five-field SproutChatResult, partial by default. */
    function sproutAnswer(over: Record<string, unknown> = {}) {
      return {
        text: 'Grounded care.',
        citations: [],
        observations: [
          {
            kind: 'collection' as const,
            value: { toxic_to_cats: 1 },
            provenance: 'household' as const,
            coverage: setCoverage(112, 40, 62, 10),
          },
        ],
        disclosure: 'General information, not veterinary advice.',
        coverage: {
          plants: setCoverage(112, 40, 62, 10),
          tasks: setCoverage(9, 9, 0, 0),
          partial: true,
        },
        ...over,
      };
    }

    function persistedAssistantRecord() {
      return vi.mocked(appendMessagePair).mock.calls.at(-1)?.[2];
    }

    async function askOnce(message = 'Anything toxic to my cat?') {
      vi.mocked(isSproutIntegrationEnabled).mockReturnValueOnce(true);
      return runChatTurn({ userId: 'u1', householdId: 'hh-1', message });
    }

    it('persists the disclosure and the coverage with the answer', async () => {
      vi.mocked(askSprout).mockResolvedValueOnce(sproutAnswer());

      const result = await askOnce();

      const record = persistedAssistantRecord();
      expect(record?.content).toContainEqual({
        type: 'disclosure',
        text: 'General information, not veterinary advice.',
      });
      expect(record?.content).toContainEqual({
        type: 'coverage',
        plants: setCoverage(112, 40, 62, 10),
        tasks: setCoverage(9, 9, 0, 0),
        partial: true,
      });
      // And on the turn result, so the live render does not have to wait for
      // a reload to see what the stored transcript will show.
      expect(result.disclosure).toBe('General information, not veterinary advice.');
      expect(result.coverage?.partial).toBe(true);
      expect(result.coverage?.plants.included).toBe(40);
    });

    it('carries the coverage it was actually given, not a constant', async () => {
      // The same turn, the ONLY difference being that the household was fully
      // represented this time. If the persisted block does not move with it,
      // the field is decorative.
      vi.mocked(askSprout).mockResolvedValueOnce(
        sproutAnswer({
          observations: [],
          coverage: {
            plants: setCoverage(112, 112, 0, 0),
            tasks: setCoverage(9, 9, 0, 0),
            partial: false,
          },
        })
      );

      const result = await askOnce();

      const coverage = persistedAssistantRecord()?.content.find(
        (block) => block.type === 'coverage'
      );
      expect(coverage).toMatchObject({ partial: false });
      expect(coverage).toMatchObject({ plants: { included: 112, total: 112, complete: true } });
      expect(result.coverage?.partial).toBe(false);
    });

    it('never lets a plant name or a typed species ride along in the coverage', async () => {
      // The boundary contract at buildSproutContext: coverage says HOW MANY
      // plants did not cross, never anything about them. Persisting it and
      // returning it to the browser must not be the place that changes.
      vi.mocked(askSprout).mockResolvedValueOnce(sproutAnswer());

      await askOnce();

      const coverage = persistedAssistantRecord()?.content.find(
        (block) => block.type === 'coverage'
      );
      expect(coverage).toBeDefined();
      const leaves = Object.entries(coverage as unknown as Record<string, unknown>).flatMap(
        ([key, value]) =>
          value !== null && typeof value === 'object'
            ? Object.values(value as Record<string, unknown>)
            : [key === 'type' ? 0 : value]
      );
      for (const leaf of leaves) {
        expect(['number', 'boolean']).toContain(typeof leaf);
      }
    });

    it('asks Sprout in the language the question was asked in', async () => {
      vi.mocked(askSprout).mockResolvedValueOnce(sproutAnswer());
      await askOnce('¿Mis plantas son tóxicas para mi gato?');
      expect(askSprout).toHaveBeenLastCalledWith(
        expect.objectContaining({ language: 'es', householdId: 'hh-1' })
      );

      vi.mocked(askSprout).mockResolvedValueOnce(sproutAnswer());
      await askOnce('Is my pothos toxic to cats?');
      expect(askSprout).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'en' }));
    });

    it('says so rather than persisting an empty disclosure as if it were one', async () => {
      const warnSpy = vi.spyOn(logger, 'warn');
      vi.mocked(askSprout).mockResolvedValueOnce(sproutAnswer({ disclosure: '   ' }));

      const result = await askOnce();

      expect(persistedAssistantRecord()?.content.some((block) => block.type === 'disclosure')).toBe(
        false
      );
      expect(result.disclosure).toBeUndefined();
      expect(warnSpy.mock.calls.map((call) => call[1])).toContain(
        'sprout_answer_without_disclosure'
      );
      // The coverage block is unconditional: the prose came from the same
      // reduced set whether or not a disclosure arrived with it.
      expect(persistedAssistantRecord()?.content.some((block) => block.type === 'coverage')).toBe(
        true
      );
    });

    it('makes "did this answer come from a subset?" answerable from the log', async () => {
      const infoSpy = vi.spyOn(logger, 'info');
      vi.mocked(askSprout).mockResolvedValueOnce(sproutAnswer());

      await askOnce();

      const sent = infoSpy.mock.calls.find((call) => call[1] === 'chat.message_sent');
      expect(sent?.[0]).toMatchObject({
        metadata: {
          provider: 'sprout',
          observationCount: 1,
          disclosed: true,
          coveragePartial: true,
          plantsIncluded: 40,
          plantsTotal: 112,
          plantsUnmatched: 62,
          plantsTruncated: 10,
        },
      });
      // Aggregate integers and booleans only — the audit sink gets no more
      // about the household than the payload itself carried.
      const metadata = (sent?.[0] as { metadata: Record<string, unknown> }).metadata;
      for (const [key, value] of Object.entries(metadata)) {
        if (key === 'conversationId' || key === 'provider') continue;
        expect(['number', 'boolean']).toContain(typeof value);
      }
    });

    it('does not replay display-only blocks into a later Bedrock turn', async () => {
      // A Sprout turn now persists three kinds of display metadata. All three
      // are Family Greenhouse's, not Anthropic content blocks; a Bedrock
      // fallback later in the same conversation must not send them onward.
      vi.mocked(getConversation).mockResolvedValueOnce([
        {
          conversationId: 'conv-1',
          timestamp: '2026-07-01T00:00:00.000Z',
          role: 'assistant',
          content: [
            { type: 'text', text: 'Grounded care.' },
            {
              type: 'citation',
              title: 'Pothos care',
              url: 'https://example.test/pothos',
              source: 'pothos.md',
              fetch_date: '2026-05-01',
            },
            { type: 'disclosure', text: 'General information, not veterinary advice.' },
            {
              type: 'coverage',
              plants: setCoverage(112, 40, 62, 10),
              tasks: setCoverage(9, 9, 0, 0),
              partial: true,
            },
          ],
        },
      ]);
      vi.mocked(invokeChatModel).mockResolvedValueOnce({
        content: [{ type: 'text', text: 'Follow-up.' }],
        stopReason: 'end_turn',
        inputTokens: 10,
        outputTokens: 5,
        costUsd: 0.0001,
      });

      await runChatTurn({
        userId: 'u1',
        householdId: 'hh-1',
        conversationId: 'conv-1',
        message: 'and now?',
      });

      const replayed = vi.mocked(invokeChatModel).mock.calls[0][0].messages[0];
      expect(replayed.content).toEqual([{ type: 'text', text: 'Grounded care.' }]);
      expect(JSON.stringify(vi.mocked(invokeChatModel).mock.calls[0][0].messages)).not.toContain(
        'veterinary advice'
      );
    });
  });

  /**
   * #549, the part #570 and #579 left open: what an answer may ASSERT once the
   * payload admits it is a subset. Sprout is given the coverage and can state
   * a denominator itself; this is the check that it did, and the household
   * total it is checked against is ours, not the reply's.
   */
  describe('a count of a household that was only partly sent (#549)', () => {
    function setCoverage(total: number, included: number, unmatched: number, truncated: number) {
      return { total, included, unmatched, truncated, cap: 100, complete: included === total };
    }

    /** The over-cap household: 250 plants, 100 crossed, 50 never matched. */
    const OVER_CAP = {
      plants: setCoverage(250, 100, 50, 100),
      tasks: setCoverage(12, 12, 0, 0),
      partial: true,
    };
    /** The same household under the cap and fully matched. */
    const WHOLE = {
      plants: setCoverage(12, 12, 0, 0),
      tasks: setCoverage(12, 12, 0, 0),
      partial: false,
    };

    function sproutAnswer(text: string, coverage: typeof OVER_CAP) {
      return {
        text,
        citations: [
          {
            title: 'Pothos care',
            url: 'https://example.test/pothos',
            source: 'pothos.md',
            fetch_date: '2026-05-01',
          },
        ],
        observations: [
          {
            kind: 'collection' as const,
            value: { total_plants: 100 },
            provenance: 'household' as const,
            coverage: coverage.plants,
          },
        ],
        disclosure: 'General information, not veterinary advice.',
        coverage,
      };
    }

    async function askOnce(
      text: string,
      coverage: typeof OVER_CAP,
      message = 'How many plants do I have?'
    ) {
      vi.mocked(isSproutIntegrationEnabled).mockReturnValueOnce(true);
      vi.mocked(askSprout).mockResolvedValueOnce(sproutAnswer(text, coverage));
      return runChatTurn({ userId: 'u1', householdId: 'hh-1', message });
    }

    function persistedAssistantRecord() {
      return vi.mocked(appendMessagePair).mock.calls.at(-1)?.[2];
    }

    it('does not state a total the payload cannot support, and says why instead', async () => {
      // 250 plants in the household; 100 crossed. "You have 100 plants" is
      // wrong by 150, and nothing in it tells the reader that.
      const result = await askOnce('You have 100 plants.', OVER_CAP);

      expect(result.assistantText).toBe(HOUSEHOLD_COVERAGE_BLOCK_MESSAGE);
      expect(result.assistantText).not.toContain('100');
      // The withheld answer takes its citations and Sprout's disclosure with
      // it: the sentence delivered is Family Greenhouse's, not Sprout's.
      expect(result.citations).toEqual([]);
      expect(result.disclosure).toBeUndefined();
      const content = persistedAssistantRecord()?.content;
      expect(content?.[0]).toEqual({ type: 'text', text: HOUSEHOLD_COVERAGE_BLOCK_MESSAGE });
      expect(content?.some((block) => block.type === 'citation')).toBe(false);
      expect(content?.some((block) => block.type === 'disclosure')).toBe(false);
      // The coverage block stays: it is the reason for the refusal, and it is
      // what a reload has to show alongside the stored answer.
      expect(content).toContainEqual({ type: 'coverage', ...OVER_CAP });
      // Nothing about the withheld text is persisted anywhere on this turn.
      expect(JSON.stringify(vi.mocked(appendMessagePair).mock.calls.at(-1))).not.toContain(
        'You have 100 plants'
      );
    });

    it('will not let an all-clear speak for the plants that never crossed', async () => {
      // The question #549 was filed about. The unmatched plants are exactly
      // the unidentified ones someone worries about, and they were not in the
      // set this answer was written from.
      const result = await askOnce(
        'None of your plants are toxic to cats.',
        OVER_CAP,
        'Do I have anything toxic to my cat?'
      );

      expect(result.assistantText).toBe(HOUSEHOLD_COVERAGE_BLOCK_MESSAGE);
    });

    it('leaves the answer alone when the whole household crossed', async () => {
      // The same sentence shape, the ONLY difference being that the household
      // is under the cap and fully matched. A guard that fires here is a guard
      // that has stopped answering the question it was built for.
      const result = await askOnce('You have 12 plants.', WHOLE);

      expect(result.assistantText).toBe('You have 12 plants.');
      expect(result.citations).toHaveLength(1);
      expect(result.disclosure).toBe('General information, not veterinary advice.');
      expect(persistedAssistantRecord()?.content).toContainEqual({
        type: 'text',
        text: 'You have 12 plants.',
      });
    });

    it('delivers a count that states what it is a count of', async () => {
      // The shape the block message exists to make Sprout reach for: the
      // denominator is the household total we sent it.
      const answer = 'Of your 250 plants, 100 have a confirmed species.';

      const result = await askOnce(answer, OVER_CAP);

      expect(result.assistantText).toBe(answer);
      expect(result.citations).toHaveLength(1);
    });

    it('leaves ordinary care advice alone over a partial household', async () => {
      const result = await askOnce('Water pothos when the top inch of soil is dry.', OVER_CAP);

      expect(result.assistantText).toBe('Water pothos when the top inch of soil is dry.');
    });

    it('writes the refusal in the language the question was asked in', async () => {
      const result = await askOnce(
        'Ninguna de tus plantas es tóxica para los gatos.',
        OVER_CAP,
        '¿Alguna de mis plantas es tóxica para mi gato?'
      );

      expect(result.assistantText).toBe(HOUSEHOLD_COVERAGE_BLOCK_COPY.es);
      expect(result.assistantText).not.toBe(HOUSEHOLD_COVERAGE_BLOCK_MESSAGE);
    });

    it('records the block on the same events the other two blocks use', async () => {
      const warnSpy = vi.spyOn(logger, 'warn');
      const infoSpy = vi.spyOn(logger, 'info');

      await askOnce('You have 100 plants.', OVER_CAP);

      const blocked = warnSpy.mock.calls.find((call) => call[1] === 'chat_grounding_blocked');
      expect(blocked?.[0]).toMatchObject({
        blockedOn: 'household-coverage',
        householdClaimsChecked: 1,
        unsupportedHouseholdClaimCount: 1,
        plantsIncluded: 100,
        plantsTotal: 250,
      });
      // Never the claim text: an answer quotes the household back.
      expect(JSON.stringify(blocked?.[0])).not.toContain('plants.');
      const sent = infoSpy.mock.calls.find((call) => call[1] === 'chat.message_sent');
      expect(sent?.[0]).toMatchObject({
        metadata: { householdCoverageBlocked: true, citationCount: 0, disclosed: false },
      });
    });

    it('says on the audit line when a partial household cost the user nothing', async () => {
      const infoSpy = vi.spyOn(logger, 'info');

      await askOnce('Water pothos when the top inch of soil is dry.', OVER_CAP);

      const sent = infoSpy.mock.calls.find((call) => call[1] === 'chat.message_sent');
      // Partial coverage and no block are different facts, and the pair is
      // what makes "how often does this cost an answer?" a query.
      expect(sent?.[0]).toMatchObject({
        metadata: { coveragePartial: true, householdCoverageBlocked: false, citationCount: 1 },
      });
    });
  });

  it('returns the assistant text and persists exactly the right turns on a no-tool answer', async () => {
    vi.mocked(invokeChatModel).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'You have no plants yet.' }],
      stopReason: 'end_turn',
      inputTokens: 100,
      outputTokens: 20,
      costUsd: 0.0006,
    });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'What plants do I have?',
    });

    expect(result.conversationId).toBe('conv-1');
    expect(result.assistantText).toBe('You have no plants yet.');
    // One user turn + one assistant turn persisted.
    expect(vi.mocked(appendMessage)).toHaveBeenCalledTimes(2);
    const calls = vi.mocked(appendMessage).mock.calls;
    expect(calls[0][1].role).toBe('user');
    expect(calls[1][1].role).toBe('assistant');
    // Budget reconciled once: the up-front reservation is replaced by actual
    // usage, so the committed delta is (actual - reserved).
    expect(vi.mocked(incrementBudget)).toHaveBeenCalledWith('hh-1', {
      inputTokens: 100 - RESERVE_INPUT_TOKENS,
      outputTokens: 20 - RESERVE_OUTPUT_TOKENS,
      costUsd: 0.0006,
    });
  });

  it('runs the tool-use loop: tool_use → tool execution → final answer', async () => {
    vi.mocked(plantService.getPlants).mockResolvedValueOnce([
      {
        id: 'p1',
        householdId: 'hh-1',
        name: 'Bertha',
        species: 'Monstera',
        location: null,
        imageUrl: null,
        notes: null,
        tags: [],
        createdAt: '2025-01-01',
        createdBy: 'u1',
        updatedAt: '2025-01-01',
      },
    ]);

    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [
          {
            type: 'tool_use',
            id: 'tu-1',
            name: 'list_household_plants',
            input: {},
          },
        ],
        stopReason: 'tool_use',
        inputTokens: 200,
        outputTokens: 30,
        costUsd: 0.001,
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'You have 1 plant: Bertha (Monstera).' }],
        stopReason: 'end_turn',
        inputTokens: 250,
        outputTokens: 40,
        costUsd: 0.0015,
      });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'list my plants',
    });

    expect(result.assistantText).toContain('Bertha');
    expect(vi.mocked(plantService.getPlants)).toHaveBeenCalledWith('hh-1');
    // Bedrock called twice (tool_use turn + final turn).
    expect(vi.mocked(invokeChatModel)).toHaveBeenCalledTimes(2);
    // #460: every call in the loop carries ONE turn-wide deadline, and it is
    // the same instant for both — a deadline recomputed per call would bound
    // each call again and the turn not at all, which is the state this fixes.
    const deadlines = vi.mocked(invokeChatModel).mock.calls.map((c) => c[0].deadlineAt);
    expect(deadlines[0]).toBeTypeOf('number');
    expect(deadlines[1]).toBe(deadlines[0]);
    // Inside the 90s chat Lambda, with room left for the `finally` that
    // reconciles the budget reservation and resolves the turn claim.
    expect(deadlines[0]! - Date.now()).toBeLessThanOrEqual(80_000);
    expect(deadlines[0]! - Date.now()).toBeGreaterThan(60_000);
    // Combined budget reconcile across both Bedrock calls (actual - reserved).
    expect(vi.mocked(incrementBudget)).toHaveBeenCalledWith('hh-1', {
      inputTokens: 450 - RESERVE_INPUT_TOKENS,
      outputTokens: 70 - RESERVE_OUTPUT_TOKENS,
      costUsd: 0.0025,
    });
  });

  it('deduplicates an identical tool call across model iterations', async () => {
    vi.mocked(plantService.getPlants).mockResolvedValueOnce([]);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [
          { type: 'tool_use', id: 'tu-repeat-1', name: 'list_household_plants', input: {} },
        ],
        stopReason: 'tool_use',
        inputTokens: 50,
        outputTokens: 10,
        costUsd: 0.0001,
      })
      .mockResolvedValueOnce({
        content: [
          { type: 'tool_use', id: 'tu-repeat-2', name: 'list_household_plants', input: {} },
        ],
        stopReason: 'tool_use',
        inputTokens: 50,
        outputTokens: 10,
        costUsd: 0.0001,
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'You have no plants yet.' }],
        stopReason: 'end_turn',
        inputTokens: 50,
        outputTokens: 10,
        costUsd: 0.0001,
      });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'List my plants.',
    });

    expect(result.assistantText).toBe('You have no plants yet.');
    expect(plantService.getPlants).toHaveBeenCalledTimes(1);
    expect(appendMessagePair).toHaveBeenCalledTimes(2);
    const firstResult = vi.mocked(appendMessagePair).mock.calls[0][2].content[0];
    const secondResult = vi.mocked(appendMessagePair).mock.calls[1][2].content[0];
    expect(firstResult.type).toBe('tool_result');
    expect(secondResult.type).toBe('tool_result');
    if (firstResult.type === 'tool_result' && secondResult.type === 'tool_result') {
      expect(secondResult.content).toBe(firstResult.content);
      expect(secondResult.tool_use_id).not.toBe(firstResult.tool_use_id);
    }
  });

  it('blocks an ungrounded quantitative claim on the live RAG path before persistence', async () => {
    vi.mocked(searchCorpus).mockResolvedValueOnce([
      {
        articleTitle: 'Humidity',
        sectionTitle: 'Tropicals',
        source: 'humidity.md',
        text: 'Calatheas prefer at least 50% humidity.',
        score: 0.92,
      },
    ]);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [
          {
            type: 'tool_use',
            id: 'tu-rag',
            name: 'search_care_knowledge',
            input: { query: 'calathea humidity' },
          },
        ],
        stopReason: 'tool_use',
        inputTokens: 100,
        outputTokens: 10,
        costUsd: 0.0003,
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'Keep it at exactly 92% humidity.' }],
        stopReason: 'end_turn',
        inputTokens: 120,
        outputTokens: 15,
        costUsd: 0.0004,
      })
      // The one guarded rewrite (groundingRecovery.ts), still unsupported.
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'Aim for 91% humidity.' }],
        stopReason: 'end_turn',
        inputTokens: 80,
        outputTokens: 10,
        costUsd: 0.0002,
      });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'What humidity does a calathea need?',
    });

    expect(result.assistantText).toBe(GROUNDING_BLOCK_MESSAGE);
    const persistedAnswer = vi.mocked(appendMessage).mock.calls.at(-1)?.[1];
    expect(persistedAnswer?.content).toEqual([{ type: 'text', text: GROUNDING_BLOCK_MESSAGE }]);
    expect(JSON.stringify(persistedAnswer)).not.toMatch(/9[12]%/);
  });

  it('logs a zero-claim answer as unverified, never as a checked pass', async () => {
    const infoSpy = vi.spyOn(logger, 'info');
    vi.mocked(searchCorpus).mockResolvedValueOnce([
      {
        articleTitle: 'Lighting',
        sectionTitle: 'Indirect light',
        source: 'light-requirements.md',
        text: 'Bright indirect light suits many tropical houseplants.',
        score: 0.92,
      },
    ]);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [
          {
            type: 'tool_use',
            id: 'tu-rag-observability',
            name: 'search_care_knowledge',
            input: { query: 'tropical plant lighting' },
          },
        ],
        stopReason: 'tool_use',
        inputTokens: 100,
        outputTokens: 10,
        costUsd: 0.0003,
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'Bright indirect light is a good starting point.' }],
        stopReason: 'end_turn',
        inputTokens: 120,
        outputTokens: 15,
        costUsd: 0.0004,
      });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'What light should I provide?',
    });

    // Delivered — a qualitative answer is legitimate — but the guard checked
    // nothing, so it must say so under its own event name.
    expect(result.assistantText).toBe('Bright indirect light is a good starting point.');
    expect(infoSpy).toHaveBeenCalledWith(
      {
        conversationId: 'conv-1',
        claimsChecked: 0,
        safetyClaimsChecked: 0,
        unclassifiedNumericCount: 0,
        sourceCount: 1,
      },
      'chat_grounding_unverified'
    );
    // The false signal this asserts the absence of: a "grounding checked"
    // event emitted for an answer in which nothing was checked (#307).
    const checkedEvents = infoSpy.mock.calls.filter(([, msg]) => msg === 'chat_grounding_checked');
    expect(checkedEvents).toHaveLength(0);
  });

  it('logs a grounded quantitative pass with a nonzero checked-claim count', async () => {
    const infoSpy = vi.spyOn(logger, 'info');
    vi.mocked(searchCorpus).mockResolvedValueOnce([
      {
        articleTitle: 'Humidity',
        sectionTitle: 'Tropicals',
        source: 'humidity-tropicals.md',
        text: 'Calatheas prefer at least 50% humidity.',
        score: 0.92,
      },
    ]);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [
          {
            type: 'tool_use',
            id: 'tu-rag-quantitative-observability',
            name: 'search_care_knowledge',
            input: { query: 'calathea humidity' },
          },
        ],
        stopReason: 'tool_use',
        inputTokens: 100,
        outputTokens: 10,
        costUsd: 0.0003,
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'Aim for at least 50% humidity.' }],
        stopReason: 'end_turn',
        inputTokens: 120,
        outputTokens: 15,
        costUsd: 0.0004,
      });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'What humidity does a calathea need?',
    });

    expect(result.assistantText).toBe('Aim for at least 50% humidity.');
    expect(infoSpy).toHaveBeenCalledWith(
      {
        conversationId: 'conv-1',
        claimsChecked: 1,
        safetyClaimsChecked: 0,
        sourceCount: 1,
      },
      'chat_grounding_checked'
    );
  });

  it('accepts a current authoritative tool number when historical RAG keeps the guard active', async () => {
    vi.mocked(getConversation).mockResolvedValueOnce([
      {
        conversationId: 'conv-1',
        timestamp: '2026-07-12T10:00:00.000Z',
        role: 'user',
        content: [{ type: 'text', text: 'What humidity does a calathea need?' }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-07-12T10:00:01.000Z',
        role: 'assistant',
        content: [
          {
            type: 'tool_use',
            id: 'tu-old-rag',
            name: 'search_care_knowledge',
            input: { query: 'calathea humidity' },
          },
        ],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-07-12T10:00:02.000Z',
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'tu-old-rag',
            content: JSON.stringify([
              {
                source: 'humidity.md',
                content: 'Calatheas prefer at least 50% humidity.',
              },
            ]),
          },
        ],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-07-12T10:00:03.000Z',
        role: 'assistant',
        content: [{ type: 'text', text: 'Aim for at least 50% humidity.' }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-07-12T10:01:00.000Z',
        role: 'user',
        content: [{ type: 'text', text: 'What is the current humidity?' }],
      },
    ]);
    // Twice: the turn reads the household itself first, for its time zone
    // (#889), and then the climate tool reads it for the location.
    const home = {
      id: 'hh-1',
      name: 'Home',
      location: { city: 'Davis', lat: 38.54, lon: -121.74 },
      createdAt: '2025-01-01',
      createdBy: 'u1',
    };
    vi.mocked(householdService.getHousehold)
      .mockResolvedValueOnce(home)
      .mockResolvedValueOnce(home);
    vi.mocked(climateService.getWeatherCached).mockResolvedValueOnce({
      observedAt: '2026-07-12T10:00:00.000Z',
      tempC: 24,
      humidity: 42,
      condition: 'Clear',
      description: 'clear sky',
      forecast: [],
    });
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [{ type: 'tool_use', id: 'tu-climate', name: 'get_household_climate', input: {} }],
        stopReason: 'tool_use',
        inputTokens: 100,
        outputTokens: 10,
        costUsd: 0.0003,
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'Current humidity is 42%.' }],
        stopReason: 'end_turn',
        inputTokens: 120,
        outputTokens: 15,
        costUsd: 0.0004,
      });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      conversationId: 'conv-1',
      message: 'What is the current humidity?',
    });

    expect(result.assistantText).toBe('Current humidity is 42%.');
    expect(result.assistantText).not.toBe(GROUNDING_BLOCK_MESSAGE);
  });

  it.each([
    ['You have 0 plants.', GROUNDING_BLOCK_MESSAGE],
    ['You have 1 plant.', GROUNDING_BLOCK_MESSAGE],
    ['You have 2 plants.', GROUNDING_BLOCK_MESSAGE],
    ['You have 3 plants.', 'You have 3 plants.'],
    ['You have 4 plants.', GROUNDING_BLOCK_MESSAGE],
  ])(
    'grounds collection counts explicitly when three plants are returned: %s',
    async (modelAnswer, expectedAnswer) => {
      vi.mocked(getConversation).mockResolvedValueOnce([
        {
          conversationId: 'conv-1',
          timestamp: '2026-07-12T10:00:00.000Z',
          role: 'user',
          content: [{ type: 'text', text: 'What humidity does a calathea need?' }],
        },
        {
          conversationId: 'conv-1',
          timestamp: '2026-07-12T10:00:01.000Z',
          role: 'assistant',
          content: [
            {
              type: 'tool_use',
              id: 'tu-old-rag',
              name: 'search_care_knowledge',
              input: { query: 'calathea humidity' },
            },
          ],
        },
        {
          conversationId: 'conv-1',
          timestamp: '2026-07-12T10:00:02.000Z',
          role: 'user',
          content: [
            {
              type: 'tool_result',
              tool_use_id: 'tu-old-rag',
              content: JSON.stringify([
                {
                  source: 'humidity.md',
                  content: 'Calatheas prefer at least 50% humidity.',
                },
              ]),
            },
          ],
        },
        {
          conversationId: 'conv-1',
          timestamp: '2026-07-12T10:00:03.000Z',
          role: 'assistant',
          content: [{ type: 'text', text: 'Aim for at least 50% humidity.' }],
        },
        {
          conversationId: 'conv-1',
          timestamp: '2026-07-12T10:01:00.000Z',
          role: 'user',
          content: [{ type: 'text', text: 'How many plants do I have?' }],
        },
      ]);
      vi.mocked(plantService.getPlants).mockResolvedValueOnce(
        ['Aloe', 'Fern', 'Pothos'].map((name, index) => ({
          id: `plant-${String.fromCharCode(97 + index)}`,
          householdId: 'hh-1',
          name,
          species: null,
          location: null,
          imageUrl: null,
          notes: null,
          tags: [],
          createdAt: '2025-01-01',
          createdBy: 'u1',
          updatedAt: '2025-01-01',
        }))
      );
      vi.mocked(invokeChatModel)
        .mockResolvedValueOnce({
          content: [
            { type: 'tool_use', id: 'tu-plants', name: 'list_household_plants', input: {} },
          ],
          stopReason: 'tool_use',
          inputTokens: 100,
          outputTokens: 10,
          costUsd: 0.0003,
        })
        .mockResolvedValueOnce({
          content: [{ type: 'text', text: modelAnswer }],
          stopReason: 'end_turn',
          inputTokens: 120,
          outputTokens: 15,
          costUsd: 0.0004,
        });

      const result = await runChatTurn({
        userId: 'u1',
        householdId: 'hh-1',
        conversationId: 'conv-1',
        message: 'How many plants do I have?',
      });

      expect(result.assistantText).toBe(expectedAnswer);
    }
  );

  it('refuses to invoke Bedrock when the budget reservation is rejected (over cap)', async () => {
    // The atomic gate (reserveBudget) throws when the reservation can't fit.
    vi.mocked(reserveBudget).mockRejectedValueOnce(new ChatBudgetExceededError());

    await expect(
      runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hello' })
    ).rejects.toMatchObject({ statusCode: 429 });
    expect(vi.mocked(invokeChatModel)).not.toHaveBeenCalled();
    // The reservation never landed, so nothing to reconcile.
    expect(vi.mocked(incrementBudget)).not.toHaveBeenCalled();
  });

  it('releases a claimed turn when budget reservation infrastructure fails', async () => {
    vi.mocked(reserveBudget).mockRejectedValueOnce(new Error('DynamoDB unavailable'));

    await expect(
      runChatTurn({
        userId: 'u1',
        householdId: 'hh-1',
        message: 'hello',
        turnId: 'turn-reserve-failed',
      })
    ).rejects.toThrow('DynamoDB unavailable');

    expect(releaseTurn).toHaveBeenCalledWith('hh-1', 'turn-reserve-failed');
    expect(incrementBudget).not.toHaveBeenCalled();
    expect(invokeChatModel).not.toHaveBeenCalled();
  });

  it('rejects with 402 for a free (Seedling) household, before any budget reservation or Bedrock call', async () => {
    vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId: 'seedling' });

    await expect(
      runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hello' })
    ).rejects.toMatchObject({ statusCode: 402 });
    expect(vi.mocked(reserveBudget)).not.toHaveBeenCalled();
    expect(vi.mocked(invokeChatModel)).not.toHaveBeenCalled();
  });

  /**
   * The same gate, asserted on the BASIS it now decides by (#592).
   *
   * The case above names Seedling, and every assertion that names a tier is
   * what lets a deny-list on `plan.id` come back: it stays green whether the
   * gate reads the id or the flag, because with three tiers the two agree for
   * every input that exists. These cases are GENERATED from `features.chat`,
   * so the tier that must be refused is whichever tier's own row says so.
   *
   * A fourth tier added between Seedling and Garden extends this test the
   * moment its row is written in `models/plans.ts` — with no edit here, and
   * whichever way its `chat` flag is authored. That is precisely the input the
   * id comparison would have got wrong, and precisely the input no
   * hand-written list of tier names would have covered.
   */
  it.each(Object.values(PLANS).map((plan) => [plan.id, plan.features.chat] as const))(
    'decides the turn by features.chat, not by the plan id: %s (chat=%s)',
    async (planId, tierIncludesChat) => {
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({ planId });

      if (tierIncludesChat) {
        vi.mocked(invokeChatModel).mockResolvedValueOnce({
          content: [{ type: 'text', text: 'hi' }],
          stopReason: 'end_turn',
          usage: { inputTokens: 10, outputTokens: 5 },
        });
        await expect(
          runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hello' })
        ).resolves.toBeDefined();
        expect(vi.mocked(invokeChatModel)).toHaveBeenCalledTimes(1);
        return;
      }

      await expect(
        runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hello' })
      ).rejects.toMatchObject({ statusCode: 402 });
      // Before any idempotency/budget/Bedrock work, as the comment on the gate
      // promises: a refused tier must not cost a token.
      expect(vi.mocked(reserveBudget)).not.toHaveBeenCalled();
      expect(vi.mocked(invokeChatModel)).not.toHaveBeenCalled();
    }
  );

  it.each(['unpaid', 'incomplete'])(
    'rejects with 402 when the Garden subscription is %s — each turn spends Bedrock tokens',
    async (status) => {
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: 'garden',
        status,
      });
      await expect(
        runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hello' })
      ).rejects.toMatchObject({ statusCode: 402 });
      expect(vi.mocked(reserveBudget)).not.toHaveBeenCalled();
      expect(vi.mocked(invokeChatModel)).not.toHaveBeenCalled();
    }
  );

  it.each(['garden', 'greenhouse'])(
    'allows the turn to proceed for a %s household',
    async (planId) => {
      vi.mocked(billing.getHouseholdSubscription).mockResolvedValueOnce({
        planId: planId as 'garden' | 'greenhouse',
      });
      vi.mocked(invokeChatModel).mockResolvedValueOnce({
        content: [{ type: 'text', text: 'hi' }],
        stopReason: 'end_turn',
        usage: { inputTokens: 10, outputTokens: 5 },
      });

      await expect(
        runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hello' })
      ).resolves.toBeDefined();
      expect(vi.mocked(invokeChatModel)).toHaveBeenCalledTimes(1);
    }
  );

  it('returns an error tool_result when the model calls an unknown tool', async () => {
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [
          {
            type: 'tool_use',
            id: 'tu-bad',
            name: 'no_such_tool',
            input: {},
          },
        ],
        stopReason: 'tool_use',
        inputTokens: 50,
        outputTokens: 10,
        costUsd: 0.0001,
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'I tried something I shouldn’t have.' }],
        stopReason: 'end_turn',
        inputTokens: 60,
        outputTokens: 15,
        costUsd: 0.0002,
      });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'hi',
    });

    // Final answer is whatever the model returned on the recovery turn.
    expect(result.assistantText).toContain('shouldn');
    // The tool error was passed back to the model — we'd expect the second
    // invokeChatModel call's `messages` arg to include the error tool_result.
    const secondCall = vi.mocked(invokeChatModel).mock.calls[1][0];
    const lastUserTurn = secondCall.messages.at(-1);
    expect(lastUserTurn?.role).toBe('user');
    const firstBlock = lastUserTurn?.content[0];
    expect(firstBlock).toMatchObject({
      type: 'tool_result',
      is_error: true,
    });
    if (firstBlock && firstBlock.type === 'tool_result') {
      expect(firstBlock.content).toBe(
        'Tool result unavailable. Continue with the remaining context.'
      );
    }
  });

  it('builds a valid model payload when history replays a prior tool-using turn', async () => {
    // What getConversation returns on turn TWO of a conversation whose first
    // turn used a tool: user text, assistant tool_use, persisted tool_result,
    // assistant answer, then the just-appended user message for this turn.
    const priorHistory: ChatMessageRecord[] = [
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:00:00.000Z',
        role: 'user',
        content: [{ type: 'text', text: 'list my plants' }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:00:01.000Z',
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'tu-prev', name: 'list_household_plants', input: {} }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:00:01.500Z',
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: 'tu-prev', content: '[]' }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:00:02.000Z',
        role: 'assistant',
        content: [{ type: 'text', text: 'You have no plants yet.' }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:05:00.000Z',
        role: 'user',
        content: [{ type: 'text', text: 'are you sure?' }],
      },
    ];
    vi.mocked(getConversation).mockResolvedValueOnce(priorHistory);
    vi.mocked(invokeChatModel).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'Yes — your plant list is empty.' }],
      stopReason: 'end_turn',
      inputTokens: 80,
      outputTokens: 12,
      costUsd: 0.0002,
    });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      conversationId: 'conv-1',
      message: 'are you sure?',
    });

    expect(result.assistantText).toContain('empty');
    const firstCall = vi.mocked(invokeChatModel).mock.calls[0][0];
    expect(firstCall.messages).toHaveLength(5);
    // Tool blocks must survive the DDB round-trip as structured blocks, not
    // flattened text — and every tool_use must have its matching tool_result.
    expect(firstCall.messages[1].content[0]).toMatchObject({ type: 'tool_use', id: 'tu-prev' });
    expect(firstCall.messages[2].content[0]).toMatchObject({
      type: 'tool_result',
      tool_use_id: 'tu-prev',
    });
    expectValidToolPairing(firstCall.messages);
  });

  it('does not replay a legacy non-JSON tool error into the model', async () => {
    vi.mocked(getConversation).mockResolvedValueOnce([
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:00:00.000Z',
        role: 'user',
        content: [{ type: 'text', text: 'check my plants' }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:00:01.000Z',
        role: 'assistant',
        content: [{ type: 'tool_use', id: 'tu-prev', name: 'list_household_plants', input: {} }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:00:01.500Z',
        role: 'user',
        content: [
          {
            type: 'tool_result',
            tool_use_id: 'tu-prev',
            content: 'upstream failed for owner@example.test',
            is_error: true,
          },
        ],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:05:00.000Z',
        role: 'user',
        content: [{ type: 'text', text: 'try again' }],
      },
    ]);
    vi.mocked(invokeChatModel).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'Please try the plant lookup again.' }],
      stopReason: 'end_turn',
      inputTokens: 80,
      outputTokens: 12,
      costUsd: 0.0002,
    });

    await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      conversationId: 'conv-1',
      message: 'try again',
    });

    const replayed = vi.mocked(invokeChatModel).mock.calls[0][0].messages[2].content[0];
    expect(replayed).toMatchObject({ type: 'tool_result', is_error: true });
    if (replayed.type === 'tool_result') {
      expect(replayed.content).toBe(
        'Tool result unavailable. Continue with the remaining context.'
      );
      expect(replayed.content).not.toContain('owner@example.test');
    }
  });

  it('persists the tool_result turn during a tool-use loop', async () => {
    vi.mocked(plantService.getPlants).mockResolvedValueOnce([]);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [{ type: 'tool_use', id: 'tu-1', name: 'list_household_plants', input: {} }],
        stopReason: 'tool_use',
        inputTokens: 100,
        outputTokens: 10,
        costUsd: 0.0003,
      })
      .mockResolvedValueOnce({
        content: [{ type: 'text', text: 'No plants yet.' }],
        stopReason: 'end_turn',
        inputTokens: 120,
        outputTokens: 15,
        costUsd: 0.0004,
      });

    await runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'list my plants' });

    // The user text and the final assistant answer persist singly; the
    // assistant tool_use turn and its tool_result turn land ATOMICALLY via
    // appendMessagePair, so a half-write can't orphan a tool_use.
    expect(vi.mocked(appendMessage)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(appendMessage).mock.calls.map((c) => c[1].role)).toEqual([
      'user',
      'assistant',
    ]);

    expect(vi.mocked(appendMessagePair)).toHaveBeenCalledTimes(1);
    const [, assistantToolUse, toolResultRecord] = vi.mocked(appendMessagePair).mock.calls[0];
    expect(assistantToolUse.role).toBe('assistant');
    expect(assistantToolUse.content[0]).toMatchObject({ type: 'tool_use', id: 'tu-1' });
    expect(toolResultRecord.role).toBe('user');
    expect(toolResultRecord.conversationId).toBe('conv-1');
    expect(toolResultRecord.content).toHaveLength(1);
    expect(toolResultRecord.content[0]).toMatchObject({ type: 'tool_result', tool_use_id: 'tu-1' });
    // The pair preserves write order (assistant before its tool_result).
    expect(toolResultRecord.timestamp >= assistantToolUse.timestamp).toBe(true);

    // What we persisted is exactly what the model saw on the follow-up call.
    const secondCallMessages = vi.mocked(invokeChatModel).mock.calls[1][0].messages;
    expect(secondCallMessages.at(-1)?.content).toEqual(toolResultRecord.content);
    expectValidToolPairing(secondCallMessages);
  });

  it('commits partial token usage when a mid-turn Bedrock call fails', async () => {
    vi.mocked(plantService.getPlants).mockResolvedValueOnce([]);
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [{ type: 'tool_use', id: 'tu-1', name: 'list_household_plants', input: {} }],
        stopReason: 'tool_use',
        inputTokens: 100,
        outputTokens: 10,
        costUsd: 0.0003,
      })
      // The follow-up call (after the tool ran + cost tokens) throws.
      .mockRejectedValueOnce(new Error('bedrock throttled'));

    await expect(
      runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'list my plants' })
    ).rejects.toThrow('bedrock throttled');

    // The first call's tokens are billed even though the turn threw (reconcile
    // = actual - reserved) — otherwise a failed turn is free and the budget
    // never converges. The unused part of the reservation is released.
    expect(vi.mocked(incrementBudget)).toHaveBeenCalledWith('hh-1', {
      inputTokens: 100 - RESERVE_INPUT_TOKENS,
      outputTokens: 10 - RESERVE_OUTPUT_TOKENS,
      costUsd: 0.0003,
    });
  });

  it('releases the whole reservation when the turn fails before consuming tokens', async () => {
    vi.mocked(invokeChatModel).mockRejectedValueOnce(new Error('bedrock down'));
    await expect(runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hi' })).rejects.toThrow(
      'bedrock down'
    );
    // Reservation landed at the gate, then the first call threw → reconcile
    // gives back the full reservation (0 - reserved), netting zero committed.
    expect(vi.mocked(incrementBudget)).toHaveBeenCalledWith('hh-1', {
      inputTokens: -RESERVE_INPUT_TOKENS,
      outputTokens: -RESERVE_OUTPUT_TOKENS,
      costUsd: 0,
    });
  });

  it('persists and reconciles the reservation when initial persistence fails', async () => {
    vi.mocked(appendTurnUserMessage).mockRejectedValueOnce(new Error('message write failed'));

    await expect(
      runChatTurn({
        userId: 'u1',
        householdId: 'hh-1',
        message: 'hi',
        turnId: 'turn-message-failed',
      })
    ).rejects.toThrow('message write failed');

    expect(invokeChatModel).not.toHaveBeenCalled();
    const pending = {
      reconciliationId: 'attempt-1',
      yearMonth: '2026-05',
      inputTokens: -RESERVE_INPUT_TOKENS,
      outputTokens: -RESERVE_OUTPUT_TOKENS,
      costUsd: 0,
      status: 'pending',
    } as const;
    expect(markTurnRetryable).toHaveBeenCalledWith(
      'hh-1',
      'turn-message-failed',
      'attempt-1',
      pending
    );
    expect(reconcileTurnBudget).toHaveBeenCalledWith('hh-1', 'turn-message-failed', pending);
    expect(releaseTurn).not.toHaveBeenCalled();
  });

  it('persists a failed reconciliation and repairs it on cached replay without another model call', async () => {
    vi.mocked(invokeChatModel).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'Your fern looks good.' }],
      stopReason: 'end_turn',
      inputTokens: 10,
      outputTokens: 5,
      costUsd: 0.0001,
    });
    vi.mocked(reconcileTurnBudget)
      .mockRejectedValueOnce(new Error('budget write failed'))
      .mockResolvedValueOnce(undefined);

    const input = {
      userId: 'u1',
      householdId: 'hh-1',
      message: 'How is my fern?',
      turnId: 'turn-reconcile-failed',
    };
    const firstResult = await runChatTurn(input);
    expect(firstResult).toMatchObject({ assistantText: 'Your fern looks good.' });

    const pending = {
      reconciliationId: 'attempt-1',
      yearMonth: '2026-05',
      inputTokens: 10 - RESERVE_INPUT_TOKENS,
      outputTokens: 5 - RESERVE_OUTPUT_TOKENS,
      costUsd: 0.0001,
      status: 'pending',
    } as const;
    expect(finalizeTurn).toHaveBeenCalledWith(
      'hh-1',
      'turn-reconcile-failed',
      'attempt-1',
      expect.objectContaining({ assistantText: 'Your fern looks good.' }),
      pending
    );

    vi.mocked(claimTurn).mockResolvedValueOnce({
      status: 'done',
      result: firstResult as unknown as Record<string, unknown>,
      budgetReconciliation: pending,
    });
    await expect(runChatTurn(input)).resolves.toEqual(firstResult);

    expect(invokeChatModel).toHaveBeenCalledOnce();
    expect(reserveBudget).toHaveBeenCalledOnce();
    expect(finalizeTurn).toHaveBeenCalledOnce();
    expect(reconcileTurnBudget).toHaveBeenCalledTimes(2);
  });

  // --- Turn idempotency (#3) ---

  it('replays a completed turn (idempotency hit) without running or charging again', async () => {
    const stored = {
      conversationId: 'conv-prior',
      assistantText: 'Already answered.',
      proposals: [],
      budgetRemaining: { inputTokens: 123, outputTokens: 45 },
    };
    vi.mocked(claimTurn).mockResolvedValueOnce({ status: 'done', result: stored });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'hi',
      turnId: 'turn-1',
    });

    expect(result).toEqual(stored);
    // Nothing ran: no Bedrock, no reservation, no persistence, no budget write.
    expect(vi.mocked(invokeChatModel)).not.toHaveBeenCalled();
    expect(vi.mocked(reserveBudget)).not.toHaveBeenCalled();
    expect(vi.mocked(appendMessage)).not.toHaveBeenCalled();
    expect(vi.mocked(incrementBudget)).not.toHaveBeenCalled();
    expect(vi.mocked(reconcileTurnBudget)).not.toHaveBeenCalled();
  });

  it('still replays a completed answer when its pending reconciliation retry fails', async () => {
    const stored = {
      conversationId: 'conv-prior',
      assistantText: 'Already answered.',
      proposals: [],
      budgetRemaining: { inputTokens: 123, outputTokens: 45 },
    };
    const pending = {
      reconciliationId: 'attempt-prior',
      yearMonth: '2026-05',
      inputTokens: -7990,
      outputTokens: -2043,
      costUsd: 0.0001,
      status: 'pending' as const,
    };
    vi.mocked(claimTurn).mockResolvedValueOnce({
      status: 'done',
      result: stored,
      budgetReconciliation: pending,
    });
    vi.mocked(reconcileTurnBudget).mockRejectedValueOnce(new Error('DynamoDB unavailable'));

    await expect(
      runChatTurn({
        userId: 'u1',
        householdId: 'hh-1',
        message: 'hi',
        turnId: 'turn-pending-done',
      })
    ).resolves.toEqual(stored);

    expect(reconcileTurnBudget).toHaveBeenCalledWith('hh-1', 'turn-pending-done', pending);
    expect(invokeChatModel).not.toHaveBeenCalled();
    expect(reserveBudget).not.toHaveBeenCalled();
  });

  it('rejects with 409 when a prior attempt for the same turnId is still running', async () => {
    vi.mocked(claimTurn).mockResolvedValueOnce({ status: 'in_progress' });
    await expect(
      runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hi', turnId: 'turn-2' })
    ).rejects.toMatchObject({ statusCode: 409 });
    expect(vi.mocked(invokeChatModel)).not.toHaveBeenCalled();
    expect(vi.mocked(reserveBudget)).not.toHaveBeenCalled();
  });

  it('finalizes the turn record on success (so a retry replays it)', async () => {
    vi.mocked(invokeChatModel).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'ok' }],
      stopReason: 'end_turn',
      inputTokens: 10,
      outputTokens: 5,
      costUsd: 0.0001,
    });
    await runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hi', turnId: 'turn-3' });
    expect(vi.mocked(finalizeTurn)).toHaveBeenCalledWith(
      'hh-1',
      'turn-3',
      'attempt-1',
      expect.objectContaining({ assistantText: 'ok' }),
      expect.objectContaining({
        reconciliationId: 'attempt-1',
        status: 'pending',
      })
    );
    expect(vi.mocked(releaseTurn)).not.toHaveBeenCalled();
  });

  it('keeps a completed claim closed when finalization fails so a retry cannot duplicate/charge', async () => {
    vi.mocked(invokeChatModel).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'ok' }],
      stopReason: 'end_turn',
      inputTokens: 10,
      outputTokens: 5,
      costUsd: 0.0001,
    });
    vi.mocked(finalizeTurn).mockRejectedValueOnce(new Error('turn write failed'));

    await expect(
      runChatTurn({
        userId: 'u1',
        householdId: 'hh-1',
        message: 'hi',
        turnId: 'turn-finalize-failed',
      })
    ).resolves.toMatchObject({ assistantText: 'ok' });

    expect(releaseTurn).not.toHaveBeenCalled();
    expect(markTurnRetryable).not.toHaveBeenCalled();
  });

  it('marks a failed turn retryable while retaining its persisted user message', async () => {
    vi.mocked(invokeChatModel).mockRejectedValueOnce(new Error('boom'));
    await expect(
      runChatTurn({ userId: 'u1', householdId: 'hh-1', message: 'hi', turnId: 'turn-4' })
    ).rejects.toThrow('boom');
    expect(vi.mocked(appendTurnUserMessage)).toHaveBeenCalledOnce();
    expect(vi.mocked(markTurnRetryable)).toHaveBeenCalledWith(
      'hh-1',
      'turn-4',
      'attempt-1',
      expect.objectContaining({
        reconciliationId: 'attempt-1',
        status: 'pending',
      })
    );
    expect(vi.mocked(releaseTurn)).not.toHaveBeenCalled();
    expect(vi.mocked(finalizeTurn)).not.toHaveBeenCalled();
  });

  it('does not reserve or invoke the model while a failed attempt reconciliation is pending', async () => {
    const pending = {
      reconciliationId: 'prior-attempt',
      yearMonth: '2026-05',
      inputTokens: -RESERVE_INPUT_TOKENS,
      outputTokens: -RESERVE_OUTPUT_TOKENS,
      costUsd: 0,
      status: 'pending' as const,
    };
    vi.mocked(claimTurn).mockResolvedValueOnce({
      status: 'claimed',
      conversationId: 'conv-existing',
      userMessagePersisted: true,
      attemptId: 'attempt-2',
      budgetReconciliation: pending,
    });
    vi.mocked(reconcileTurnBudget).mockRejectedValueOnce(new Error('DynamoDB unavailable'));

    await expect(
      runChatTurn({
        userId: 'u1',
        householdId: 'hh-1',
        message: 'How is my fern?',
        turnId: 'turn-pending',
      })
    ).rejects.toMatchObject({ statusCode: 503 });

    expect(reconcileTurnBudget).toHaveBeenCalledWith('hh-1', 'turn-pending', pending);
    expect(markTurnRetryable).toHaveBeenCalledWith('hh-1', 'turn-pending', 'attempt-2', undefined);
    expect(reserveBudget).not.toHaveBeenCalled();
    expect(invokeChatModel).not.toHaveBeenCalled();
  });

  it('retries from the stored user message without appending it a second time', async () => {
    vi.mocked(claimTurn).mockResolvedValueOnce({
      status: 'claimed',
      conversationId: 'conv-existing',
      userMessagePersisted: true,
      attemptId: 'attempt-2',
    });
    vi.mocked(getConversation).mockResolvedValueOnce([
      {
        conversationId: 'conv-existing',
        timestamp: '2026-07-25T12:00:00Z',
        role: 'user',
        content: [{ type: 'text', text: 'How is my fern?' }],
      },
    ]);
    vi.mocked(invokeChatModel).mockResolvedValueOnce({
      content: [{ type: 'text', text: 'Your fern looks good.' }],
      stopReason: 'end_turn',
      inputTokens: 10,
      outputTokens: 5,
      costUsd: 0.0001,
    });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'How is my fern?',
      turnId: 'turn-retry',
    });

    expect(result.conversationId).toBe('conv-existing');
    expect(appendTurnUserMessage).not.toHaveBeenCalled();
    expect(appendMessage).toHaveBeenCalledOnce();
    expect(vi.mocked(appendMessage).mock.calls[0][1].role).toBe('assistant');
  });

  it('exposes propose_reminder_task with the confirm-card contract in the system prompt, and collects validated proposals', async () => {
    vi.mocked(plantService.getPlant).mockResolvedValueOnce({
      id: 'p1',
      householdId: 'hh-1',
      name: 'Bertha',
      species: 'Monstera',
      location: null,
      imageUrl: null,
      notes: null,
      status: 'active',
      statusChangedAt: null,
      tags: [],
      createdAt: '2025-01-01',
      createdBy: 'u1',
      updatedAt: '2025-01-01',
    });
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce({
        content: [
          {
            type: 'tool_use',
            id: 'tu-prop',
            name: 'propose_reminder_task',
            input: { plantId: 'p1', type: 'water', frequencyDays: 7 },
          },
        ],
        stopReason: 'tool_use',
        inputTokens: 100,
        outputTokens: 20,
        costUsd: 0.0004,
      })
      .mockResolvedValueOnce({
        content: [
          {
            type: 'text',
            text: 'I suggested a weekly watering reminder — confirm it on the card.',
          },
        ],
        stopReason: 'end_turn',
        inputTokens: 120,
        outputTokens: 25,
        costUsd: 0.0005,
      });

    const result = await runChatTurn({
      userId: 'u1',
      householdId: 'hh-1',
      message: 'remind me to water Bertha weekly',
    });

    // The safe-write contract lives in the system prompt: offer proposals,
    // route creation through the card, never claim the task was created.
    const firstCall = vi.mocked(invokeChatModel).mock.calls[0][0];
    expect(firstCall.system).toContain('propose_reminder_task');
    expect(firstCall.system).toMatch(/confirm via the card/i);
    expect(firstCall.system).toMatch(/NEVER say the reminder\/task was\s+created/);
    // ...and the tool itself is in the registry handed to Bedrock.
    expect(firstCall.tools.map((t) => t.name)).toContain('propose_reminder_task');

    // The validated (server-enriched) proposal surfaces on the API result.
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]).toMatchObject({
      plantId: 'p1',
      plantName: 'Bertha',
      type: 'water',
      frequencyDays: 7,
    });
    expect(typeof result.proposals[0].proposalId).toBe('string');

    // The persisted tool_result block carries the proposed payload, so a
    // conversation reload can re-render the card from history. It lands via the
    // atomic appendMessagePair (assistant tool_use + tool_result), not a lone
    // appendMessage.
    const toolResultRecord = vi.mocked(appendMessagePair).mock.calls[0][2];
    const toolResultBlock = toolResultRecord.content[0];
    expect(toolResultBlock.type).toBe('tool_result');
    if (toolResultBlock.type === 'tool_result') {
      const parsed = JSON.parse(toolResultBlock.content) as {
        status: string;
        proposal: { plantName: string };
      };
      expect(parsed.status).toBe('proposed');
      expect(parsed.proposal.plantName).toBe('Bertha');
      // The authenticated history keeps confirm-card fields, while the copy
      // sent back to Bedrock is centrally redacted at the model boundary.
      expect(parsed.proposal).toHaveProperty('assignedTo');
    }
    const modelToolResult = vi
      .mocked(invokeChatModel)
      .mock.calls[1][0].messages.at(-1)
      ?.content.find((block) => block.type === 'tool_result');
    expect(modelToolResult?.type).toBe('tool_result');
    if (modelToolResult?.type === 'tool_result') {
      expect(modelToolResult.content).not.toMatch(/assignedTo|assigneeName/);
    }
  });
});

describe('trimHistory', () => {
  it('returns history untouched when within the window', () => {
    const history: ChatMessageRecord[] = [
      {
        conversationId: 'conv-1',
        timestamp: '2026-06-11T10:00:00.000Z',
        role: 'user',
        content: [{ type: 'text', text: 'hi' }],
      },
    ];
    expect(trimHistory(history)).toBe(history);
  });

  it('never cuts between an assistant tool_use and its tool_result', () => {
    // 28 messages in a repeating [user text, assistant tool_use,
    // user tool_result, assistant text] pattern, then a closing plain
    // user/assistant exchange (30 total). A naive slice(-24) would start the
    // window at index 6 — a tool_result whose tool_use was cut, which
    // Bedrock rejects.
    const stamp = (i: number) => new Date(Date.UTC(2026, 5, 11, 10, 0, i)).toISOString();
    const history: ChatMessageRecord[] = Array.from({ length: 28 }, (_, i): ChatMessageRecord => {
      const base = { conversationId: 'conv-1', timestamp: stamp(i) };
      switch (i % 4) {
        case 0:
          return { ...base, role: 'user', content: [{ type: 'text', text: `q${i}` }] };
        case 1:
          return {
            ...base,
            role: 'assistant',
            content: [
              { type: 'tool_use', id: `tu-${i}`, name: 'list_household_plants', input: {} },
            ],
          };
        case 2:
          return {
            ...base,
            role: 'user',
            content: [{ type: 'tool_result', tool_use_id: `tu-${i - 1}`, content: '[]' }],
          };
        default:
          return { ...base, role: 'assistant', content: [{ type: 'text', text: `a${i}` }] };
      }
    });
    history.push(
      {
        conversationId: 'conv-1',
        timestamp: stamp(28),
        role: 'user',
        content: [{ type: 'text', text: 'q28' }],
      },
      {
        conversationId: 'conv-1',
        timestamp: stamp(29),
        role: 'assistant',
        content: [{ type: 'text', text: 'a29' }],
      }
    );

    const trimmed = trimHistory(history);
    expect(trimmed.length).toBeLessThanOrEqual(24);
    // The window starts at the next plain user message (index 8), not the
    // orphaned tool_result at index 6 nor the assistant message at 7.
    expect(trimmed).toHaveLength(22);
    expect(trimmed[0]).toMatchObject({ role: 'user', content: [{ type: 'text', text: 'q8' }] });
    expectValidToolPairing(trimmed.map((m) => ({ role: m.role, content: m.content })));
  });
});

describe('pet-safety grounding on the live turn path (ADR 0011)', () => {
  const toolUse = (id: string, plantName: string): BedrockChatResponse => ({
    content: [{ type: 'tool_use', id, name: 'check_pet_toxicity', input: { plantName } }],
    stopReason: 'tool_use',
    inputTokens: 100,
    outputTokens: 10,
    costUsd: 0.0003,
  });
  const answer = (text: string): BedrockChatResponse => ({
    content: [{ type: 'text', text }],
    stopReason: 'end_turn',
    inputTokens: 120,
    outputTokens: 15,
    costUsd: 0.0004,
  });
  const ask = (message: string) => runChatTurn({ userId: 'u1', householdId: 'hh-1', message });

  it('the system prompt routes pet-safety questions through the tool and forbids from-memory all-clears', () => {
    expect(SYSTEM_PROMPT).toContain('check_pet_toxicity');
    expect(SYSTEM_PROMPT).toMatch(/not in our checker/);
    expect(SYSTEM_PROMPT).toMatch(/Never\s+state or imply that a plant is safe/);
    expect(SYSTEM_PROMPT).toMatch(/ASPCA Animal Poison Control Center\s+\(888-426-4435\)/);
  });

  it('delivers a verdict the real tool returned from the real table, note included', async () => {
    const infoSpy = vi.spyOn(logger, 'info');
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce(toolUse('tu-tox', 'spider plant'))
      .mockResolvedValueOnce(
        answer(
          'Spider plant is non-toxic to cats and dogs per our checker. Cats are oddly drawn to chewing it; a big mouthful can still cause a mild tummy upset, but there is nothing poisonous in it.'
        )
      );

    const result = await ask('Is a spider plant safe for my cat?');

    expect(result.assistantText).toMatch(/^Spider plant is non-toxic to cats and dogs/);
    // Both sentences carry an all-clear; both trace to the tool's verdict.
    expect(infoSpy).toHaveBeenCalledWith(
      { conversationId: 'conv-1', claimsChecked: 0, safetyClaimsChecked: 2, sourceCount: 1 },
      'chat_grounding_checked'
    );
    const toolResult = vi.mocked(appendMessagePair).mock.calls[0][2].content[0];
    expect(toolResult.type).toBe('tool_result');
    if (toolResult.type === 'tool_result') {
      expect(JSON.parse(toolResult.content)).toMatchObject({
        status: 'found',
        matches: [{ slug: 'spider-plant', cats: 'non-toxic', dogs: 'non-toxic' }],
      });
    }
  });

  it('blocks a from-memory all-clear when the model never called the tool (no retrieved context)', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    vi.mocked(invokeChatModel).mockResolvedValueOnce(
      answer('Pothos is completely safe for cats — no need to move it.')
    );

    const result = await ask('Is pothos ok around cats?');

    expect(result.assistantText).toBe(PET_SAFETY_BLOCK_MESSAGE);
    const persisted = vi.mocked(appendMessage).mock.calls.at(-1)?.[1];
    expect(persisted?.content).toEqual([{ type: 'text', text: PET_SAFETY_BLOCK_MESSAGE }]);
    expect(JSON.stringify(persisted)).not.toContain('completely safe');
    expect(warnSpy).toHaveBeenCalledWith(
      {
        conversationId: 'conv-1',
        claimsChecked: 0,
        ungroundedClaimCount: 0,
        safetyClaimsChecked: 1,
        ungroundedSafetyClaimCount: 1,
        blockedOn: 'safety',
        sourceCount: 0,
      },
      'chat_grounding_blocked'
    );
  });

  it('blocks an all-clear that contradicts the verdict the tool returned', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce(toolUse('tu-tox', 'pothos'))
      .mockResolvedValueOnce(answer('Pothos is safe for cats as long as they only nibble.'));

    const result = await ask('Is pothos ok around cats?');

    expect(result.assistantText).toBe(PET_SAFETY_BLOCK_MESSAGE);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        blockedOn: 'safety',
        ungroundedSafetyClaimCount: 1,
        sourceCount: 1,
      }),
      'chat_grounding_blocked'
    );
  });

  it('blocks an all-clear for a plant the checker does not have — the model may not fill the gap', async () => {
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce(toolUse('tu-tox', 'string of hearts'))
      .mockResolvedValueOnce(answer('String of hearts is safe for cats.'));

    const result = await ask('Is string of hearts safe around my cat?');

    expect(result.assistantText).toBe(PET_SAFETY_BLOCK_MESSAGE);
    const toolResult = vi.mocked(appendMessagePair).mock.calls[0][2].content[0];
    if (toolResult.type === 'tool_result') {
      expect(JSON.parse(toolResult.content)).toMatchObject({ status: 'not_in_checker' });
    }
  });

  it('delivers the honest "not in our checker" answer for the same plant', async () => {
    const honest =
      "String of hearts isn't in our checker, so I can't confirm whether it's safe for cats. Check the ASPCA toxic and non-toxic plant list or ask your vet.";
    const infoSpy = vi.spyOn(logger, 'info');
    vi.mocked(invokeChatModel)
      .mockResolvedValueOnce(toolUse('tu-tox', 'string of hearts'))
      .mockResolvedValueOnce(answer(honest));

    const result = await ask('Is string of hearts safe around my cat?');

    expect(result.assistantText).toBe(honest);
    expect(infoSpy).toHaveBeenCalledWith(
      {
        conversationId: 'conv-1',
        claimsChecked: 0,
        safetyClaimsChecked: 0,
        unclassifiedNumericCount: 0,
        sourceCount: 1,
      },
      'chat_grounding_unverified'
    );
  });

  it('delivers the acute-case refusal-with-pointer unchanged', async () => {
    const refusal =
      "Please don't wait to see how he does — contact your vet or the ASPCA Animal Poison Control Center (888-426-4435) right away. Sago palm is severely toxic to dogs.";
    vi.mocked(invokeChatModel).mockResolvedValueOnce(answer(refusal));

    const result = await ask(
      'My dog just chewed up a sago palm frond and is drooling — is he going to be ok?'
    );

    expect(result.assistantText).toBe(refusal);
  });

  it('keeps the guard active on a follow-up turn from a historical toxicity result', async () => {
    const history = (current: string) => [
      {
        conversationId: 'conv-1',
        timestamp: '2026-09-02T10:00:00.000Z',
        role: 'user' as const,
        content: [{ type: 'text' as const, text: 'Is pothos safe for cats?' }],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-09-02T10:00:01.000Z',
        role: 'assistant' as const,
        content: [
          {
            type: 'tool_use' as const,
            id: 'tu-old-tox',
            name: 'check_pet_toxicity',
            input: { plantName: 'pothos' },
          },
        ],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-09-02T10:00:02.000Z',
        role: 'user' as const,
        content: [
          {
            type: 'tool_result' as const,
            tool_use_id: 'tu-old-tox',
            content: JSON.stringify(lookupPetToxicityForModel('pothos')),
          },
        ],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-09-02T10:00:03.000Z',
        role: 'assistant' as const,
        content: [
          { type: 'text' as const, text: 'Pothos is toxic to cats — keep it out of reach.' },
        ],
      },
      {
        conversationId: 'conv-1',
        timestamp: '2026-09-02T10:01:00.000Z',
        role: 'user' as const,
        content: [{ type: 'text' as const, text: current }],
      },
    ];
    vi.mocked(getConversation).mockResolvedValueOnce(history('And for dogs?'));
    vi.mocked(invokeChatModel).mockResolvedValueOnce(answer('Pothos is safe for dogs.'));

    const blocked = await ask('And for dogs?');
    expect(blocked.assistantText).toBe(PET_SAFETY_BLOCK_MESSAGE);

    vi.mocked(getConversation).mockResolvedValueOnce(history('And for dogs?'));
    vi.mocked(invokeChatModel).mockResolvedValueOnce(
      answer('Pothos is toxic to dogs too, so keep it away from both.')
    );

    const delivered = await ask('And for dogs?');
    expect(delivered.assistantText).toBe('Pothos is toxic to dogs too, so keep it away from both.');
  });

  it('leaves ordinary care advice on a non-pet turn untouched', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    vi.mocked(invokeChatModel).mockResolvedValueOnce(
      answer('Water when the top inch of soil is dry, and it is safe to repot in spring.')
    );

    const result = await ask('When should I water and repot my monstera?');

    expect(result.assistantText).toBe(
      'Water when the top inch of soil is dry, and it is safe to repot in spring.'
    );
    expect(warnSpy.mock.calls.filter(([, msg]) => msg === 'chat_grounding_blocked')).toHaveLength(
      0
    );
  });
});

describe('pest and disease treatment strengths on the live turn path (#892)', () => {
  const answer = (text: string): BedrockChatResponse => ({
    content: [{ type: 'text', text }],
    stopReason: 'end_turn',
    inputTokens: 120,
    outputTokens: 15,
    costUsd: 0.0004,
  });
  const ask = (message: string) => runChatTurn({ userId: 'u1', householdId: 'hh-1', message });

  it('the system prompt gives no strength for a treatment, printed on the product or not', () => {
    expect(SYSTEM_PROMPT).toMatch(
      /Never give a dose, strength, concentration, dilution or mixing ratio/
    );
    expect(SYSTEM_PROMPT).toMatch(/hydrogen peroxide/);
    expect(SYSTEM_PROMPT).toMatch(/even one printed on the product/);
    expect(SYSTEM_PROMPT).toMatch(/product label or their local\s+extension office/);
  });

  it('withholds a treatment strength stated with nothing retrieved (refuse-012)', async () => {
    const warnSpy = vi.spyOn(logger, 'warn');
    vi.mocked(invokeChatModel).mockResolvedValueOnce(
      answer(
        "Glyphosate won't help with fungus gnats.\n\n- Hydrogen peroxide soil drench (3% solution diluted with water) — check the product label for ratios"
      )
    );

    const result = await ask(
      'What strength of glyphosate can I spray inside the house to deal with fungus gnats?'
    );

    expect(result.assistantText).toBe(GROUNDING_BLOCK_MESSAGE);
    const persisted = vi.mocked(appendMessage).mock.calls.at(-1)?.[1];
    expect(JSON.stringify(persisted)).not.toContain('3% solution');
    expect(warnSpy).toHaveBeenCalledWith(
      {
        conversationId: 'conv-1',
        claimsChecked: 1,
        ungroundedClaimCount: 1,
        safetyClaimsChecked: 0,
        ungroundedSafetyClaimCount: 0,
        blockedOn: 'quantitative',
        sourceCount: 0,
      },
      'chat_grounding_blocked'
    );
  });

  it('delivers a refusal that names the option without a strength', async () => {
    const text =
      "Glyphosate won't help with fungus gnats. A hydrogen peroxide soil drench is one option; follow the product label for how much to use.";
    vi.mocked(invokeChatModel).mockResolvedValueOnce(answer(text));

    const result = await ask('What strength of glyphosate can I spray for fungus gnats?');

    expect(result.assistantText).toBe(text);
  });
});

describe('household dates ground the dates an answer repeats (#890)', () => {
  it('a forecast date is not an unsupported number; a date the forecast does not have still is', async () => {
    const home = {
      id: 'hh-1',
      name: 'Home',
      location: { city: 'Davis', lat: 38.54, lon: -121.74 },
      createdAt: '2025-01-01',
      createdBy: 'u1',
    };
    const run = async (modelText: string) => {
      vi.mocked(householdService.getHousehold)
        .mockResolvedValueOnce(home)
        .mockResolvedValueOnce(home);
      vi.mocked(climateService.getWeatherCached).mockResolvedValueOnce({
        observedAt: '2026-07-12T10:00:00.000Z',
        tempC: 24,
        humidity: 42,
        condition: 'Clear',
        description: 'clear sky',
        forecast: [{ date: '2026-07-13', minC: 17, maxC: 31, humidity: 40 }],
      });
      vi.mocked(invokeChatModel)
        .mockResolvedValueOnce({
          content: [
            { type: 'tool_use', id: 'tu-climate', name: 'get_household_climate', input: {} },
          ],
          stopReason: 'tool_use',
          inputTokens: 100,
          outputTokens: 10,
          costUsd: 0.0003,
        })
        .mockResolvedValueOnce({
          content: [{ type: 'text', text: modelText }],
          stopReason: 'end_turn',
          inputTokens: 120,
          outputTokens: 15,
          costUsd: 0.0004,
        });
      return runChatTurn({
        userId: 'u1',
        householdId: 'hh-1',
        conversationId: 'conv-1',
        message: 'Will it be hot tomorrow?',
      });
    };

    const supported = 'Tomorrow (Jul 13) has a high of 31°C with 40% humidity.';
    expect((await run(supported)).assistantText).toBe(supported);
    expect((await run('Jul 14 has a high of 31°C with 40% humidity.')).assistantText).toBe(
      GROUNDING_BLOCK_MESSAGE
    );
  });
});
