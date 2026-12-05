# Verified-account search: keys, metering, limits, and index (v1)

Checked: December 4, 2026, against `origin/main` at `d3470d4`. Issue #292 (part of #242). Follows PR #390 (merged), which built the routes. Docs only: nothing here changes code.

## Decisions needed (summary)

| # | Decision | Suggested default |
| --- | --- | --- |
| S1 | Key kind for search | Any key kind stays allowed (Free keeps search). Add a per-license window. Accept that a leaked Free website key can still search within its limits. |
| S2 | Plans | Keyed, all plans (issue default), with S1 limits. |
| S3 | Metering | Add a `search` meter, shown in usage. Not billed separately yet. Counts toward the plan window as today. |
| S4 | Price | No separate price now. Revisit when the meter shows real volume. |
| S5 | Per-key limit | Keep 30 per 60 seconds. |
| S6 | Per-license limit | 60 per 60 seconds on Free and Plus (Free stays held to its 1,000 per day plan window), 300 per 60 seconds on Business. |
| S7 | Per-IP limit on keyed search | Add a per-IP window for website keys only, 30 per 60 seconds. Server keys have none. |
| S8 | Cross-service lookups (no `service`) | Keep, but each tried platform counts as one unit against S6. |
| S9 | Index migration | Ship `0047_claims_search_idx.sql` together with the query rewrite in section 6, after `EXPLAIN` on staging. |
| S10 | Hidden claims leave search immediately? | Yes (already true once the indexer reads the record). Document that the repo copy stays public. |
| S11 | Showing who owns an account | Accept: it is the feature, and the data is already public in repos. |

## 1. The question

PR #390 shipped `GET /verified-accounts/services` and `GET /profiles/search/by-verified-account` with these defaults: an API key in the `x-api-key` header, any plan, any key kind, 30 searches per 60 seconds per key, exact match, ten results per page, attested and non-hidden claims only. Its "For the owner" notes left four decisions: website key versus server key, metering, abuse limits, and an index. This document lays them out.

## 2. Current state in the code

| What | Where (on `origin/main`) |
| --- | --- |
| Routes | `apps/delivery/src/routes/verified-accounts.ts` |
| Page size 10, pages 1 to 100, 30 per 60 seconds per key | `verified-accounts.ts:11-16` |
| Key must be in the `x-api-key` header; `?token=` is refused | `verified-accounts.ts:57` |
| Search bucket is a hash of the key (per key, not per license) | `verified-accounts.ts:60-61` |
| A name without `service` is normalized for every platform it fits (up to 11) | `verified-accounts.ts:24-37`, platform list `packages/core/src/verification/claims.ts:12` |
| Per result: identity resolve, repo active, visibility, profile record read, verified-accounts query | `verified-accounts.ts:93-99` |
| SQL with a `CASE` inside the join condition | `apps/delivery/src/pg-store.ts:155-177` |
| `entitle()` runs first, so every search also counts toward the plan window | `apps/delivery/src/context.ts:47-61`, `apps/delivery/src/entitlement.ts:56-63` |
| A website (publishable) key in the `x-api-key` header skips the domain check | `apps/delivery/src/entitlement.ts:46` |
| Free plan: 1 key, website key only; server keys need a paid plan | `apps/web/lib/keys.ts:43`, `packages/core/src/tiers.ts:50-55` |
| Keys per plan: Free 1, Plus 5, Business 25 | `packages/core/src/tiers.ts:52`, `:58`, `:64` |
| Plan windows: Free 1,000 per day (blocked), Plus 50,000 and Business 1,000,000 per month (metered overage, not blocked) | `packages/core/src/tiers.ts:53`, `:59`, `:65`; admin defaults `packages/core/src/settings.ts:45-48` |
| Meters: `origin_resolution`, `transform`, `profile_json`. Search writes none | `apps/delivery/src/usage.ts:4` |
| Meter names are fixed by `CHECK` constraints | `db/migrations/0001_init.sql:123` (`usage_counters`), `db/migrations/0024_usage_daily.sql` (`usage_daily`) |
| `claims` table: PK `(did, rkey)`, `platform`, `uri`, `record jsonb`, no other index | `db/migrations/0001_init.sql:49-57` |
| Latest-attestation lookup index | `db/migrations/0004_verification.sql` (`attestations_claim_created_idx`) |
| Migration runner: one transaction per file | `tools/migrate/src/index.ts:12-33` |
| Highest migration: `0046_site_settings.sql` (0034 is an unused gap) | `db/migrations/` |
| API docs for search | `docs/api/verified-account-search-v1.md` |

### What is public already

Claim records live in each person's repo, and atproto repository contents are public ([atproto repository spec](https://atproto.com/specs/repository)). Attestations go to the service repo only when `SERVICE_REPO_DID` and `SERVICE_APP_PASSWORD` are set; otherwise a local writer is used (`packages/core/src/verification/attestation.ts:79-84`, called from `apps/web/lib/verification-service.ts:19-37`). Whether production has these set is **Unknown** here (I did not read deploy secrets). If it does, anyone who reads the service repo plus the claim records can rebuild the full reverse index (account to DID) without our API, including claims marked `hidden`, because `hidden` only tells our surfaces to omit the claim. Even without it, the claim records alone list every account a person claimed, verified or not. Search therefore adds convenience and our server-side rules (hidden profiles, visibility rules, section switches, plan cap) on top of data that is public. Rate limits protect our cost and slow casual scraping. They do not make the data secret.

## 3. Key kind (S1, S2)

The issue default was "keyed, all plans". Free accounts can only hold a website key (`keys.ts:43`). A website key is meant to be embedded in pages, so it is public by design, and sending it in the header skips the domain check (`entitlement.ts:46`). Anyone who copies a Free website key from a page can search from anywhere until the key's windows run out.

### Option 1A: Any key kind (current)

- Privacy and abuse: a leaked website key gives 30 searches per minute, capped by the Free plan's 1,000 per day. A paid website key is capped only by 30 per minute per key, because paid overage is metered, not blocked.
- Cost: low per call, but see the arithmetic in section 5.
- Effort: none.
- Reversibility: full.

### Option 1B: Server key required (`secret_key_required`)

- Privacy and abuse: removes the leaked-website-key path.
- Plans: Free cannot create server keys, so this makes search paid-only. That contradicts the issue default.
- Effort: small (one check, docs, tests). The error code already exists (`apps/delivery/src/errors.ts:9`).
- Reversibility: full, but loosening later is easier than tightening.

### Option 1C: Any key kind, plus per-license and per-IP windows (recommended)

- Keep Free access. Add a per-license bucket (section 5) so extra keys do not multiply capacity, and a per-IP bucket for website keys so one copied key is slowed per machine.
- Residual risk, accepted under this option: a copied Free website key still allows up to 1,000 searches per day for its license (the Free plan window), spread across IPs. Only 1B removes that path.
- Effort: small (one more limiter call).
- Reversibility: full. Limits live in code today and could move to `site_settings` later.

### Option 1D: Allow server keys always, allow website keys only from their listed domains

- Requires a domain list, which Free keys cannot have (`domainRestrictions: false`, `tiers.ts:52`). So it collapses to 1B for Free.

## 4. Metering and pricing (S3, S4)

Today a search counts toward the plan window through `entitle()` but writes no usage meter, so it is invisible on the usage page and in `GET /usage`.

| Option | Pros | Cons |
| --- | --- | --- |
| 4A: No meter (current) | Nothing to build | Usage page undercounts; no data to price on |
| 4B: Count as `profile_json` | No schema change | Mixes two very different costs; a search can cost up to 10 profile reads |
| 4C: New `search` meter (recommended) | Honest numbers; price later from data | Migration to widen two `CHECK` constraints, `Meter` type, `/usage` shape, OpenAPI `meters` object (`apps/delivery/src/openapi.ts:309`), dashboard |
| 4D: Weighted count (for example 1 search = 5 `profile_json`) | Reflects cost | Hard to explain to developers |

Gravatar marks its search route experimental and I found no published price for it ([Gravatar OpenAPI](https://api.gravatar.com/v3/openapi)). Pricing is a business decision with no external reference. Suggested default: 4C, not billed separately yet.

If 4C is chosen, its migration takes the next number after the index (0048 if the index takes 0047). Two files cannot share a number (a test in `tools/migrate` fails), and separate files let either be reverted.

## 5. Rate limits and enumeration (S5 to S8)

Search is exact match only, so an attacker needs a list of candidate names. The risk is testing a large list to learn which names map to which BlueyVatar profiles. Capacity from the current code:

| Caller | Limit that binds | Lookups per day |
| --- | --- | --- |
| One Free key | 1,000 per day plan window | 1,000 |
| One Plus or Business key | 30 per 60 seconds | 43,200 |
| One Plus license (5 keys) | 5 x 30 per 60 seconds | 216,000 |
| One Business license (25 keys) | 25 x 30 per 60 seconds | 1,080,000 |
| N Free accounts | N x 1,000 | Free accounts need only an atproto login |

A call without `service` tries up to 11 platforms, so one call can test one name on every platform. Each hit costs up to five reads (identity resolve, repo check, visibility, a profile record fetch from the person's home server, verified accounts), so a run of hits also loads other people's home servers through `getRecord`.

There is no per-IP limit on keyed calls. The anonymous per-IP window (`settings.ts:45`) applies only to calls without a key.

Options:

- **5A: Keep per key only (current).** Simple. Paid licenses get 5 or 25 times the capacity by adding keys.
- **5B: Per-license window (recommended).** One bucket per license so keys do not multiply capacity. Suggested: 60 per 60 seconds on Free and Plus, 300 per 60 seconds on Business.
- **5C: Per-IP window for website keys (recommended with 5B).** 30 per 60 seconds per IP, website keys only. A server key usually runs from one server IP, so a per-IP limit there would cap a Business server below its license window; server keys get no per-IP limit. Behind Cloudflare the IP comes from `cf-connecting-ip` only when `trustCloudflare` is set (`context.ts:42-45`).
- **5D: Count each tried platform.** A call without `service` counts as the number of platforms tried. Makes cross-platform probing cost the same as asking each platform separately.
- **5E: Require `service`.** Simpler than 5D, but less useful, and different from Gravatar where `service` is optional.

These numbers are suggestions, not measurements. No load test of this route exists (see `docs/research/load-test-v2.md` for the routes that were tested).

## 6. Index migration (S9)

### Table size

The `claims` table holds one row per `com.blueyvatar.claim` record. The web app caps an account at 20 claims (`claims.ts:10`, enforced in `apps/web/app/account/claims/actions.ts:35`). The indexer does not enforce that cap, so a repo written directly could hold more. Row width from the schema: a DID (about 32 bytes), an rkey (13), a platform (up to about 10), a uri (about 30 to 80), and the `record` jsonb (about 150 to 250), plus about 30 bytes of row overhead. Estimate: about 300 to 400 bytes per row.

| Accounts with claims | Average claims | Rows | Table (approx.) | Index on `(platform, lower(uri))` (approx.) |
| --- | --- | --- | --- | --- |
| 10,000 | 3 | 30,000 | 10 MB | 2 to 3 MB |
| 100,000 | 3 | 300,000 | 100 MB | 20 to 30 MB |
| 1,000,000 | 3 | 3,000,000 | 1 GB | 200 to 300 MB |

The current account count is **Unknown**: I did not query production (read-only access is only for when the owner asks). At small sizes a sequential scan is fast, so the benefit is mostly future-proofing and fewer pages read per search under load.

### The index alone may not be used

The search SQL (`pg-store.ts:162-163`) joins on

```sql
q.platform = c.platform AND (CASE WHEN q.ci THEN lower(c.uri) = lower(q.uri) ELSE c.uri = q.uri END)
```

Postgres generally cannot use an expression index through a `CASE`, so an index on `(platform, lower(uri))` would likely help only through the low-selectivity `platform` column. This is unconfirmed: the SQL was not run locally in PR #390 and I did not run `EXPLAIN`. An equivalent form that an index can use:

```sql
q.platform = c.platform
AND lower(c.uri) = lower(q.uri)
AND (q.ci OR c.uri = q.uri)
```

This is equivalent because a case-sensitive exact match always implies a case-insensitive match. Ship the rewrite and the index together, and check the plan with `EXPLAIN` on staging.

### Proposed migration

`db/migrations/0047_claims_search_idx.sql`. 0047 is the next free number: 0046 is taken by `0046_site_settings.sql`, and no open PR adds a migration (checked December 4, 2026). Do not fill the 0034 gap, because the runner applies files in name order and a lower number would sort before migrations that existing databases already ran.

```sql
-- Verified account search (issue #292): exact match on platform and case-folded uri.
BEGIN;
CREATE INDEX claims_platform_lower_uri_idx ON claims (platform, lower(uri));
COMMIT;
```

The runner wraps every file in a transaction (`tools/migrate/src/index.ts:28`), so `CREATE INDEX CONCURRENTLY` is not available. A plain `CREATE INDEX` blocks writes to `claims` (indexer upserts) while it builds. At the sizes above that is seconds or less; reads are not blocked. If the table ever gets large, the index can be built by hand with `CONCURRENTLY` first and the migration changed to `CREATE INDEX IF NOT EXISTS`.

Per AGENTS.md, merging a PR with a migration can trigger a deploy and the migration when `FLY_DEPLOY_ENABLED` is on, so the PR must say so.

## 7. Recommendation

1. Keep search on every plan with any key kind (Option 1C), and add a per-license window and a per-IP window (5B and 5C). Count each tried platform when `service` is missing (5D).
2. Add a `search` meter (4C). Do not price it yet.
3. Ship migration 0047 together with the query rewrite, after `EXPLAIN` on staging shows the index is used.
4. Document on the search docs page and the privacy page that verified claims are public in repos, and that hiding a claim removes it from our search and profile surfaces only.

If the owner prefers the simplest safe path over Free access, choose 1B (server key, paid plans only) and skip 5B for now.

## 8. Decisions for the owner

1. **S1 Key kind.** Default: any key kind, with the per-license window and website keys capped at 30 per 60 seconds. Alternative: server key only (paid plans only).
2. **S2 Plans.** Default: all plans, keyed.
3. **S3 Metering.** Default: new `search` meter (needs a migration to widen the two `CHECK` constraints and an OpenAPI change).
4. **S4 Price.** Default: no separate price yet; calls count toward the plan window as today.
5. **S5 Per-key limit.** Default: keep 30 per 60 seconds.
6. **S6 Per-license limit.** Default: 60 per 60 seconds on Free and Plus (Free stays held to its 1,000 per day plan window), 300 per 60 seconds on Business.
7. **S7 Per-IP limit for keyed search.** Default: 30 per 60 seconds per IP for website keys only; none for server keys.
8. **S8 Calls without `service`.** Default: allowed, each tried platform counts as one unit.
9. **S9 Index.** Default: `0047_claims_search_idx.sql` plus the query rewrite, verified with `EXPLAIN` on staging, with a deploy note in the PR.
10. **S10 Hidden claims.** Default: removed from search as soon as the indexer reads the change (current behavior). Document that the repo copy stays public.
11. **S11 Reverse lookup as a feature.** Default: accept, since claims are public in repos (and attestations too when the service repo is configured), and search applies our hidden-profile, visibility, and section rules on top.
