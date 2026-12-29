# Admin portal plan (v1)

Status: proposal for owner review. Nothing in this document is built or approved. Items marked `[INFERENCE]` are not verified in code or in a cited source. Items marked "Unknown" could not be determined from the repo.

Scope of this PR: this document only. Migration numbers are proposals. The next free number is 0053 (0034 is a permanent gap per CONTRIBUTING.md, 0052 is the latest). Take numbers at PR time per AGENTS.md.

Verification labels used below:
- **Code**: checked in this repo at the file and line cited.
- **Doc**: checked in a repo doc or the product spec.
- **Fetched**: the source was opened in this review.
- **Cited, not fetched**: the claim comes from the market research scouts and was not re-opened. Treat as unverified.

---

## 1. Purpose, audience, and non-goals

**Purpose.** One signed-in place for the owner and staff to see usage, look up and manage accounts, manage subscriptions and comps, handle support requests, and review an audit trail. Today these tasks need the moderation console or ops scripts (`pnpm ops:block`, `ops:block-did`, `ops:unblock`, per [spec section 9](spec/blueyvatar-product-spec-v16.md)).

**Audience.**

| Audience | Needs | Role (see section 4) |
|---|---|---|
| Owner | Everything, final approval for money and policy changes, role grants | owner |
| Support | Look up an account, read its state, add notes, revoke sessions, send canned replies | support |
| Billing | Read subscriptions, grant time-limited comps, start Stripe credits and refunds, open the Stripe portal | billing |
| Moderators | Existing moderation queues, cases, and reports; read-only account context | moderator |
| Child-safety reviewers | Child-safety queue and image reveal, logged | child-safety |
| Auditors (optional) | Read-only audit and masked exports | auditor |

**Non-goals.**
- No user impersonation in Phases 1 to 3. The Clerk impersonation guide ([Cited, not fetched](https://clerk.com/docs/guides/users/impersonation.md)) and the scout's pitfall note both say an impersonation toggle does not end existing sessions. Revisit only with owner approval.
- No replacement for the moderation review flow. Queues, cases, and the reveal workflow stay where they are ([docs/moderation-v2.md](moderation-v2.md)).
- No raw SQL, no table editing, and no "edit any field" forms. Every write is a named action.
- No Stripe dashboard replacement. Stripe stays the system of record for money (section 3).
- No writes to atproto repos, handles, or PDS data. [INFERENCE: no such writes exist in the repo today, and none are proposed.]
- No public pages. `/admin` stays unlinked, `noindex`, and excluded from robots ([docs/deploy/blocking-images-v2.md](deploy/blocking-images-v2.md)).
- No admin view for organization members' own admin roles. Organization roles stay in the organization tables (section 5.5).

---

## 2. What exists today and what is missing

### 2.1 Verified facts

**Access gate and session**

| Item | Fact | Where |
|---|---|---|
| Allowlist | `requireAdminDid()` returns `notFound()` unless admin is enabled, the DID is in `ADMIN_DIDS`, and the DB pool exists | **Code** `apps/web/lib/admin/guard.ts` |
| Second factor | `requireAdmin()` checks the `bv_admin` cookie, otherwise redirects to `/admin/login` | **Code** `guard.ts` |
| Cookie | httpOnly, `secure` when `PUBLIC_URL` is https, sameSite strict, path `/admin`, max age from `ADMIN_SESSION_TTL_MS` | **Code** `guard.ts` |
| Config | `adminDids()` splits on comma or space and validates DIDs. `totpSecret()` reads one shared `ADMIN_TOTP_SECRET`. `adminEnabled()` needs both | **Code** `apps/web/lib/admin/config.ts` |
| Session length | 30 minutes, absolute, "whatever the activity" | **Code** `config.ts` (`ADMIN_SESSION_TTL_MS = 30 * 60 * 1000`) |
| TOTP | RFC 6238, SHA-1, 6 digits, 30 s step, accepts now minus 1, now, plus 1 | **Code** `apps/web/lib/admin/totp.ts` |
| Session storage | `admin_sessions (token_hash, did, created_at, expires_at)`. Token is 32 random bytes, stored as SHA-256. Reads require `revoked_at IS NULL AND expires_at > now`, so a revoke takes effect on the next request | **Code** `apps/web/lib/admin/session.ts`, `db/migrations/0021_admin.sql` |
| Replay guard | `admin_totp_used (did, step)` with ON CONFLICT DO NOTHING; rows older than one day are deleted | **Code** `session.ts` |
| Rate limits | `adminLogin` 10 per 10 min per DID and 20 per 10 min per IP. `adminFail` 5 per 15 min per DID and 10 per 15 min per IP (lockout, 15 min per the deploy doc). `adminAction` 120 per 10 min per DID and 240 per 10 min per IP. `export` 5 per hour per DID and 20 per hour per IP. `deleteData` 5 per hour per DID and 20 per hour per IP | **Code** `apps/web/lib/rate-limit.ts` |
| Client IP | `CF-Connecting-IP` is trusted only with `ORIGIN_SECRET` | **Code** `rate-limit.ts` |
| Child-safety scope | Unset `MODERATION_CHILD_SAFETY_DIDS` means every admin sees child-safety cases. Otherwise only the listed DIDs | **Code** `packages/core/src/moderation/config.ts` (`canViewChildSafety`) |
| Staging | `ADMIN_DIDS` and `ADMIN_TOTP_SECRET` are set on `blueyvatar-web-staging` (names only; values not read) | Owner context |

**Admin pages**

| Route | What it does | Where |
|---|---|---|
| `/admin` | Moderation home: queue links, metrics, wellness settings, and a form that GETs `/admin/account?did=` (placeholder `did:plc:...`) | **Code** `apps/web/app/admin/page.tsx` |
| `/admin/account?did=` | Read-only account summary by DID. The only write is "Open a case for this account" (`openCaseAction`) | **Code** `apps/web/app/admin/account/page.tsx`, `apps/web/lib/admin/moderation.ts` (`accountSummary`, line 58) |
| `/admin/queue/[queue]`, `/admin/cases/`, `/admin/reports/` | Queues, cases, and reports | **Code** `apps/web/app/admin/` |
| `/admin/audit` | Audit log view (merged in #165) | **Code** `apps/web/app/admin/audit/page.tsx` |
| `/admin/settings` | Site limits and over-limit avatar (merged in #369) | **Code**; [spec section 9](spec/blueyvatar-product-spec-v16.md) |
| `/admin/effects` | Effect offers (#308 closed, migration 0043) | **Code** `apps/web/app/admin/effects/`, `db/migrations/0043_effect_offers.sql` |
| `/admin/bug-reports/[id]/screenshot` | Screenshots shown only with a live admin session; deleted after 90 days or with the reporter's account (migration 0040) | **Doc** [spec line 384](spec/blueyvatar-product-spec-v16.md) |

**Case actions and audit**
- Case actions are `acknowledge`, `remove_image`, `rating_change`, `warn`, `suspend`, `escalate`, `reverse`, `comment`, `tag`, `divert`, `uphold`, `overturn`. **Code** `apps/web/lib/admin/case-actions.ts:13`. Notices are sent for `remove_image`, `suspend`, `warn`, `rating_change`, and `reverse` (line 28).
- The `AdminAction` type has 23 values, including `takedown`, `unsuspend`, `reveal_image`, `notice_sent`, `settings_change`, and `asset_change`. **Code** `apps/web/lib/audit-log.ts:5-8`. The CHECK constraint was set in `0021_admin.sql:10` and replaced in `0043` and `0046`. An append-only trigger exists in `0031_review_portal.sql`.
- `recordAction` writes actor, action, target DID, target CID, report, reason, case, policy, detail, notice template, and notice result. **Code** `audit-log.ts`.
- Reveals are logged before bytes are fetched. `logReveal` refuses child-safety cases and requires a lock held by the actor with an unexpired `locked_until`. **Code** `apps/web/lib/admin/wellness.ts:21-37`.
- Organization actions write to a separate `organization_audit` table with its own action list (`org_created`, `member_added`, `member_removed`, `member_left`, `role_changed`, `key_created`, `key_rotated`, `key_revoked`, `key_domains_changed`). **Code** `db/migrations/0026_organizations.sql:35`.

**Billing**
- Tiers: free (max size 512, PNG only, 1000 keyed daily, overage blocked, 3 images), plus (1024, 50,000 keyed monthly, metered), business (2048, 1,000,000 keyed monthly, metered), enterprise (contract). `maxKeys` is 1, 5, 25, and unlimited (null). **Code** `packages/core/src/tiers.ts` (lines 44 to 66).
- Past-due grace is 7 days (`PAST_DUE_GRACE_DAYS`). `effectiveTier` drops to free after `graceEndsAt`. **Code** `packages/core/src/billing.ts:8` and `:104`. The owner has not approved this number ([docs/deploy/stripe-v1.md](deploy/stripe-v1.md) labels it a proposal).
- Subscriptions are written only by the webhook. `HANDLED_EVENTS` is at `apps/web/lib/billing/webhook.ts:10-21`, `isStale` at line 101, and `handleStripeWebhook` at line 236.
- Promo codes are created only when `STRIPE_ALLOW_PROMO_CODES === 'true'`. **Code** `apps/web/lib/billing/stripe.ts:39`.
- `PLUS_DIDS` is a manual Plus grant that bypasses Stripe. **Code** `apps/web/lib/plan.ts:5`, `records.ts:24-29`, and the SQL form in `packages/core/src/billing.ts:71`.
- Metered overage is not billed yet. **Doc** [docs/deploy/stripe-v1.md](deploy/stripe-v1.md), "Behavior to know."
- Enterprise and organization billing is not self-serve. **Doc** `stripe-v1.md`.

**Usage and metering**
- Meters: `origin_resolution`, `transform`, `profile_json` (`apps/delivery/src/usage.ts:4`), and service meters `transform` and `bytes_delivered` (line 7).
- `PgUsageMeter.add` writes `usage_counters` (monthly, UTC month start) and `usage_daily` for `DAILY_METERS` in one statement (`apps/delivery/src/pg-store.ts:241-256`).
- `DAILY_METERS = ['origin_resolution', 'profile_json']` (`packages/core/src/usage-window.ts:34`). **Code**. The scout's claim is confirmed.
- `addService` writes `service_usage_counters` per DID for `transform` and `bytes_delivered` (`pg-store.ts:292-294`). Its caller is `apps/delivery/src/routes/img.ts:86-87`.
- Callers of the license-level meters: `routes/avatar.ts:100` and `context.ts:177` (origin_resolution), `routes/profile.ts:63` (profile_json). Profile calls go to `profile_view_counters` through `addProfileCall` (`routes/profile.ts:69`).
- Logs: 90 days or 5 GB, whichever comes first. `profile_view_counters` stores no IP, user agent, or cookie. The Fly log window is unconfirmed, and log shipping is not set up. **Doc** [docs/deploy/log-retention-v2.md](deploy/log-retention-v2.md).

**Account lifecycle**
- Data export: 25 sources in `apps/web/lib/account-data/sources.ts`.
- Deletion removes everything except `billing_customers` and `subscriptions`, which are marked deleted and kept for 7 years. Deletion cancels a live Stripe subscription first and removes a custom domain from Cloudflare. **Doc** [docs/deploy/account-data-deletion-v2.md](deploy/account-data-deletion-v2.md) (the doc has very long lines; only the key points were read).

**Schema (migration numbers verified)**

| Table | Migration | Used for |
|---|---|---|
| `repos`, `images`, `profiles`, `claims`, `attestations`, `visibility_rules`, `blocked_images`, `licenses`, `api_keys`, `usage_counters`, `rate_windows` | 0001 | Core data and usage |
| `usage_alerts`, `service_usage_counters` | 0003 | Alerts and per-DID service meters |
| `verification_state` | 0004 | Verification |
| `custom_domains` | 0005 | Custom domains |
| `email_links`, `email_holds` | 0001, 0010 | Email links and 30-day holds |
| `reports` | 0012 | Reports |
| `notice_emails` | 0013 | Notice emails (token encryption pattern) |
| `billing_customers`, `subscriptions`, `stripe_events` | 0015 | Billing mirror and webhook log |
| `admin_actions`, `admin_sessions`, `admin_totp_used`, `account_suspensions` | 0021 | Audit and admin session |
| `web_session`, `session_floor` | 0023 | Web sessions |
| `usage_daily` | 0024 | Daily usage |
| `profile_view_counters` | 0025 | Profile calls |
| `organizations`, `organization_members`, `organization_audit` | 0026 | Organizations |
| `appeals` | 0028 | Appeals |
| `moderation_labels`, `label_cursors`, `upload_scan_events` | 0030 | Screening |
| `review_cases`, `case_signals`, `case_skips`, `reviewer_prefs`, `rating_overrides`, `moderation_digest_runs` | 0031 | Review portal |
| `bsky_avatar_sync`, `bsky_avatar_log` | 0033 | Avatar sync |
| `bug_report_screenshots` | 0040 | Bug report screenshots |
| `avatar_effects` | 0041 | Effects |
| `effect_offers`, `effect_offer_users` | 0043 | Effect offers |
| `avatar_schedule` | 0044 | Schedules |
| `site_settings`, `site_assets` | 0046 | Settings |
| `job_runs` | 0048 | Job runs |
| `moderation_digest_recipients` | 0049 | Digest |
| `sitemap_label_checks` | 0052 | Sitemap label checks |

Migration 0034 is a permanent gap. The next free number is 0053.

### 2.2 Corrections to the scout reports

1. **Account lookup is by DID only.** The scout said the portal had handle and email lookup. It does not. `account/page.tsx:13` requires a DID that matches `DID_RE`. The home page form says "Look up an account" with a `did:plc:` placeholder.
2. **Child-safety reporting to NCMEC is not built, and it is waiting for counsel.** The scout listed it as Unknown. [docs/moderation-v2.md](moderation-v2.md) "Not built yet" says so and points to an external research file (`blueyvatar-research/moderation-research-v1.md`, section 4) that is not in this repo.
3. **Evidence preservation (18 U.S.C. 2258A(h)(1)).** Verified in the statute ([Fetched](https://www.law.cornell.edu/uscode/text/18/2258A)): preservation is one year after the CyberTipline report, as amended by Pub. L. 118-59 (May 7, 2024). Subsection (f) says providers have no duty to monitor.
4. **Tier key counts** match the scout: 1, 5, 25, and unlimited.
5. **`DAILY_METERS`** matches the scout.
6. **Log retention** is 90 days or 5 GB. The scout's "Fly window" is unconfirmed.

### 2.3 Usage data: what exists and what does not

| Need | Data today | Gap |
|---|---|---|
| Usage per license, origin resolutions and profile JSON | `usage_counters` (monthly) and `usage_daily` (daily), written by `PgUsageMeter.add` | Keying of the counter rows was not traced in this review `[INFERENCE: keyed by license or owner]`. Verify in `pg-store.ts` before building reports |
| Usage per license, transforms and bytes delivered | No license-level writer found. `bytes_delivered` and `transform` are written per DID only (`service_usage_counters`) | **Missing.** Needs a new writer and a daily rollup. This blocks any overage billing |
| Usage per DID, transforms and bytes | `service_usage_counters` | Per-DID only; roll up for reporting |
| Profile calls | `profile_view_counters` (no IP, user agent, or cookie) | Good for privacy; no per-DID or per-license breakdown `[INFERENCE]` |
| Usage per API key | `api_keys` (table, 0001) has no counter | **Missing.** Needs a per-key rollup |
| Usage alerts | `usage_alerts` (0003) | Exists; no admin view |
| Bandwidth at the edge | Unknown. Cloudflare or Fly metrics may exist; not checked | Unknown |

### 2.4 What is missing for the portal

- Search by handle, email, or email hash. Only DID lookup exists.
- A list of accounts (only detail by DID).
- Roles beyond one allowlist. No per-admin TOTP. No idle timeout. No step-up auth.
- Account notes, canned replies, and a support queue.
- Subscription list, detail, MRR, churn, dunning, and webhook event views.
- Comps through an admin UI (`PLUS_DIDS` is env-only and needs a deploy).
- Refund and credit flow. Stripe credit notes are not wired to the admin side.
- Per-key usage and per-license bandwidth.
- Data-request tracking (access, export, deletion, correction) with due dates.
- Retention and deletion policy for `admin_actions`. Unknown. No deletion path was found `[INFERENCE]`.
- CSV export from the admin side.
- NCMEC reporting (blocked on counsel).

---

## 3. Principles

Each principle lists the source it leans on. Sources marked "Cited, not fetched" come from the scouts and were not re-opened.

1. **Read-only first.** Ship views before writes. The Ozone user guide separates queues, the take-action panel, and the account view, and it gives moderators a shared event log ([Fetched](https://raw.githubusercontent.com/bluesky-social/ozone/main/docs/userguide.md)).
2. **Every write has a reason, an audit row, and a before-and-after.** Reuse `recordAction` and `admin_actions`. Log who, what, when, why, and the target, but not secrets or full PII. For what to log, see the [OWASP Logging Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) (Cited, not fetched).
3. **Deny by default, check on the server every time.** Every route and every server action calls a role check. Hiding a button is not a control. See the [OWASP Authorization Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) and [OWASP Top 10 2025, A01 Broken Access Control](https://owasp.org/Top10/2025/A01_2025-Broken_Access_Control) (both Cited, not fetched).
4. **Step-up auth for destructive and money actions.** A fresh TOTP (within 5 minutes, proposed) is required for suspend, delete, role change, comp, credit, refund, and session revoke for another user. Admin interface hardening follows [NCSC, protect your administration interfaces](https://www.ncsc.gov.uk/collection/secure-system-administration/protect-your-administration-interfaces) (Cited, not fetched).
5. **Least privilege roles** (section 4).
6. **PII minimization and masking.** Show handle and DID. Show email as a masked value, not the full address, unless a logged reveal is required. Do not put personal data in CSV files by default. Ozone's moderator privacy section suggests pseudonymous or shared moderator accounts, because its action log can expose individuals ([Fetched](https://raw.githubusercontent.com/bluesky-social/ozone/main/docs/userguide.md)).
7. **Stripe is the source of truth for money.** Money writes go through the Stripe API, and the local DB mirror stays read-only (written only by the webhook). Credit notes are how Stripe handles refunds and credits ([Stripe credit notes](https://docs.stripe.com/invoicing/dashboard/credit-notes.md), Cited, not fetched). Comps that Stripe does not know about are local and expire (`admin_grants`, section 6).
8. **Reversible by default.** Suspend before delete. Comps expire. Notes are append-only and corrected by a new note. Deletion uses the existing `account-data` path with its confirmation steps.
9. **Show data freshness.** Stripe webhooks can arrive late or out of order. `isStale` already guards this in `webhook.ts`. Each billing view shows the last synced time.
10. **Observability without new PII.** Usage views use counters, not request logs, because logs are short-lived (section 2.1).

---

## 4. Roles and access model

### 4.1 Proposed roles

| Role | Who | Read | Write (all need reason and audit) | Step-up |
|---|---|---|---|---|
| owner | Owner | Everything | Role grants, settings, limits, flags, comps, credits, deletes, suspends | Yes |
| support | Support staff | Accounts, usage for an account, subscription state (no card data), sessions, notes | Notes, canned replies, session revoke (for an account) | Session revoke: yes |
| billing | Billing staff | Subscriptions, invoices (Stripe links), webhook events, MRR | Comps (`admin_grants`), Stripe credit notes and refunds, Stripe portal link, coupons | Yes |
| moderator | Moderators | Existing queues, cases, reports, account summary | Existing case actions (unchanged) | Per existing rules |
| child-safety | Child-safety reviewers | Child-safety cases and reveals | Reveals (logged), child-safety actions | Per existing rules |
| auditor (optional) | Counsel or audit | Audit log, masked exports | None | No |

Notes:
- A person can hold more than one role.
- `canViewChildSafety` keeps its current behavior until the child-safety role is migrated (section 4.6).
- Roles are checked on the server for every route and action.
- [INFERENCE] Owner should not also be the only child-safety reviewer. Staffing is an owner decision (open question 1).

### 4.2 Storage: env list or table

| Option | Pro | Con |
|---|---|---|
| `ADMIN_DIDS` env (today) | Simple. Works now. Staging already set | Changing it needs a redeploy. No per-change audit. Easy to get wrong |
| `admin_roles` table (proposed) | Change by action with audit. Revocation and expiry. Per-role grants | One more table and a bootstrap step |

**Recommendation:** store roles in `admin_roles` (section 6). Keep `ADMIN_DIDS` as a break-glass owner list, so the owner cannot be locked out by a bad DB state `[INFERENCE: recommended design]`. Remove the non-owner use of `ADMIN_DIDS` after migration.

### 4.3 Per-admin TOTP instead of one shared secret

**Today:** one `ADMIN_TOTP_SECRET` is shared by every admin (`config.ts`). The shared secret cannot be revoked for one person, and it is not attributable.

**Proposal:**
- New `admin_totp` table, one row per admin DID, holding the secret encrypted with the repo's token-encryption helper (`packages/core/src/verification/token-crypto.ts`, keyed by `TOKEN_ENCRYPTION_KEY`, the same key used in `notices.ts`). Exact helper use to be confirmed at implementation `[INFERENCE]`.
- Reuse `admin_totp_used` as the replay guard. It is already keyed by DID.
- Enrollment: a role grant creates a pending TOTP. The admin enrolls on first login. Owner reviews the enrollment event.
- Recovery: owner resets another admin's TOTP with step-up, logged. No self-service reset.
- Shared secret: keep as fallback during migration only (section 4.7), then remove.

### 4.4 Session length and idle timeout

| Setting | Today | Proposal |
|---|---|---|
| Absolute lifetime | 30 min (`ADMIN_SESSION_TTL_MS`) | Keep 30 min |
| Idle timeout | None | 10 min idle `[INFERENCE: value is a proposal]`. Add `last_seen_at` to `admin_sessions` |
| Step-up window | None | 5 min since last TOTP, stored as `stepped_up_at` on `admin_sessions` |
| Revocation | Server check on every read (`session.ts`), so a revoke applies on the next request | Keep. Revoke all sessions for a DID on role change, suspension, or TOTP reset |
| List own sessions | No | Yes, read-only, for each admin |

Clerk's session guide notes a revocation lag for JWT-based sessions ([Cited, not fetched, snippet only](https://clerk.com/articles/how-to-secure-monitor-and-revoke-user-sessions-with-clerk-2.md)). Current admin sessions are looked up in the DB per request, so that lag does not apply to them. Keep it that way.

### 4.5 IP allowlist (optional)

- Off by default. Optional env `ADMIN_IP_ALLOW` (list of CIDRs), checked in the guard before the session check.
- Client IP is trusted only through `CF-Connecting-IP` with `ORIGIN_SECRET` (`rate-limit.ts`). If that path is wrong, the allowlist fails open or closed in a surprising way. Test before enabling.
- An allowlist is not a complete control: owners travel, and NAT and VPN addresses change. It reduces exposure, it does not replace TOTP.

### 4.6 Changes to `apps/web/lib/admin/guard.ts`

- `requireAdminDid()` becomes `requireAdminPrincipal()`, returning `{ did, roles, sessionId, steppedUpAt }`. It reads roles from `admin_roles` and falls back to `ADMIN_DIDS` only for owner.
- Add `requireRole(role | roles[])`. Missing role returns `notFound()`, to keep the existing no-information behavior.
- Add `requireStepUp(maxAgeSeconds = 300)`. It redirects to a TOTP prompt when `stepped_up_at` is stale.
- `requireAdmin()` keeps the cookie check, now also checking idle time.
- Every server action in `apps/web/app/admin/**` calls `requireRole` and, for writes, `recordAction`. A lint or test should fail when a route lacks a role check `[INFERENCE: lint rule is a proposal]`.
- `canViewChildSafety` moves into the role check. The env list stays readable for one release.
- Keep `adminEnabled()` as the global kill switch for staging and production.

### 4.7 Migration from `ADMIN_DIDS`

| Step | Change | Rollback |
|---|---|---|
| 1 | Migration 0053 adds `admin_roles` and `admin_totp` (empty). No behavior change | Drop tables |
| 2 | One-time ops script seeds `owner` rows from `ADMIN_DIDS` (script prints DIDs only; never values of secrets). Guard reads the table, falls back to env for owner | Remove rows; env still works |
| 3 | Each admin enrolls per-admin TOTP. Guard uses per-admin secret when present and the shared secret otherwise | Shared secret still set |
| 4 | Remove shared `ADMIN_TOTP_SECRET` from staging, then production, after all active admins are enrolled. Log the change | Re-add env var |
| 5 | Migrate `MODERATION_CHILD_SAFETY_DIDS` to `child-safety` rows. Keep env as fallback for one release | Env fallback |

Staging first. Owner sign-off before production. Rotate the shared secret at step 4, because every holder of the old secret had it. Secret values are never read or printed in this process.

---

## 5. Feature specs by area

Format for each feature: **Stories** (who and why), **Routes**, **Data**, **Actions and guards**, **Audit**, **Privacy**, **Size and risk** (S, M, or L, and low, medium, or high), **Acceptance**.

Phase numbers refer to section 7. Routes are proposals under `/admin`. The existing `/admin` moderation home moves to `/admin/moderation` with a redirect (open question 12).

### 5.1 Overview and health

**O-1. Overview dashboard** (Phase 1, S, low)
- **Stories:** The owner sees the state of the service in one screen.
- **Routes:** `/admin/overview`.
- **Data:** Active licenses (`licenses`), subscriptions by tier and status (`subscriptions`), usage today (`usage_daily`), open reports and queue age (`reports`, `review_cases`), last webhook processed (`stripe_events`).
- **Actions and guards:** None. Role `owner`, `support`, `billing`, or `moderator` for the cards they are allowed to see.
- **Audit:** None (read-only).
- **Privacy:** Counts only. No DIDs in the overview.
- **Acceptance:** Each card shows its source table and a "last updated" time. A missing source shows "Unknown," not zero.

**O-2. Job and webhook health** (Phase 1, S, low)
- **Stories:** Staff see whether jobs are failing or the Stripe webhook is behind.
- **Routes:** `/admin/overview/health`.
- **Data:** `job_runs` (0048), `stripe_events` (0015) received versus processed, `isStale` results.
- **Actions and guards:** None. Role `owner` or `billing`.
- **Audit:** None.
- **Privacy:** Job names and times only.
- **Acceptance:** A job that has not run within its expected interval is flagged. The expected interval source is Unknown for each job `[INFERENCE: needs a per-job setting]`.

### 5.2 Usage and metering

**U-1. Usage by license (origin resolutions and profile JSON)** (Phase 1, M, low)
- **Stories:** Support and billing check a licensee's usage against its tier.
- **Routes:** `/admin/usage`, `/admin/usage/licenses/[id]`.
- **Data:** `usage_counters` (monthly), `usage_daily` (daily) for `origin_resolution` and `profile_json` (`DAILY_METERS`). Confirm the row key in `pg-store.ts` before building `[INFERENCE]`.
- **Actions and guards:** None. Role `owner`, `billing`, or `support`.
- **Audit:** None.
- **Privacy:** Licensee identifiers only. No request data.
- **Acceptance:** Totals match a direct SQL sum in a test fixture. A license over its cap shows the tier cap.

**U-2. Usage by DID (transforms and bytes)** (Phase 1, S, low)
- **Stories:** Support checks one account's service use.
- **Routes:** `/admin/usage/accounts/[did]`.
- **Data:** `service_usage_counters` (transform, bytes_delivered).
- **Actions and guards:** Role `owner`, `support`, or `billing`.
- **Audit:** None.
- **Privacy:** DID only.
- **Acceptance:** Shows totals per day for the last 30 days.

**U-3. Usage alerts view** (Phase 1, S, low)
- **Routes:** `/admin/usage/alerts`.
- **Data:** `usage_alerts` (0003).
- **Actions and guards:** Role `owner` or `billing`. Read-only.
- **Acceptance:** Lists alerts and their status.

**U-4. License-level bandwidth and transform meter** (Phase 2, L, medium)
- **Stories:** Billing needs per-license bandwidth before overage is billed.
- **Data:** New writer for `transform` and `bytes_delivered` per license. New table `usage_license_daily` (section 6). Gap confirmed in section 2.3.
- **Actions and guards:** No admin action. Delivery service change only.
- **Audit:** None.
- **Privacy:** Counts only.
- **Acceptance:** Writer is idempotent under retries (see section 10). A replayed request does not double count `[INFERENCE: retry behavior not verified]`.
- **Note:** Lives in `apps/delivery`, so it is a separate lane from the admin UI.

**U-5. Usage per API key** (Phase 3, M, medium)
- **Stories:** Support finds which key is behind a spike.
- **Data:** New `api_key_usage_daily` table (section 6). `api_keys` (0001) has no counter today.
- **Actions and guards:** Role `owner`, `billing`, or `support`.
- **Privacy:** Show key ID and a masked label, never the key itself.
- **Acceptance:** A key's usage matches its requests in a fixture.

**U-6. Spike detection** (Phase 4, M, low)
- **Data:** `usage_daily`. Threshold is an owner setting.
- **Acceptance:** Spikes create an alert row, not an automatic block. Automatic blocks are out of scope.

### 5.3 Accounts

**A-1. Account search by handle, DID, or email hash** (Phase 1, M, medium)
- **Stories:** Support finds an account from a handle or from an email address the user sent in.
- **Routes:** `/admin/accounts?q=`.
- **Data:** `profiles`, `repos`, `email_links`. Email lookup uses the same hash that the avatar route uses ([spec line 386](spec/blueyvatar-product-spec-v16.md)). Helper location: `apps/web/lib/email-links-pg.ts` `[INFERENCE: exact helper not confirmed]`.
- **Actions and guards:** Role `support`, `owner`, `moderator`, or `billing`. Search is rate limited with `adminAction`.
- **Audit:** Search is not logged by default. Log email-hash lookups (`account_lookup` event, proposed) because they reveal a link between an email and an account `[INFERENCE: design choice]`.
- **Privacy:** Input is hashed server-side. The page shows a masked email, never the address. Results do not reveal whether an email has an account to someone without the role (see the enumeration rule in [spec line 386](spec/blueyvatar-product-spec-v16.md)).
- **Acceptance:** Handle and DID lookups return one account. An unknown email returns the same response shape as a known one for a role without the lookup right.

**A-2. Account list with filters** (Phase 1, M, low)
- **Routes:** `/admin/accounts`.
- **Data:** `repos`, `licenses`, `subscriptions`, `account_suspensions`, `verification_state`.
- **Filters:** tier, subscription status, suspended, verification state, created date.
- **Actions and guards:** Read-only. Role `support`, `owner`, or `billing`.
- **Acceptance:** Paginated with keyset pagination (no offset scans on large tables). Filters combine.

**A-3. Account detail (extended)** (Phase 1, M, low)
- **Routes:** `/admin/accounts/[did]`. Replaces `/admin/account?did=` with a redirect.
- **Data:** Everything `accountSummary` reads today (`moderation.ts:58`), plus verification state, custom domains (`custom_domains`, 0005), org memberships (`organization_members`, 0026), appeals (`appeals`, 0028), and session count (`admin_sessions` and `web_session`, 0023).
- **Actions and guards:** Read-only in Phase 1.
- **Privacy:** Images list stays capped at 200 with the existing limit. Show thumbnails only through the existing guarded image path (`GuardedImage.tsx`).
- **Acceptance:** Detail loads under one second on a fixture with 200 images `[INFERENCE: performance target]`. The existing 50-action history is kept and paginated.

**A-4. Account notes** (Phase 2, S, low)
- **Stories:** Support records what was said to a user and what happened.
- **Routes:** Panel on `/admin/accounts/[did]`.
- **Data:** New `admin_notes` table (section 6).
- **Actions and guards:** Create note (role `support`, `owner`, `billing`). Append only. Corrections are new notes that refer to the old one. Visibility: `support`, `billing`, and `owner` only, not `moderator` by default `[INFERENCE: owner decision]`.
- **Audit:** `note_added` in `admin_actions`, with note ID in `detail`.
- **Privacy:** Notes can contain personal data. Keep them out of CSV exports and of the digest. Retention Unknown (open question 7).
- **Acceptance:** A note can be read by allowed roles only. A deleted account keeps no notes beyond the retention rule.

**A-5. Verification state view** (Phase 1, S, low)
- **Data:** `verification_state` (0004), `attestations` (0001).
- **Actions and guards:** Read-only in Phase 1. Re-verify action is Phase 3 `[INFERENCE]`.
- **Acceptance:** Shows state and last check time.

**A-6. Sessions view and revoke** (Phase 2, S, medium)
- **Stories:** Support revokes a compromised user session.
- **Data:** `web_session` (0023), `session_floor` (0023), `oauth_session` (0002).
- **Actions and guards:** View: `support`, `owner`. Revoke: `support` with step-up, or `owner`. Revoke writes to `session_floor` or deletes `web_session` rows as the existing code does `[INFERENCE: confirm the exact revoke path]`.
- **Audit:** `session_revoked` with DID and reason. Do not log session tokens.
- **Acceptance:** A revoked session fails on the next request. The user is shown the sign-in page.

**A-7. Admin session list (own sessions)** (Phase 2, S, low)
- **Data:** `admin_sessions` (0021).
- **Actions and guards:** Each admin sees own sessions and can end them.
- **Privacy:** Store an IP hash, not the IP, in new columns `[INFERENCE: design choice]`.

**A-8. Suspend and unsuspend** (Phase 2, S, medium)
- **Stories:** Moderation or owner suspends an account pending review.
- **Data:** `account_suspensions` (0021).
- **Actions and guards:** Reuse the existing `suspend` case action and `unsuspend` audit type (`audit-log.ts`). Suspend needs a case reference and a reason. Step-up required. Manual only, no automatic suspension (section 10).
- **Audit:** `suspend`, `unsuspend`, both existing.
- **Acceptance:** A suspended account's content is hidden as it is today. Unsuspend restores it.

**A-9. Export for a user (admin-triggered)** (Phase 3, M, medium)
- **Stories:** Support sends an access or portability export when a user asks.
- **Data:** `EXPORT_SOURCES` (25 keys, `account-data/sources.ts`).
- **Actions and guards:** Role `owner` or `support`. Step-up. Rate limit `export` (5 per hour per DID, 20 per hour per IP).
- **Audit:** `export_created` with request ID.
- **Privacy:** Deliver via the existing download path, not email `[INFERENCE: confirm existing path]`.
- **Acceptance:** Export matches the user's own export.

**A-10. Delete account** (Phase 3, L, high)
- **Stories:** Owner completes a deletion request that the user or law requires.
- **Data:** Existing deletion path in `account-data`. Keeps `billing_customers` and `subscriptions` for 7 years.
- **Actions and guards:** Owner only. Step-up. Rate limit `deleteData` (5 per hour per DID). Cancels live Stripe subscription first, as the deletion doc says. Two-admin approval proposed (open question 13).
- **Audit:** `account_deleted` with reason and request ID. Keep the audit row after the account is gone, minus PII `[INFERENCE: retention Unknown]`.
- **Acceptance:** Deletion matches the existing deletion doc. Cancel failure stops the delete.

### 5.4 Subscriptions and billing

**B-1. Subscription list** (Phase 1, S, low)
- **Routes:** `/admin/billing/subscriptions`.
- **Data:** `subscriptions`, `billing_customers` (0015).
- **Filters:** tier, status, past due, cancel at period end.
- **Actions and guards:** Read-only. Role `billing` or `owner`.
- **Privacy:** Customer ID shown masked. No card or address data (none is stored; not verified `[INFERENCE]`).
- **Acceptance:** Matches Stripe test-mode fixture for status counts.

**B-2. Subscription detail** (Phase 1, S, low)
- **Routes:** `/admin/billing/subscriptions/[id]`.
- **Data:** `subscriptions`, related `stripe_events` for that customer (payloads redacted), last sync time.
- **Actions and guards:** Read-only. Role `billing` or `owner`.
- **Acceptance:** Shows "last synced" from the webhook. Stale data is flagged with `isStale`.

**B-3. Grace and past-due view** (Phase 1, S, low)
- **Data:** `subscriptions` with `graceEndsAt` (`packages/core/src/billing.ts`).
- **Actions and guards:** Read-only in Phase 1. Extension is B-4.
- **Acceptance:** Shows days left in grace using `PAST_DUE_GRACE_DAYS = 7` and the owner's number when changed.

**B-4. Grace extension** (Phase 2, S, medium)
- **Stories:** Billing extends grace for a customer who is paying late.
- **Data:** Stored as an `admin_grants` row of kind `grace_extension` (section 6), so the webhook is not bypassed. `effectiveTier` must read it `[INFERENCE: change to billing.ts needs owner approval]`.
- **Actions and guards:** Role `billing`. Step-up. Max extension set by owner. Reason required.
- **Audit:** `grace_extended` in `admin_actions`.
- **Acceptance:** Extension expires on its end date. Webhook events do not remove it early.

**B-5. Stripe Customer Portal link** (Phase 1, S, low)
- **Stories:** Billing opens a customer's Stripe portal to help them.
- **Data:** Stripe Billing Portal session created by API for the customer.
- **Actions and guards:** Role `billing` or `owner`. Step-up not required (no local writes), audit required.
- **Audit:** `portal_link_created` with customer reference.
- **Note:** Check the portal configuration before linking. The scout noted defaults: cancel on, downgrades immediate ([Cited, not fetched](https://docs.stripe.com/customer-management/configure-portal.md)). Owner should review.
- **Acceptance:** Link opens the right customer in test mode.

**B-6. Comps and manual license grants** (Phase 2, M, medium)
- **Stories:** Owner or billing gives a free Plus or Business period to a partner or a bug victim.
- **Data:** New `admin_grants` table (section 6). `PLUS_DIDS` env stays as a read-only fallback for one release, then removed.
- **Actions and guards:** Role `billing` or `owner`. Step-up. Expiry required (max set by owner). Reason required. Enterprise is not granted this way.
- **Audit:** `comp_granted`, `comp_revoked` in `admin_actions`.
- **Acceptance:** `planFor` returns the comp tier while active. Expired and revoked grants no longer apply. `PLUS_DIDS` and `admin_grants` agree during migration.
- **Open question 5:** Stripe coupons or local grants.

**B-7. Stripe credits and refunds** (Phase 3, M, high)
- **Stories:** Billing issues a credit or refund after a billing error.
- **Data:** Stripe invoices and credit notes via API. Local mirror updated by the webhook only.
- **Actions and guards:** Role `billing`. Step-up. Two-person approval above a threshold (owner sets it; open question 13). Idempotency key per request.
- **Audit:** `credit_issued` and `refund_issued` with the Stripe object ID.
- **Pitfall:** A credit note does not restore a local grant. If a comp or tier must change, do it as a separate, audited action (B-6 or B-8) (Stripe credit notes, Cited, not fetched).
- **Acceptance:** A credit in test mode shows in Stripe and in the local view after the webhook arrives. The view shows the pending state until then.

**B-8. Tier and status change** (Phase 3, M, high)
- **Stories:** Owner changes a subscription's plan for a support case.
- **Data:** Stripe subscription update via API (plan change or schedule), not a local write.
- **Actions and guards:** Owner only. Step-up. Two-person approval proposed.
- **Audit:** `subscription_changed` with before and after plan.
- **Note:** Self-serve plan switching and downgrade by schedule already exist for users ([docs/deploy/stripe-v1.md](deploy/stripe-v1.md)). Admin changes must not bypass the downgrade rules.
- **Acceptance:** The change shows in Stripe and in the mirror after the webhook.

**B-9. Coupons and promotions** (Phase 3, S, medium)
- **Data:** Stripe promotion codes. Gated by `STRIPE_ALLOW_PROMO_CODES` (`stripe.ts:39`).
- **Actions and guards:** Role `owner` or `billing`. Step-up.
- **Audit:** `coupon_created`, `coupon_ended`.
- **Privacy:** Do not print promo codes in logs or exports. Codes are secrets when unredeemed `[INFERENCE]`.
- **Acceptance:** A code created in test mode can be redeemed once.

**B-10. Reports: MRR, churn, trials** (Phase 3, M, medium)
- **Data:** `subscriptions` mirror and Stripe analytics ([Cited, not fetched](https://docs.stripe.com/billing/subscriptions/analytics.md)).
- **Actions and guards:** Role `owner` or `billing`. Read-only.
- **Pitfall:** MRR definitions differ between tools. State the definition on the page (for example, monthly-normalized, excludes trials and comps) and reconcile monthly against Stripe `[INFERENCE: definition is a proposal]`.
- **Acceptance:** MRR on the page matches a Stripe report for a test set of subscriptions.

**B-11. Dunning view** (Phase 2, S, low)
- **Stories:** Billing sees who is past due and what Stripe is doing about it.
- **Data:** `subscriptions` past due, Stripe invoice status. Stripe Smart Retries are on by default for new accounts (Cited, not fetched, [revenue recovery](https://docs.stripe.com/billing/revenue-recovery.md)).
- **Actions and guards:** Read-only. Manual retries are not offered (they can conflict with Smart Retries).
- **Acceptance:** Shows the invoice, next attempt, and grace end.

**B-12. Webhook event viewer** (Phase 2, S, medium)
- **Data:** `stripe_events` (0015).
- **Actions and guards:** Role `owner` or `billing`. Read-only. Replay is out of scope.
- **Privacy:** Payloads contain customer data. Show event type, object ID, time, and processing result. Full payload only behind step-up and logged `[INFERENCE: design choice]`.
- **Acceptance:** Shows the last 200 events with status.

### 5.5 Organizations and API keys

**G-1. Organization list and detail** (Phase 2, S, low)
- **Routes:** `/admin/orgs`, `/admin/orgs/[id]`.
- **Data:** `organizations`, `organization_members`, `organization_audit` (0026).
- **Actions and guards:** Read-only. Role `support` or `owner`.
- **Privacy:** Member DIDs shown. No emails.
- **Acceptance:** Shows members and last 50 org audit rows.

**G-2. API key list** (Phase 2, S, low)
- **Data:** `api_keys` (0001). Key value is never stored or shown `[INFERENCE: confirm hash storage]`.
- **Actions and guards:** Role `support` or `owner`. Read-only.
- **Acceptance:** Shows key ID, label, created, last used (if stored; Unknown).

**G-3. Key revoke** (Phase 2, S, medium)
- **Actions and guards:** Role `support` or `owner`. Step-up. Reason required.
- **Audit:** `api_key_revoked` in `admin_actions` and a matching `organization_audit` row when the key belongs to an org `[INFERENCE: dual write is a design choice]`.
- **Acceptance:** A revoked key fails on the next request.

**G-4. Domain restriction view** (Phase 2, S, low)
- **Data:** `key_domains_changed` events in `organization_audit`, plus key domain settings.
- **Acceptance:** Read-only history.

### 5.6 Support tooling

**S-1. Support queue** (Phase 2, M, low)
- **Stories:** Support tracks requests from users.
- **Data:** New `admin_tickets` table or Unknown whether an external helpdesk is used `[INFERENCE: no helpdesk integration found in repo]`. Decision needed (open question 9).
- **Acceptance:** Decision made before build.

**S-2. Canned replies** (Phase 2, S, medium)
- **Stories:** Support sends the same wording for common cases.
- **Data:** New `admin_templates` table (section 6). Model: Ozone's email templates, which store the template name and comment in the event log but not the email text ([Fetched](https://raw.githubusercontent.com/bluesky-social/ozone/main/docs/userguide.md)).
- **Actions and guards:** Create and edit: `owner`. Send: `support` or `moderator`. Sending uses the existing notice pipeline where possible (`notice_emails`, 0013) `[INFERENCE]`.
- **Audit:** `notice_sent` (existing) with template name in `notice_template`.
- **Acceptance:** A template with a placeholder cannot be sent until the placeholder is filled (matches Ozone behavior).

**S-3. Support lookup from a ticket** (Phase 2, S, low)
- Depends on S-1. Lookup flow is A-1.

### 5.7 Content and settings

**C-1. Feature flags** (Phase 2, S, medium)
- **Data:** `site_settings` (0046) extended with a flags key set, or new `admin_flags` table `[INFERENCE: decide at build]`.
- **Actions and guards:** Role `owner`. Step-up. Reason required.
- **Audit:** `settings_change` (existing) with before and after values.
- **Acceptance:** A flag change applies without a deploy and is audited.

**C-2. Limits and over-limit avatar** (already built)
- **Routes:** `/admin/settings` (merged in #369).
- **Data:** `site_settings`, `site_assets` (0046).
- **Actions and guards:** Existing. Role `owner` only `[INFERENCE: confirm current guard]`.
- **Acceptance:** No change in Phase 1 to 3 except the role check.

**C-3. Announcements** (Phase 3, S, low)
- **Data:** `site_settings` key with start and end times.
- **Actions and guards:** Role `owner` or `support`. Audit as `settings_change`.
- **Acceptance:** Banner shows in the window and then stops.

**C-4. Effect offers** (already built)
- **Routes:** `/admin/effects`. Built under #308 (closed), migration 0043.
- **Actions and guards:** Existing. Role check added in Phase 2.
- **Acceptance:** Offers still work after the role change.

### 5.8 Compliance

**K-1. Audit log search** (Phase 1, S, low)
- **Routes:** `/admin/audit` (exists). Add filters: actor, action, target DID, date range, and a link from each row to the account.
- **Data:** `admin_actions`.
- **Actions and guards:** Role `owner` or `auditor`. Read-only.
- **Privacy:** Reveal rows (`reveal_image`) are visible to `owner` and `auditor` only.
- **Acceptance:** Filters combine. Export is K-4 or R-1.

**K-2. Data request tracker** (Phase 3, M, medium)
- **Stories:** Support tracks each access, export, deletion, and correction request with its due date.
- **Data:** New `admin_data_requests` table (section 6).
- **Deadlines (Cited, not fetched):** California's CCPA regulation requires confirming a request within 10 business days, responding within 45 calendar days, and extending once to 90 days with notice ([11 CCR 7021](https://www.law.cornell.edu/regulations/california/11-CCR-7021)). GDPR Article 12(3) requires a response within one month, extendable by two more months ([Art 12](https://gdpr-info.eu/art-12-gdpr/)). Applicability depends on counsel `[INFERENCE: applicability Unknown]`.
- **Actions and guards:** Create: `support`. Close and extend: `owner`. Identity check recorded by method, not by document contents.
- **Audit:** `data_request_*` events.
- **Acceptance:** Due dates shown. Overdue requests are flagged on the overview (O-1).

**K-3. Retention view** (Phase 3, S, low)
- **Stories:** Owner sees how long each record class is kept.
- **Data:** Existing rules: logs 90 days or 5 GB; `billing_customers` and `subscriptions` 7 years after deletion; bug report screenshots 90 days; `profile_view_counters` without IP or UA. `admin_actions` retention: Unknown.
- **Acceptance:** A table of record classes with retention and source. Unknown rows say Unknown.

**K-4. Evidence preservation status (child-safety)** (Phase 3, S, high)
- **Stories:** Child-safety reviewer sees that evidence is held under 18 U.S.C. 2258A.
- **Data:** Case state from the review portal (0031). No new evidence store is proposed.
- **Rule:** The statute requires preservation for one year after the CyberTipline report (verified). Access must be limited `[INFERENCE: the limited-access requirement in subsection (h)(3) was not checked]`. Counsel to confirm.
- **Actions and guards:** Role `child-safety`. Read-only. No reporting from this page.
- **Audit:** Existing reveal logging.
- **Acceptance:** Status shows "held until" date from the case, and nothing else.

**K-5. NCMEC reporting** (not scheduled)
- Blocked on counsel ([docs/moderation-v2.md](moderation-v2.md)). The portal will show status only until counsel decides (open question 8).

### 5.9 Reporting and CSV export

**R-1. CSV export of admin tables** (Phase 2, S, medium)
- **Data:** Usage (U-1, U-2), subscriptions (B-1), accounts (A-2). Masked DIDs by default. No email, no notes, no payloads.
- **Actions and guards:** Role `owner`, `billing`, or `auditor`. Rate limit `export` (5 per hour per DID, 20 per hour per IP).
- **Audit:** `export_created` with table, filters, and row count. Not the file.
- **Privacy:** Escape formula characters (`=`, `+`, `-`, `@`) in cells to prevent spreadsheet injection `[INFERENCE: standard CSV hardening]`.
- **Acceptance:** Output matches the view for a fixture. No notes or payloads appear.

**R-2. Digest** (existing, extend in Phase 4, S, low)
- **Data:** `moderation_digest_runs` (0031), `moderation_digest_recipients` (0049). Sent at 13:00 UTC and contains counts only, no images, account identifiers, or report text ([docs/moderation-v2.md](moderation-v2.md)).
- **Acceptance:** Any added billing digest keeps the same rule (counts only).

### 5.10 Portal security

**P-1. Role model and guard** (Phase 1, M, high)
- Section 4. Required before any Phase 2 write.

**P-2. Per-admin TOTP and step-up** (Phase 1, M, high)
- Section 4.3 and 4.6. Required before any Phase 2 write.

**P-3. Session idle timeout and own-session list** (Phase 1, S, medium)
- Section 4.4.

**P-4. Rate limits** (existing)
- `adminAction` 120 per 10 min per DID. Keep. Add per-route limits for search (A-1) `[INFERENCE: value TBD]`.

**P-5. Cache and indexing** (existing, keep)
- `/admin` sends `Cache-Control: no-store` and `noindex` ([spec line 639](spec/blueyvatar-product-spec-v16.md)). Extend to all `/admin/**` routes and add a test.

**P-6. Break-glass access** (Phase 1, S, medium)
- Owner DIDs in `ADMIN_DIDS` work without the table (section 4.2). Break-glass use is logged `[INFERENCE: design choice]`.

**P-7. Anomaly alerts** (Phase 3, S, low)
- Alert owner on: new role grant, TOTP reset, step-up failure burst, export spike, many lookups by one admin.

---

## 6. Data model changes (proposals)

No SQL in this PR. Descriptions are for design review. Migration numbers are assigned at PR time.

| Table (proposed) | Migration (proposed) | Purpose | Key columns (prose) | Notes |
|---|---|---|---|---|
| `admin_roles` | 0053 | Role grants | DID, role, granted_by, granted_at, revoked_at, reason | Unique on DID plus role where not revoked. Append-only history by keeping revoked rows |
| `admin_totp` | 0053 | Per-admin TOTP | DID (key), encrypted secret, key version, enrolled_at, revoked_at | Secret encrypted with the token-encryption helper. Replay guard reuses `admin_totp_used` |
| `admin_sessions` (columns) | 0053 | Idle timeout, step-up | Add `last_seen_at`, `stepped_up_at`, IP hash | Existing rows keep working with nulls |
| `admin_notes` | 0054 | Account notes (A-4) | Subject DID, author DID, body, visibility, created_at | Append only. Corrections are new rows |
| `admin_grants` | 0055 | Comps and grace extensions (B-4, B-6) | DID, kind (comp, grace_extension), tier, starts_at, ends_at, reason, granted_by, revoked_by, revoked_at | `planFor` and `effectiveTier` must read it. Needs owner approval |
| `usage_license_daily` | 0056 | Per-license transform and bytes (U-4) | License ID, day, meter, count, bytes | Idempotent writer keyed by day, meter, and request ID `[INFERENCE]` |
| `api_key_usage_daily` | 0057 | Per-key usage (U-5) | Key ID, day, meter, count | No key value stored |
| `admin_data_requests` | 0058 | Data requests (K-2) | Subject DID, kind, received_at, due_at, status, verification_method, closed_at | Overdue flag from due_at |
| `admin_templates` | 0059 | Canned replies (S-2) | Name, locale, body, active, created_by | Placeholder check before send |
| `admin_approvals` | 0060 | Two-person approval (B-7, B-8, A-10) | Action, payload hash, requested_by, approved_by, expires_at | Approver must differ from requester |
| `admin_flags` (or `site_settings` keys) | 0061 | Feature flags (C-1) | Key, value, updated_by, updated_at | Decide at build (see C-1) |

Also:
- `admin_actions` gets no schema change for the new event names, but the CHECK constraint in `0046_site_settings.sql` must be replaced again for the new action types (pattern used in `0043` and `0046`). This is a clean cutover: list every new action name in one migration.
- No table is dropped in this plan. `PLUS_DIDS` and the `ADMIN_DIDS` fallback are removed in code, then env, after the migration (section 4.7).
- Retention for each new table: Unknown until counsel decides (open question 7).

---

## 7. Phased roadmap

### 7.1 Phases

| Phase | Scope | Size (total) | Depends on | Exit criteria |
|---|---|---|---|---|
| 1. Read-only | O-1, O-2, U-1, U-2, U-3, A-1, A-2, A-3, A-5, B-1, B-2, B-3, B-5, K-1, P-1 (read paths), P-2, P-3, P-5, P-6 | M to L | Lane L0 (guard and roles) | Read pages live on staging for owner and support. No writes |
| 2. Reasoned writes | A-4, A-6, A-7, A-8, B-4, B-6, B-11, B-12, G-1 to G-4, S-1, S-2, C-1, R-1, U-4 | M to L | Phase 1 done. Migration 0053 to 0056 | Every write has reason, audit, step-up. Staging QA suite S09 passes |
| 3. Money and compliance | A-9, A-10, B-7, B-8, B-9, B-10, K-2, K-3, K-4, U-5, P-7, C-3 | L | Phase 2. Counsel input (K-2, K-4, A-10) | Two-person approval live. Counsel sign-off on retention and preservation |
| 4. Nice to have | U-6, R-2 extensions, per-reviewer caps, dashboards for trial conversion | S to M | Phases 1 to 3 | Owner accepts the list |

Sizes: Phase 1 is about 10 to 14 small or medium issues. Phase 2 is about 12 to 16. Phase 3 is about 8 to 10. Estimates are `[INFERENCE]`.

### 7.2 Issues to open

Titles are proposals. Open them only after owner approval of this plan.

**Phase 1**
1. `admin: role model and guard (admin_roles, requireRole)`: table, bootstrap from `ADMIN_DIDS`, guard changes.
2. `admin: per-admin TOTP enrollment and step-up`: `admin_totp`, step-up window, enrollment flow.
3. `admin: session idle timeout and own-session list`: `last_seen_at`, idle check, list page.
4. `admin: overview dashboard`: cards from O-1 with "Unknown" handling.
5. `admin: job and webhook health page`: O-2.
6. `admin: usage by license and by DID reports`: U-1, U-2, U-3.
7. `admin: account search by handle, DID, and email hash`: A-1 with hash helper.
8. `admin: account list and extended detail`: A-2, A-3, A-5; redirect from `/admin/account`.
9. `admin: subscription list, detail, grace view, portal link`: B-1, B-2, B-3, B-5.
10. `admin: audit search filters`: K-1.
11. `admin: move moderation home to /admin/moderation`: route change with redirect.

**Phase 2**
12. `admin: account notes`: `admin_notes`, A-4.
13. `admin: session view and revoke`: A-6.
14. `admin: suspend and unsuspend from account page`: A-8 reusing case action.
15. `admin: comps via admin_grants`: B-6 and `planFor` change; retire `PLUS_DIDS` later.
16. `admin: grace extension`: B-4 and `effectiveTier` change.
17. `admin: dunning view and webhook event viewer`: B-11, B-12.
18. `admin: organization list and API key view and revoke`: G-1 to G-3.
19. `admin: support queue decision and canned replies`: S-1 (after decision), S-2.
20. `admin: feature flags`: C-1.
21. `admin: CSV export of admin tables`: R-1.
22. `delivery: license-level transform and bytes meter`: U-4, in `apps/delivery`.

**Phase 3**
23. `admin: admin-triggered user export`: A-9.
24. `admin: account deletion from portal with step-up and two-person approval`: A-10.
25. `admin: credits and refunds via Stripe credit notes`: B-7, `admin_approvals`.
26. `admin: subscription plan change via Stripe`: B-8.
27. `admin: coupons and promotions`: B-9.
28. `admin: MRR, churn, trial reports`: B-10 with stated definitions.
29. `admin: data request tracker`: K-2, `admin_data_requests`.
30. `admin: retention view`: K-3.
31. `admin: child-safety evidence status`: K-4, after counsel review.
32. `admin: per-API-key usage`: U-5, `api_key_usage_daily`.
33. `admin: security anomaly alerts`: P-7.

**Phase 4**
34. `admin: usage spike detection`: U-6.
35. `admin: announcements`: C-3.
36. `admin: digest extensions`: R-2.

### 7.3 Parallel lanes and file ownership

Lanes can run in parallel only after Lane L0 merges. Each lane owns its files. No lane edits `packages/core` barrel (`packages/core/src/index.ts`). New shared code goes in subpath modules.

| Lane | Owns (paths) | Depends on | Can run with |
|---|---|---|---|
| L0 Foundation | `apps/web/lib/admin/guard.ts`, `apps/web/lib/admin/config.ts`, `apps/web/lib/admin/session.ts`, `apps/web/lib/admin/totp.ts`, `apps/web/lib/admin/roles.ts` (new), `packages/core/src/admin/roles.ts` (new subpath), migration 0053 | none | nothing else in admin (merges first) |
| L1 Overview | `apps/web/app/admin/overview/`, `apps/web/lib/admin/overview/` | L0 | L2, L3, L4, L7 |
| L2 Usage | `apps/web/app/admin/usage/`, `apps/web/lib/admin/usage/`, `packages/core/src/admin/usage.ts` (new) | L0 | L1, L3, L4, L7; U-4 is in L8 |
| L3 Accounts | `apps/web/app/admin/accounts/`, `apps/web/lib/admin/accounts/`, `packages/core/src/admin/accounts.ts` (new) | L0 | L1, L2, L4, L7 |
| L4 Billing | `apps/web/app/admin/billing/`, `apps/web/lib/admin/billing/`, `packages/core/src/admin/billing.ts` (new) | L0 and migration 0055 for B-4, B-6 | L1, L2, L3, L7 |
| L5 Support | `apps/web/app/admin/support/`, `apps/web/lib/admin/support/`, `packages/core/src/admin/notes.ts` (new) | L0, L3 (account page links) | L6, L7 |
| L6 Compliance | `apps/web/app/admin/compliance/`, `apps/web/lib/admin/compliance/` | L0, legal input | L5, L7 |
| L7 Reporting | `apps/web/app/admin/reports-export/`, `apps/web/lib/admin/export/` | L2, L3, L4 (reads only) | L1, L5, L6 |
| L8 Delivery meter | `apps/delivery/src/usage.ts`, `apps/delivery/src/pg-store.ts`, migration 0056 | none (separate app) | Any admin lane |
| L9 Settings | `apps/web/app/admin/settings/`, `apps/web/app/admin/effects/`, `apps/web/lib/admin/settings/` | L0 | Any |

Conflicts to watch:
- `apps/web/lib/admin/moderation.ts` (`accountSummary`) is read by L3 and by the moderation pages. Split reads into `apps/web/lib/admin/accounts/` and leave `moderation.ts` as is.
- `apps/web/lib/audit-log.ts` and the `admin_actions` CHECK constraint: one lane (L0) owns the migration that lists every new action name, so other lanes do not collide.
- `apps/web/lib/billing/webhook.ts` is owned by the billing area and is not edited by admin lanes. Admin writes reach Stripe through the API and come back through the webhook.
- `packages/core/src/billing.ts` (`effectiveTier`, `planFor`) is changed only in L4, after the owner approves grants (open questions 5, 6).

---

## 8. Testing and rollout

### 8.1 Tests per layer

| Layer | What to test | Tool and notes |
|---|---|---|
| Subpath pure logic | Role checks, TOTP step windows, hash helper, CSV escaping, MRR definition, grace math | Unit tests in the package, deterministic time |
| Database functions | Grants with expiry, notes append-only, session revoke on next read, replay guard | Integration tests against a test DB |
| Server actions | Each write calls `requireRole`, `requireStepUp`, and `recordAction`. A missing role returns `notFound()` | Test per action. Negative tests for each role |
| Routes | `/admin/**` returns 404 to non-admins, `no-store` and `noindex` headers, redirects from old routes | Route tests |
| Stripe | Actions create the right objects in test mode with idempotency keys | Test mode only. No live keys |
| UI | Step-up prompt, lockout message, masked values | Browser tests for critical paths |
| Staging QA | Suites in `testing/` (section 8.2) | Staging only |

Do not write tests that only check a source string or a default. Each test should catch a consumer-visible bug, such as an unauthorized write or a leaked email.

### 8.2 QA plan in `testing/`

The existing plan has suites S00 to S07, 77 rows in `testing/test-plan-v5.tsv`, and rules in `testing/rules/rules-v5.tsv` (R1 to R10). Rule R1 keeps S03 read-only. S07 writes only to a disposable account.

Proposed new suites (for the QA plan owner to add):

| Suite | Scope | Account | Writes |
|---|---|---|---|
| S08 Admin read-only | Overview, usage, account search and detail, subscription list and detail, audit search, role gating (each role sees only its pages) | Staging admin accounts, one per role | No |
| S09 Admin writes | Notes, session revoke, grace extension, comps, flag change, CSV export, step-up prompts, TOTP enrollment | Disposable account only, like S07 | Yes (disposable only) |
| S10 Admin money | Stripe test-mode credit note, portal link, coupon, two-person approval | Stripe test mode, disposable customer | Yes (test mode only) |

Add rules for S08 to S10 to `testing/rules/` in the same way R1 covers S03. Known issues go in `known-issues-v1.tsv` `[INFERENCE: file exists]`.

### 8.3 Rollout

1. **Staging first.** `blueyvatar-web-staging` already has `ADMIN_DIDS` and `ADMIN_TOTP_SECRET` (names only). Migration steps in section 4.7 run on staging first.
2. **Gating.** Two switches: the existing `adminEnabled()` kill switch, and a new per-area flag (C-1 mechanism, or an env flag until C-1 exists) `[INFERENCE]`. Each phase ships behind its flag. Roles grant access per area, not all at once.
3. **Owner checks on staging** (must be done by the owner, not by agents):
   - Enroll per-admin TOTP for each staging admin. Confirm a wrong code is rejected and a reused code is rejected.
   - Lock out after 5 wrong codes and confirm the 15 minute lockout.
   - Confirm the session ends at 30 minutes and at the idle timeout.
   - Revoke a session from another admin's view and confirm the next request fails.
   - Grant and remove a role. Confirm the audit row and that the role check changes.
   - Run one comp in test mode and confirm expiry.
   - Run one credit note in Stripe test mode and confirm the mirror after the webhook.
   - Export a CSV and confirm no email, note, or payload is in it.
   - Confirm `/admin/**` is `noindex` and `no-store` and absent from robots.
   - Break-glass login with the owner DID still works if the table is empty.
4. **Production.** Only after the owner signs off the staging checks. Production migration uses the same steps. No Fly or Infisical action is part of this plan PR.

---

## 9. Open questions for the owner

Each question has a recommended default. The default applies if the owner does not answer.

| # | Question | Recommended default |
|---|---|---|
| 1 | Which roles exist, and who holds each? Who is child-safety? | Six roles in section 4.1. Child-safety held by the owner and one named reviewer. Owner not the only child-safety reviewer |
| 2 | Enroll per-admin TOTP now, before any non-owner role? | Yes. Required before a second role is granted |
| 3 | Idle timeout value | 10 minutes idle, 30 minutes absolute |
| 4 | IP allowlist: on or off? | Off. Optional owner-only list later |
| 5 | Comps: Stripe coupons or local `admin_grants`? | Local `admin_grants` with expiry for comps. Stripe coupons only for public promotions |
| 6 | Build the license-level bandwidth meter now? | Yes, before any overage billing. It is required for usage-based billing and is a separate lane (L8) |
| 7 | Retention for `admin_actions` and `admin_notes` | Keep until counsel sets a period. Unknown until then |
| 8 | Is NCMEC reporting in scope for the portal? | No. Portal shows case status only until counsel decides |
| 9 | Is there a helpdesk or ticket system for support? | Unknown in repo. Default: no support queue in Phase 2 until the owner decides |
| 10 | Is user impersonation in scope? | No, in Phases 1 to 3 |
| 11 | Keep the 7-day past-due grace? | Keep 7 days as the default. Owner has not approved the number (`stripe-v1.md`) |
| 12 | Move the moderation home from `/admin` to `/admin/moderation`? | Yes, with a redirect. Makes room for `/admin/overview` |
| 13 | Two-person approval for credits, refunds, deletes, and plan changes: at what amount? | Approval required for any credit or refund above a threshold the owner sets. Threshold Unknown. Deletes always need two owners |
| 14 | Per-API-key usage: build now or later? | Phase 3, after the counter design is agreed |
| 15 | Retire `PLUS_DIDS` after comps move to `admin_grants`? | Yes, after one release of overlap |
| 16 | Who is the second owner for approvals? | Unknown. Owner to name |

---

## 10. Risks and pitfalls

| # | Risk | Source | Mitigation |
|---|---|---|---|
| 1 | Shared TOTP secret compromise affects every admin | Verified (`config.ts`) | Per-admin TOTP (4.3). Rotate the shared secret at migration step 4 |
| 2 | Role changes need a redeploy | Verified (`ADMIN_DIDS` env) | `admin_roles` table with audit (4.2) |
| 3 | Lockout of all admins by bad DB state | `[INFERENCE]` | Keep owner break-glass in `ADMIN_DIDS` (4.2, P-6) |
| 4 | Route without a role check | Design | Route tests for each role (8.1). Lint rule proposed `[INFERENCE]` |
| 5 | Revocation lag | Clerk, Cited, not fetched | Admin sessions already check the DB per read (verified). Keep it that way |
| 6 | Impersonation toggle does not end sessions | Clerk, Cited, not fetched | No impersonation (section 1) |
| 7 | Credit note does not restore a comp or tier | Stripe, Cited, not fetched | Separate audited action for each (B-7, B-8) |
| 8 | Credit or refund sent twice | `[INFERENCE]` | Idempotency keys on every Stripe write. Two-person approval above threshold (13) |
| 9 | Local MRR differs from Stripe | Cited, not fetched (Stripe analytics) | State the definition. Reconcile monthly (B-10) |
| 10 | Stripe Smart Retries on by default for new accounts | Cited, not fetched (revenue recovery) | Dunning view is read-only (B-11). No manual retries |
| 11 | Stripe Customer Portal defaults (cancel on, downgrades immediate) | Cited, not fetched (portal docs) | Owner reviews portal config before B-5 goes live |
| 12 | Automatic suspension disrupts users during an outage | `[INFERENCE]` | No automatic suspension. Manual only (A-8) |
| 13 | Usage spikes from re-processing images | `[INFERENCE]` | Writers are idempotent (U-4). Spike alerts are informational (U-6) |
| 14 | Moderator exposure: reveals and actions are logged with names | Ozone privacy section, Fetched; `docs/moderation-v2.md` "per-reviewer exposure caps undecided" | Caps decided before Phase 4. Shared or pseudonymous moderator accounts are an owner option |
| 15 | Legal preservation under 2258A: one-year retention and access limits | Statute, Fetched (1 year); access limits `[INFERENCE]` | Status only in portal (K-4). Counsel reviews before release |
| 16 | Deadlines missed for data requests | 11 CCR 7021 and GDPR Art 12, Cited, not fetched | Tracker with due dates (K-2) and overview flag (O-1) |
| 17 | Extension notice missed under CCPA | 11 CCR 7021, Cited, not fetched | Tracker records the notice date |
| 18 | Backups keep deleted data | Unknown. ICO erasure guidance could not be fetched (HTTP 403) | Counsel to set backup policy. Unknown until then |
| 19 | Log retention is short; audit must not depend on logs | `log-retention-v2.md`, Doc | Audit rows live in DB (`admin_actions`). Counters for usage, not logs |
| 20 | IP allowlist gives false confidence | `[INFERENCE]` | Optional, not a control on its own (4.5) |
| 21 | Email lookup reveals whether an address has an account | Spec line 386 pattern, Doc | Same response shape to roles without lookup. Hash input only (A-1) |
| 22 | Stale billing data shown as current | `webhook.ts` `isStale`, Code | Last-synced time on every billing view (B-2) |
| 23 | Stripe promo codes leaked in logs or exports | `[INFERENCE]` | No codes in logs or CSV (B-9, R-1) |
| 24 | Export formula injection in CSV | `[INFERENCE]` | Escape formula characters (R-1) |
| 25 | Staging and production drift | `[INFERENCE]` | Same migrations and flags on both. Owner checks on staging (8.3) |
| 26 | Scope creep into atproto writes or impersonation | Section 1 | Non-goals listed. Owner approval required to change |

---

## Appendix A. Market research sources

| Source | URL | Used for | Status |
|---|---|---|---|
| Ozone user guide | https://github.com/bluesky-social/ozone/blob/main/docs/userguide.md | Queues, actions, email templates, moderator privacy | Fetched (raw) |
| Ozone API | https://github.com/bluesky-social/ozone/blob/main/docs/api.md | Roles (triage, moderator, admin), subject types | Cited, not fetched |
| 18 U.S.C. 2258A | https://www.law.cornell.edu/uscode/text/18/2258A | Preservation period, no monitoring duty | Fetched |
| 11 CCR 7021 | https://www.law.cornell.edu/regulations/california/11-CCR-7021 | Request deadlines | Cited, not fetched |
| GDPR Art 12 | https://gdpr-info.eu/art-12-gdpr/ | Response timing | Cited, not fetched |
| DSA Art 17 (statement of reasons) | https://socialmediatransparency.org/dsa/glossary/statement-of-reasons | Notice of action content | Secondary source. EUR-Lex fetch failed. Cited, not fetched |
| OWASP Authorization | https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html | Deny by default | Cited, not fetched |
| OWASP Top 10 2025 A01 | https://owasp.org/Top10/2025/A01_2025-Broken_Access_Control | Access control | Cited, not fetched |
| OWASP Session Management | https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html | Session design | Cited, not fetched |
| OWASP Logging | https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html | Audit content | Cited, not fetched |
| NCSC admin interfaces | https://www.ncsc.gov.uk/collection/secure-system-administration/protect-your-administration-interfaces | Admin hardening | Cited, not fetched |
| Clerk impersonation | https://clerk.com/docs/guides/users/impersonation.md | Impersonation pitfall | Cited, not fetched |
| Clerk sessions | https://clerk.com/articles/how-to-secure-monitor-and-revoke-user-sessions-with-clerk-2.md | Revocation lag, reverification windows | Snippet only |
| Stripe revenue recovery | https://docs.stripe.com/billing/revenue-recovery.md | Dunning, Smart Retries | Cited, not fetched |
| Stripe Smart Retries | https://docs.stripe.com/billing/revenue-recovery/smart-retries.md | Retry behavior | Cited, not fetched |
| Stripe analytics | https://docs.stripe.com/billing/subscriptions/analytics.md | MRR and churn | Cited, not fetched |
| Stripe credit notes | https://docs.stripe.com/invoicing/dashboard/credit-notes.md | Credits and refunds | Cited, not fetched |
| Stripe portal | https://docs.stripe.com/customer-management/configure-portal.md | Portal defaults | Cited, not fetched |
| imgix billing | https://docs.imgix.com/references/billing-overview | Usage billing model | Cited, not fetched |
| Retool audit logs | https://docs.retool.com/org-users/guides/monitoring/audit-logs | Audit log pattern | Cited, not fetched |
| Cloudinary billing | https://cloudinary.com/documentation/billing_and_plans | Usage credits | Snippet only |
| Cloudinary credits FAQ | https://cloudinary.com/documentation/developer_onboarding_faq_track_credits | Usage credits | Snippet only |
| Auth0 block and unblock | https://auth0.com/docs/manage-users/user-accounts/block-and-unblock-users | Account block pattern | Snippet only |
| Auth0 delete sessions | https://auth0.com/docs/api/management/v2/users/delete-sessions-for-user | Session revoke pattern | Snippet only |

Not verified: ICO erasure guidance (HTTP 403), GDPR Art 17 full text, Gravatar and Libravatar behavior, Forest Admin, Auth0 dashboard impersonation.

Related repo research: `docs/research/verified-account-search-v1.md` (account search, relevant to A-1), `docs/research/org-accounts-v1.md` (organizations, relevant to section 5.5), `docs/research/moderation-research-v1.md` (moderation). Not read in full in this review `[INFERENCE: relevance from file names only]`.

---

## Appendix B. Changes this plan does not make

- No SQL files, no migrations, no code changes.
- No changes to `docs/deploy.md` (it is a deploy index; this plan is not a deploy doc). `docs/` has no plan index, so no index line is added.
- No changelog fragment. This is a docs-only change with no user-visible behavior.
- No Fly, Infisical, or Stripe action. No deploy. No reading of secret values.
