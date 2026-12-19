# 0052 — Read-only API keys come with Garden; keys that can change tasks stay with Greenhouse

**Status:** Proposed

**Date:** 2026-12-11

**Deciders:** Chelsea Kelly-Reif

**Related:** [ADR 0014](0014-plans-drawn-on-homes-and-hands.md) (what each tier is for),
[ADR 0042](0042-garden-repriced-to-2-99-with-identification-sold-only-by-the-pack.md) (Garden's
price), [`docs/public-api.md`](../public-api.md), `backend/src/models/plans.ts`,
`backend/src/handlers/apiKeys/handler.ts`, `backend/src/middleware/apiKey.ts`.

## Context

Issuing and using an API key was a Greenhouse feature, at $9.99 a month. The public API's main
use is a household reading its own data into something else: a dashboard, a script, Home
Assistant. A Home Assistant integration now lives in `integrations/home-assistant/`, and the only
households that can use it are the ones already on the top tier.

A read-only key costs nothing extra to serve. The rate limits (60 requests a minute per key and
route, 120 per IP) and the per-request plan and membership checks are the same for every key.

No customer asked for this. It is a guess that a household which wants its plants on a dashboard
will pay $2.99 and would not pay $9.99. Nothing measures that guess yet, and the audience for it
is small.

## Decision

1. **A new plan flag, `apiKeysRead`,** is true on Garden and Greenhouse. It gates issuing and
   using a key whose scopes are all `read:*`.
2. **`apiKeys` keeps its name and narrows to write access.** It stays true only on Greenhouse and
   now gates issuing a key with a `write:*` scope, and using one on a write route. The name is
   kept because the client and the published catalog read it by name.
3. **Issuing** (`POST /api-keys`): no `apiKeysRead` answers 402 naming Garden and Greenhouse; a
   requested write scope without `apiKeys` answers 402 naming Greenhouse. Omitted scopes mean
   every read scope, as before, so an unspecified key is a read-only key.
4. **Using a key**: no `apiKeysRead` answers 403, as a downgrade did before. The middleware
   records whether the household's entitled plan includes write access, and `requireApiScope`
   refuses a `write:*` route without it, even when the key holds the scope. It fails closed.
5. **A key keeps the scopes it was issued with.** A Greenhouse household that moves to Garden
   keeps reading with the same key. Its write scope stops working and works again on upgrade.
   Nothing is revoked or rewritten.
6. **An upgrade request for "API keys" names Garden.** The settings page shows the write scope
   to a Garden household, disabled, with a line saying it comes with Greenhouse.

## Consequences

- The Terms change in both languages (the sentence on what a move to the free plan turns off),
  so the effective date stays `UNRELEASED` until a release fills it.
- The pricing grid gains a Garden row, "Read-only API keys for dashboards and Home Assistant",
  and the Greenhouse row becomes "API keys that can complete tasks".
- The in-app purchase description for Greenhouse still says "API keys". That is still true, and
  it was left alone because that text is part of what App Review reads.
- A Greenhouse household that lapses to Garden used to lose all API access and now keeps reads.
- Every Garden household can now create credentials that read the household's plants, tasks and
  activity. The existing controls apply unchanged: admin-only issuing, scrypt-hashed storage, the
  audit log entry, revocation when the issuing member leaves.
- The Home Assistant integration's setup text says keys need Greenhouse. It has to be updated in
  the same release, or it sends Garden households away.

## What this does not settle

- Whether anyone on Garden wants an API key.
- Whether write access should ever come down a tier. It was left on Greenhouse because a write
  key changes the household's schedule.
