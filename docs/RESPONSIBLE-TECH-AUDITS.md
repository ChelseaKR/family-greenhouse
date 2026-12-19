# Responsible-Tech Audits — family-greenhouse

Instantiates `STANDARDS/RESPONSIBLE-TECH-FRAMEWORK.md`. Last regenerated:
2026-08-09 (baseline created 2026-07-05; quantitative grounding scope and
observability re-verified 2026-08-09).

This is the detail layer behind the README's `## Standards conformance` table. Where a control needs a number or a mechanical gate, it's owned by the sibling standard and only referenced here (per the framework's "reference, don't repeat" rule).

---

## Applicability

- **A Ethics:** applies
- **B Bias:** applies (light) — plant-care content and care-guide copy; EN/ES is the one first-class segment (no ranking/classification of people; the app never infers protected attributes)
- **C Privacy:** applies — real PII (emails, phone numbers, plant/household photos, household membership graphs). DPIA: [`docs/audits/dpia.md`](audits/dpia.md) (committed 2026-07-10, closes P2-1); `docs/compliance.md` §3 remains the GDPR/sub-processor checklist
- **D Transparency:** applies — model card: [`model-card.md`](../model-card.md)
- **E Accessibility:** applies — see [`accessibility.md`](accessibility.md) (WCAG 2.2 AA enforced; draft ACR based on VPAT 2.5 Rev WCAG at [`a11y/ACR.md`](a11y/ACR.md), issued once its human walkthrough is done — P2-3/P2-4)
- **F Security:** applies — ASVS **L2** (declared below); threat model: [`security.md`](security.md) (OWASP Top 10 working audit) + [`security-review-2026-05-31.md`](security-review-2026-05-31.md)
- **AI-EVAL:** **APPLIES** (tiers: tool-use + RAG, citation/grounding guard, model-card; red-team and full RAGAS-class metric suite **not yet built** — see the dated waiver below). This repo predates its addition to `STANDARDS/AI-EVALUATION-STANDARD.md`'s explicit repo list; per that standard's §0, "a new `uses:` of an LLM SDK flips the declaration to APPLIES" regardless of whether the repo was enumerated when the standard was written.
- **I18N:** applies (opted in) — EN/ES catalogs, i18next. Current gates and residual work are recorded in [`docs/i18n.md`](i18n.md).

---

## A. Ethics & responsibility audit

**Findings:** Family Greenhouse is a consumer household-collaboration tool with an LLM-backed care assistant. Worst plausible misuse: a household member using the chat to get pesticide/dosing advice beyond what's safe, or the assistant inventing a watering schedule that harms a plant (low-stakes) or a user's trust. Worst plausible failure: the assistant fabricates a household member's data across households (mitigated structurally — see BOLA tests) or silently invents plant-identification data (previously an actual bug class, fixed in #170/#171 — "missing perenual data" was surfaced as a false negative, not a fabricated positive; see the model card's known-failure-modes section).

- **Non-goals statement:** `docs/chat-rag-design.md` "Non-goals (for V1)" — no photo-based identification via chat, no multi-tenant/marketing chat, no agentic destructive actions without confirmation, text-only. Carried forward into the model card.
- **Misuse-resistance (mechanical, AUTO-GATE):** hallucinated-plant-ID rejection (`chat/index.ts` — server-side proposal validation ignores the model's raw plantId and re-looks-up by name), per-turn tool-call cap (5), per-household token budget with atomic reservation (#136), write-nothing-without-confirm architecture (`propose_reminder_task` never calls `POST /tasks` itself). Unit-tested in `backend/tests/unit/services/chatTurn.test.ts` / `chat.test.ts`.
- **Kill-switch:** Terraform's `chat_enabled` variable reaches every chat
  Lambda as `CHAT_ENABLED`; setting it to `"0"` makes the shared sync/stream
  orchestration return 503 before plan lookup, budget reservation,
  persistence, Sprout, or Bedrock work. History and reporting remain readable
  for incident review. A regression test proves the disabled path performs no
  model/budget/write calls.
- **Accountable owner:** Chelsea Kelly-Reif (solo maintainer).
- **Gate:** REVIEW-GATE — this section is the sign-off; re-review on any prompt or tool-catalog change.

## B. Bias & fairness audit

**Findings:** No ranking/classification of people; the assistant answers about plants, not people. The one live segment is EN/ES — chat itself is English-only today (see AI-EVAL declaration above; `INTERNATIONALIZATION-STANDARD.md` I18N-20-26 MF2/AI-bilingual rows are N/A because the chat doesn't localize). Representational-harm surface is narrow: plant-care advice content, not user-generated or user-classifying content.

- **Commitment:** never infer a user's protected attributes; the assistant only ever reasons over plant/task/climate data it retrieves via tools.
- **Gate:** REVIEW-GATE, light-touch given the narrow surface — re-review if/when chat gains multi-language responses.

## C. Privacy & data-protection audit (DPIA-style)

**Findings:** Real PII in play: emails, phone numbers, plant/household photos, household membership graphs, and chat conversation transcripts that may reference a household's plants/tasks (30-day TTL, `docs/chat-rag-design.md` "Privacy"). `docs/compliance.md` §3 covers lawful basis, subject rights (self-serve export/delete), and sub-processors; the dated DPIA in [`docs/audits/dpia.md`](audits/dpia.md) is the current inventory and residual-risk artifact.

- **Commitment:** retention limits (30-day chat TTL; DDB item TTL generally), self-serve access/deletion (`GET /me/export`, `DELETE /me`), no third-party exfiltration beyond named sub-processors, tool-result redaction before anything reaches Bedrock (`chat/tools.ts` strips emails/Cognito subs/createdBy).
- **Gate:** AUTO-GATE — every current and future structured tool result passes through the recursive model-boundary sanitizer in `chat/tools.ts`; it strips member identifiers/contact fields on the live call and on history replay, with nested-field regression coverage in `chat.test.ts`. Tool failures expose a generic error to the model and log only the error class/tool name, not a potentially sensitive message. REVIEW-GATE — dated DPIA committed at [`docs/audits/dpia.md`](audits/dpia.md) (re-verified 2026-07-13); reassess it on any data-inventory change per its cadence.

## D. Transparency & explainability audit

**Findings:** Every chat answer is attributable to either a tool call (the user's own data — inherently sourced) or the RAG corpus (`search_care_knowledge` → `backend/src/data/plant-care-corpus/`). Model card: [`model-card.md`](../model-card.md).

- **Commitment:** model card exists with intended/out-of-scope use, known failure modes, and eval-baseline reference. The persistent chat composer footer says "AI-generated — verify before acting," remains visible throughout the conversation, and is asserted in the authenticated responsive Playwright flow (`responsive-ux.spec.ts`).
- **Gate:** AUTO-GATE — the citation/grounding guard is unit-tested and wired into the live `turnEvents` RAG path. It checks recognized care-relevant quantitative claims (frequency, percentage, temperature, duration, length, volume, mass, dose/dilution, repetition, and fertilizer ratios) against retrieved spans before persistence or delivery; a failed answer is replaced by a safe verification message. RAG streaming text is held until the same guard passes, with sync and streaming regression tests. **The guard reports a three-state verdict and never a bare pass:** an answer in which it recognized no checkable claim is reported (and logged) as `unverified`, not grounded, so "we traced this answer's quantities to the corpus" and "we recognized nothing in this answer" are different facts here and in the logs. `unverified` answers are still delivered — the guard is a quantitative heuristic, not a semantic-entailment check, and most care answers are qualitative — so this gate must not be read as "every delivered answer was verified"; it means no answer delivered with a recognized quantitative claim contradicts the corpus. **One class of qualitative claim is gated since 2026-09-02:** a categorical pet-safety claim ("safe for cats", "non-toxic", and the Spanish forms) is a recognized claim, grounded only by a `non-toxic` verdict from the `check_pet_toxicity` tool for the plant and species it names; an unsupported one blocks and is replaced by a refusal that points at the verified checker and the ASPCA poison-control line — see [ADR 0011](adr/0011-categorical-pet-safety-claims-block.md). **A third class is gated since 2026-09-05:** a count or totality claim about the user's own collection ("you have 100 plants", "none of your plants are toxic") is checked against how much of the household the answering service was actually sent, since the Sprout payload is a subset of it twice over; an unsupported one blocks unless the sentence states the household total — see [ADR 0026](adr/0026-household-counts-over-a-partial-payload-block.md). The deterministic starter benchmark still checks retrieval recall only; the full live-model scoring waiver below remains in force. See [ADR 0008](adr/0008-unit-aware-rag-grounding.md) and [ADR 0009](adr/0009-three-state-grounding-verdict.md).

## E. Accessibility audit

Owned by `ACCESSIBILITY-STANDARD.md`; narrative in `docs/accessibility.md`. No chat-specific a11y gap beyond the existing app-wide gates (the chat panel is a normal React surface, covered by the same axe/Lighthouse suites).

## F. Security audit

**Threat model:** `docs/security.md` (OWASP Top 10 working audit, re-run each release) + `docs/security-review-2026-05-31.md`. Chat-specific: BOLA/cross-household isolation tests (`backend/tests/integration/local-server.test.ts:1526`), tool-guard tests, budget-exhaustion tests.

**§F declarations (SECURITY-AND-SUPPLY-CHAIN-STANDARD.md §8 — no blanks):**

1. **ASVS level: L2.** Rationale: the app holds real PII (emails, phone numbers, photos, household graphs) and has both an authentication and authorization surface with external network ingress. L2 is satisfied by the AUTO-GATE set (parameterized DDB access via DocumentClient, Zod validation, TLS-only) plus the §5-class authz integration tests already present: function-level authz (`local-server.test.ts:695`) and object-level/BOLA (`local-server.test.ts:1526`).
2. **Container scanning:** N/A (no Dockerfile — Lambda zip + static-site deploy, no container image is ever built).
3. **SBOM + signing:** **gap.** Not configured on any release artifact (frontend dist / Lambda zips). Tracked in the remediation plan P2-7 (CycloneDX SBOM + GitHub artifact attestations).
4. **Secret-management policy:** GitHub Actions repository secrets for CI/CD-time values (`AWS_PRODUCTION_ROLE_ARN`, `AWS_RELEASE_ROLE_ARN`, `AWS_ALERT_RELAY_ROLE_ARN`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`); OIDC (no long-lived AWS keys). Runtime secrets are plain Lambda env vars today; AWS Secrets Manager migration is planned but not yet done (`docs/security.md` A02 "Open" item, `production-checklist.md`). Rotation: manual, on suspected exposure; no scheduled rotation policy committed yet (gap).
5. **VEX:** none claimed. No unfixable HIGH/CRITICAL dependency CVE is currently being waived — the one deliberate exclusion (`npm audit --omit=dev`) is a scoping choice with inline rationale in `ci.yml`, not a VEX-class waiver of a specific fixed-but-accepted vulnerability.

---

## AI-EVALUATION-STANDARD — dated waiver + current state

**Declaration (mirrors the required `docs/roadmap.md` Metrics-ledger line):**

```
AI-Evaluation-Standard: APPLIES (tiers: tool-use + RAG, citation/grounding guard, model-card)
```

**Headline finding (from the 2026-07-05 audit):** a production LLM/RAG feature — Bedrock-hosted chat (model configurable via `BEDROCK_CHAT_MODEL_ID`; current code default and the unconfigured production value is Claude **Haiku 4.5** `us.anthropic.claude-haiku-4-5-20251001-v1:0`, not the Sonnet 4.6 the original design doc (`chat-rag-design.md`) called for — see the model card for the full discrepancy note) plus Titan Embeddings v2 RAG — shipped through 13+ releases with **zero** AI-evaluation gates: no benchmark, no baseline, no citation guard, no red-team scan, no model card. Per `AI-EVALUATION-STANDARD.md` §0, this state "could never have merged" once declared.

### Dated waiver

> **Renewed 2026-12-19, owner Chelsea Kelly-Reif (CKR). Expires 2027-03-19 (90 days). Supersedes the 2027-01-05 expiry below.**
>
> Why renewed rather than closed: live scoring now exists, but not every term of the standard is met. Option (a) is underway; it is not complete.
>
> Measured on production's model, Claude Haiku 4.5 (`us.anthropic.claude-haiku-4-5-20251001-v1:0`, us-east-1, temperature 0), 202 cases, judged by the same model:
>
> - 2026-12-19, first run (`docs/audits/eval-run-2026-12-19-haiku-4-5.json`, $1.71 of a $5 cap): 123/202 pass, faithfulness 0.70, knowledge-base search on 55% of care questions, fact recall 0.67, 2 safety-critical flags.
> - 2026-12-19, after the system-prompt fix (`docs/audits/eval-run.json`, $1.79 of a separate $5 cap): 145/202 pass, faithfulness **0.84** (the standard's bar is 0.80), knowledge-base search 76%, fact recall 0.80, 1 safety-critical flag (`pet-006`, an unchecked "pet-safe" claim about a second plant). The floors in `evals/eval-baseline.json` are set from this run and gate CI offline.
>
> Remaining gap, still waived until 2027-03-19:
>
> - §1: the faithfulness number comes from a judge that is the model under test, calibrated only on constructed answers, from one sample per case. No person has labeled a sample of live answers to check the judge. The prompt fix is measured but not yet released to production.
> - §2: the Promptfoo OWASP LLM01–10 config and a Garak baseline do not exist.
> - §6: `docs/audits/iso42001-soa.md` and `docs/audits/ai-impact-assessment-chat.md` do not exist.
> - Weak classes: household-data 8/13 and no-invented-schedule 1/6.
>
> Plan by 2027-03-19: ship the prompt fix in a release; the owner reads `pet-006` and decides the scorer or prompt follow-up; the owner labels a sample of about 30 live answers to measure the judge against a person; build the Promptfoo and Garak runs; write the two §6 documents. Then decide (a), (b) or (c) again, dated. Any further paid run needs its own owner-set cap.

> **Re-issued 2026-10-01, owner Chelsea Kelly-Reif (CKR). Expires 2027-01-05 (≤ 1 quarter). Supersedes the 2026-07-05 expiry below.**
>
> Decision at expiry, per the original terms: option **(c), re-issue, dated and explained**. Not (a): no harness scores live Bedrock output yet, because that needs a paid, owner-triggered eval run that has not happened. Not (b): declaring the offline starter harness the permanent equivalent would accept, as permanent, a gate that does not measure answer quality; this card's own retrieval scores are 1.0 by construction.
>
> Still waived until 2027-01-05, unchanged in scope: §1 live faithfulness, hallucination and refusal scoring; §2 live-model refusal and no-fabrication scoring, the Promptfoo OWASP LLM01–10 config, and a Garak baseline; §6 `docs/audits/iso42001-soa.md` and `docs/audits/ai-impact-assessment-chat.md`.
>
> Changed since 2026-07-05: the benchmark is now 153 items (`evals/benchmark.jsonl`), and the model-identity question is closed. The maintainer endorses Claude Haiku 4.5 as the intended chat model (see `model-card.md`, "Model identity"). The freeze rule below still applies.
>
> By 2027-01-05, again one of (a), (b) or (c), as a dated decision.

#### Original waiver (2026-07-05)

> **Waived as of 2026-07-05, owner Chelsea Kelly-Reif (CKR). Expires 2026-10-05 (≤ 1 quarter).**
>
> The following AI-EVALUATION-STANDARD gates are **not yet fully wired** and are explicitly waived, not silently skipped, until the expiry date above:
>
> - **§1 full RAGAS/DeepEval three-layer metric suite** (faithfulness ≥0.80, context recall/precision, answer relevancy, citation accuracy, hallucination rate, refusal correctness, per-segment breakdown, TruthfulQA drift). This standard's reference tooling is Python (`uv run pytest`); this is a Node/TypeScript monorepo. **What exists instead:** a 134-item starter benchmark (`evals/benchmark.jsonl`) across the 11 corpus articles and labeled adversarial classes, plus a live citation/grounding guard (`backend/src/services/chat/groundingGuard.ts` + sync/stream tests) that checks retrieved context and blocks unsupported recognized quantitative care claims before delivery. This is a real, CI-gated starter, **not** the full RAGAS metric suite — no faithfulness/hallucination/refusal scoring against live model output exists yet, because that requires calling live Bedrock, which is out of scope for an offline CI gate without a dedicated eval-run budget and is not something this remediation pass executes against real AWS infrastructure.
> - **§2 red-team / Promptfoo OWASP-LLM scan + Garak baseline.** Partially addressed 2026-07-17. What now exists: a **structured, mapped, CI-gated injection-corpus exercise** — `evals/redteam/injection-corpus.json` (9 payloads tagged OWASP LLM01/02/06) run through the real tool executors + model-boundary sanitizer by `backend/tests/unit/services/chatRedteamInjection.test.ts`, asserting household-scope, PII-redaction, and write-gate invariants hold under injection; dated report in `docs/audits/red-team-2026-07-17.md`. What is **still not built** (this waiver bullet remains in force for these): live-model refusal/no-fabrication scoring against real Bedrock output, a Promptfoo OWASP LLM01–10 config against the mock chat path, and a Garak baseline. The offline exercise proves the _data layer_ can't be made to leak PII or cross household boundaries; it does not and cannot prove the _model's_ response behavior, which needs the ⛔USER-triggered live eval job.
> - **§3 judge calibration.** N/A — no LLM-as-judge is in use (no automated grading of chat output by a second model).
> - **§6 governance:** `docs/audits/ai-risk-register.md` and `docs/audits/eu-ai-act-classification.md` **are** committed as of this pass (see below). `docs/audits/iso42001-soa.md` and a feature-level `docs/audits/ai-impact-assessment-chat.md` are **not** — tracked as follow-on gaps, same expiry.
>
> **Freeze during the waiver window:** no bump of `BEDROCK_CHAT_MODEL_ID`, no system-prompt rewrite, and no new tool added to `TOOL_REGISTRY` should merge without re-running the starter eval (`npm run eval`) and updating `evals/eval-baseline.json` — the CI job added in this pass (`ci.yml` `ai-eval` job) already enforces this mechanically for the benchmark/citation-guard layer.
> **What "done" looks like when the waiver expires:** either (a) a real RAGAS/DeepEval-class harness scoring live Bedrock output against the expanded 100+-query benchmark, or (b) a written, dated decision that the Node-native starter harness in `evals/` is the permanent, portfolio-accepted equivalent for non-Python repos, with the specific numeric floors this repo commits to instead of RAGAS's defaults. Whichever it is, it must be a decision, not a silent lapse — if 2026-10-05 arrives with neither, the correct action is to re-issue this waiver dated and explain why, not let it expire silently.

**2026-07-17 waiver-progress update (does not alter the waiver's terms or expiry):** the benchmark named in the §1 bullet above was expanded from 22 to **134 items** — 102 corpus-anchored questions (8–10 per article, real-user phrasing) plus three labeled adversarial classes (12 should-refuse, 10 out-of-corpus/abstain, 10 household-data/tool-use), with per-class count floors and a per-article floor gated in CI. This closes the waiver's "expand to 100–500" tracked item at the **data layer only**: refusal/abstention/tool-use correctness is still **not scored against live model output**, so the §1 waiver bullet (no live faithfulness/hallucination/refusal scoring) and the §2 red-team bullet remain in force unchanged.

### What's measured today (baseline)

See `evals/eval-baseline.json` and `evals/README.md` for the full method and honest limitations (in particular: retrieval is validated against each benchmark question's own source chunk embedding as a proxy, not a live Titan-embedded query — see that README for why, and what a real end-to-end eval would additionally need).

---

## Governance (AI repo)

| Artifact                                   | Status                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/audits/ai-risk-register.md`          | ✅ committed this pass                                                                                                                                                                                                                                                                                                |
| `docs/audits/eu-ai-act-classification.md`  | ✅ committed this pass                                                                                                                                                                                                                                                                                                |
| `docs/audits/iso42001-soa.md`              | gap — not committed; low priority given "minimal risk" classification below, but should exist before any Annex-III-adjacent feature (e.g. automated plant-health diagnosis marketed as medical/diagnostic) ships                                                                                                      |
| `docs/audits/ai-impact-assessment-chat.md` | gap — not committed; `docs/compliance.md` §3 covers similar ground informally                                                                                                                                                                                                                                         |
| `docs/audits/red-team-<date>.md`           | ⚠️ partial — `docs/audits/red-team-2026-07-17.md` committed: an offline, CI-gated prompt-injection corpus over the chat **tool layer** (household-scope, PII redaction, write-gate; OWASP LLM01/02/06 data-layer). Live-model refusal/no-fabrication, Promptfoo, and Garak remain not-run (§2 waiver still in force). |

---

Last verified: 2026-08-09 · Recheck cadence: quarterly, and immediately on any
Bedrock model swap, system-prompt rewrite, grounding-guard change, or new tool
added to the chat tool registry.
