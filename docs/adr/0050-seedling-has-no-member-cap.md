# 0050 — The free plan has no member cap

**Status:** Proposed

**Date:** 2026-12-11

**Deciders:** Chelsea Kelly-Reif

**Related:** [ADR 0014](0014-plans-drawn-on-homes-and-hands.md) (the tiers are drawn on homes and
hands; this ADR takes "hands" out of the line between Seedling and Garden),
[ADR 0040](0040-seedling-cut-to-8-plants-and-2-people-with-grandfathering.md) (the cut to 8 plants
and 2 people; this ADR reverses the people half and keeps the plants half),
[ADR 0047](0047-an-invite-admits-a-limited-number-of-people-and-can-be-turned-off.md) (invite
limits, unchanged), `backend/src/models/plans.ts`.

## Context

ADR 0040 cut Seedling to 8 plants and 2 people seven weeks ago, so that "the charge lands at the
third hand". Its evidence was the product's own usage: three outside households, none near the
old caps, and no Stripe charge taken.

That decision looked only inward. On 2026-12-11 a first pass over the apps a household would
compare this one with found that sharing a household is free in several of them:

- Zarden's store listing says sharing a garden with a household is free on every plan.
- Planti's site says household members, plant sitters included, share access for free.
- Trellis's store listing says one purchase covers everyone in the household.
- Grove, launched 2026-11-25, is built around one shared list for family, roommates and helpers.

This was a read of store listings and product sites, not of those apps' behaviour or their
reviews, and it has not been repeated. It is enough to say what a prospective household is told
elsewhere: adding a third person costs nothing.

Family Greenhouse is a shared plant-care app. Its north-star metrics count active members per
household. A cap at two people charges for the thing the product exists to do, at the moment a
household is trying to do it, and it is the one limit a competitor's listing directly undercuts.

It has also earned nothing to lose. ADR 0040 records that no charge had been taken; nothing in
this repository says a household has since upgraded because of the member cap.

## Decision

1. **Seedling's member cap is `UNLIMITED`.** `PLANS.seedling.limits.members` in `plans.ts`.
   Members are now uncapped on every tier.
2. **The plant cap stays at 8**, with the ADR 0040 grandfathering of 20 for households created
   before `SEEDLING_LIMITS_CUT_AT`.
3. **Grandfathering restores the plant cap only.** `GRANDFATHERED_SEEDLING_CAPS` no longer carries
   `members: 3`. Left in, it would have held the households the rule protects to three people
   while every new household had none.
4. **Garden is sold on what it adds**: 200 plants, the Away Kit, plant tags, the household
   toolkit, Move Day, the care assistant and full analytics history. Public copy stops naming
   "unlimited members" as a reason to buy it.
5. **The public sentence is "one home, everyone in it and up to 8 plants"**, in English and
   Spanish, on every surface `check-plan-copy.mjs` covers. The gate no longer substitutes a member
   figure; it fails if Seedling's member cap is anything but `UNLIMITED`, because those sentences
   would then promise something the next join refuses.
6. **The cap machinery stays.** `householdService.addMember` still takes `maxMembers` and still
   enforces it in the join transaction; the handler hands it `null`. The 402 branch for a lost
   join is kept and no longer prints a number it does not have.
7. **The "household is full" help answer is rewritten** around what can still stop a join: the
   invite's own limits (ADR 0047).

## Consequences

- The Terms change in both languages, so their effective date is `UNRELEASED` until the release
  that ships this fills it (`check-terms-effective-date.mjs --fill`). The change only removes a
  limit, so no household is worse off under the new text.
- The App Store description changes (`store-assets/metadata/en-US.json`, `docs/APP-STORE.md`):
  it no longer says Garden "adds any number of people". The text in App Store Connect has to be
  pasted again by hand; a build in review keeps the old sentence until then.
- The bulb-guide sign-up sentences (`careCtaCopy.ts`) were owner-approved copy. They now end
  "Free for your whole home and 8 plants, no card." and need the owner's approval again.
- `member_cap` upgrade requests resolve to no plan from any tier, so the service answers
  "already included". The member-cap prompt on the Household page can no longer appear.
- A lapsed paid household falls back to Seedling's plant cap and loses the paid tools. It no
  longer stops taking members.
- Free households can grow without limit. A member row costs a DynamoDB write and, for a
  signed-in member, a Cognito monthly active user (about $0.0055 above the free tier, per
  ADR 0020). That cost is not bounded by plan any more. An invite link still admits five people
  and expires in seven days (ADR 0047), which bounds how fast a household grows, not how large.
- If the member cap ever returns, households above it keep everyone (ADR 0014: caps limit new
  growth only), and the copy gate will fail until every sentence is rewritten.

## What this does not settle

- Whether Garden converts without the member line. There is no conversion data in either
  direction; the first real measurement should decide whether the plant cap, the Away Kit or
  plant tags is the reason households pay.
- Whether 8 plants is the right free cap now that it is the only one.
