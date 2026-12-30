# BlueyVatar staging QA (v7)

A step-by-step test of staging (`https://staging.blueyvatar.com` and `https://img-staging.blueyvatar.com`), run by an agent with tools that do the reading and the judging. The plan is a TSV with one test per row. Each row lists machine steps and check lines; the tools fetch or load the pages, compare what they read with the checks, save the readings as evidence and write the results and findings. The agent starts the run, attaches the signed-in browser tab, and reviews the findings.

An agent starts at `RUNBOOK-v8.md`. Ask it, for example: "Run the staging QA plan in testing/, smoke tier."

## Quick start

```
pnpm -s qa preflight                  # can a run start?
pnpm -s qa new-run --tier smoke       # smoke, core or full
pnpm -s qa run-out                    # every signed-out row, no browser
pnpm -s qa summary
```

Signed-in rows, in omp's eval tool (JavaScript), on a staging tab a person signed in:

```js
const qa = await import("<repository root>/testing/tools/browser-v1.mjs");
const tab = await browser.open({ name: "qa", app: "relay", target: "https://staging.blueyvatar.com/account" });
await qa.runIn(tab);
```

## Files

| File | Purpose |
|---|---|
| `RUNBOOK-v8.md` | Entry point: preflight, start a run, run rows, relay tab drops, resume, manager checks at the end |
| `RUN-RULES-v8.md` | Safety, the loop, the seven results, stop rules, file formats, check syntax |
| `PROCEDURES-v6.md` | Named procedures: `PROC-RUN-OUT`, `PROC-OMP`, `PROC-PANE`, `PROC-BY-HAND`, `PROC-ADMIN-READ` and the small ones |
| `test-plan-v7.tsv` | The plan. Columns: `id, suite, title, tier, session, requires, depends_on, basis, run, checks, rule_ids`. Lines inside `run` and `checks` are separated by ` ¶ ` |
| `rules/rules-v5.tsv` | Rule texts R1 to R10 |
| `rules/suites-v6.tsv` | One note per suite |
| `rules/known-issues-v1.tsv` | Which failed check belongs to which GitHub issue, and whether that issue is open or fixed |
| `tools/qa-v1.mjs` | The one entry point, `pnpm -s qa <command>`. Command names stay the same when a tool file gets a new version |
| `tools/lib-v4.mjs` | Paths, staging host allowlist, capabilities, placeholders, plan rows, the current run |
| `tools/judge-v1.mjs` | Check lines and the judge; turns page readings into fields; Console exclusions |
| `tools/store-v1.mjs` | Writes results, checks, findings (one per cause), keys and evidence; records rows that cannot run |
| `tools/fetch-v4.mjs` | Signed-out request; refuses any non-staging host, also after redirects; reads image pixel sizes |
| `tools/redact-v1.mjs` | What the tools may write or print: `sanitize` runs on every file they write (except `run-values.tsv`) and everything they print; `findLeaks` is the check |
| `tools/scan-v1.mjs` | `pnpm -s qa scan`: looks for signed image paths, DIDs, content ids and hashes in a run, every run (`--all`), or the committed files (`--tracked`, run by CI) |
| `tools/run-out-v1.mjs` | Runs every signed-out row |
| `tools/browser-v1.mjs` | Page scripts, and the omp relay driver for signed-in rows |
| `tools/new-run-v4.mjs`, `preflight-v1.mjs`, `show-row-v4.mjs`, `record-v4.mjs`, `summary-v4.mjs`, `validate-plan-v4.mjs` | The other commands |
| `tools/test/` | Tests of the tools: `pnpm qa:test` |

`results/`, `evidence/` and `qa-local.json` are local only (`testing/.gitignore`): readings can hold account details, and the QA handle is personal data. Runs made with earlier tool versions stay readable by `summary`.

## Commands

`pnpm -s qa` with no command lists them all.

```
pnpm -s qa preflight
pnpm -s qa new-run --tier smoke|core|full [--handle <handle>] [--email-hash <hex>] [--build <commit>]
pnpm -s qa run-out [--suite S01] [--row S01-03]
pnpm -s qa next | show <row id> [--full] | list [suite]
pnpm -s qa judge <row id> --json-file <file>
pnpm -s qa result <row id> --result 'Plan mismatch' --note '<why>'
pnpm -s qa finding-update <finding id> --status candidate|known|retracted|duplicate|filed [--issue <N>] --note '<why>'
pnpm -s qa summary [run id]
pnpm -s qa validate
pnpm -s qa scan [run id] | --all | --tracked
pnpm qa:test
```

## Rows and checks

A row's `run` column lists steps: `fetch <url> [--follow] [--timeout N] [--line 'text']` for signed-out rows; `load1 <url>`, `load3 <url> [--phone]`, `viewer`, `hosts`, `header` for signed-in rows; `do <sentence>` for a write row an agent does by hand.

A row's `checks` column lists what must hold, one line each: `<field> <op> <value>`.

```
status = 200
title = Pricing | BlueyVatar
h2 has not Pro
2:status = 400                        (field of step 2)
all:canonical host = staging.blueyvatar.com
loadMs max <= 10000
warn loadMs max <= 3000               (reported; does not fail the row)
restored = $before                    (compares two fields)
```

Ops: `=`, `!=`, `contains`, `lacks`, `starts`, `ends`, `matches`, `<=`, `>=`, `has`, `has not`, `is empty`, `is absent`, `is present`. `pnpm -s qa fetch <url>` prints the fields a signed-out step gives; `tools/judge-v1.mjs` lists the fields of a page load.

To add a row: add a line to the plan, run `pnpm -s qa validate`, and try it with `pnpm -s qa run-out --row <id>` in a run. A plan change is a new plan version (the next `-vN` file name, set in `tools/lib-v4.mjs`); a run belongs to the plan file it started with.

## Suites (87 rows: 45 signed out, 42 signed in)

| Suite | Rows | What |
|---|---|---|
| S00 | 3 | Wake staging, tab signed in as the QA account, production guard |
| S01 | 20 | Public pages, signed out: site pages, security.txt, hovercard demo, profile card, oEmbed |
| S02 | 10 | Signed-out guards on account, admin and harness routes; framing headers; staging noindex |
| S03 | 19 | Account pages, signed in, read only: h1, title, three load times, Console, server errors, failed requests, broken images, header state |
| S04 | 12 | Image delivery: status, content type, pixel size, cache lifetime; readiness, XML export, QR styles, robohash, search refusal, origin lockdown, linked-email avatar |
| S05 | 9 | Phone width on nine pages: width the page saw, sideways scroll, three loads |
| S06 | 1 | Canonical links name the staging host |
| S07 | 3 | Writes that put back what they change: a visibility setting, a notification setting, an API key. Off unless a person turns on `writes` |
| S08 | 10 | Admin portal (PRs #476 to #479): signed-out redirects; admin pages read only with the admin capability; personal-data and CSV checks by hand; Create your handle, Not available by default |

## Lessons from the 2026-12-05 runs

- A worker opened pages no step printed and recorded results for them.
- A worker ran a full-tier row in a core-tier run and overwrote rows recorded `Not run`.
- An empty evidence file was saved with a wrong count in the reading.
- About 15 findings were invalid or duplicates and could not be retracted.
- Load times on account pages swung from about 1 second to 35 seconds within minutes, so one load decided a row by luck. Rows take three loads.
- The Console count came from the accumulated log of the tab instead of the current page load.
- Two signed-in workers cannot share one tab. One worker at a time drives it.

## Lessons from the 2026-12-06 run, and what version 4 does about each

- 16 failed rows had 5 causes, and a person triaged 17 findings by hand. Findings are now one per cause: a failure joins the finding with the same signature, and `rules/known-issues-v1.tsv` attaches a failure to its issue. A failure of an issue closed as fixed is marked `REGRESSION`.
- A reading said "13 bare, 1 extra, 3 pass" where the saved evidence showed 12, 1 and 4. Nobody counts or judges by hand now: the tool compares readings with check lines, and `Pass` and `Fail` cannot be typed in.
- Evidence was retyped: one page file lacked fields the script returns. The tools save the raw readings themselves.
- A row that failed on its title and its load time got one finding that named only the load time. `checks.tsv` has one verdict per check, and a row attaches to a finding per failed check.
- A finding was filed for a page that the row's step does not load. Findings are created only by the judge, and it refuses readings of a page other than the one the step prints.
- Signed-out rows waited 90 minutes for the browser, because four of them needed the handle and DID that a signed-in row recorded. `new-run` now takes the handle, reads the DID from the profile API, and a signed-out row can no longer depend on a signed-in one.
- Eleven loads took 35.2 to 35.5 seconds and no reading said which request held the page. The page read now reports the slowest request (`slowest`).
- The run could not say which build it tested. Staging publishes no build id, so the run records `--build` when given, else `Unknown`, plus a fingerprint of the build's file names, and `summary` warns when the fingerprint changed during the run.
- The plan changed five days after the run, and the run then looked incomplete (52 of 67). A run belongs to the plan file it started with and takes no results once that file changes.
- S06-02 only re-read the titles other rows recorded and added a duplicate finding. It is gone; `summary` lists the account page titles.

## Lessons from the 2026-12-17 run

- One 502 on an image gave four findings, one per failed check (status, content type, image size, cache lifetime). A failed `status` or `docStatus` is now the cause of the other failed checks on its step: they are listed in that finding's `actual` and get no finding of their own.
- A Console entry was saved with a full signed image URL, and so were the fetch fields (`final url`, `location`, `redirect chain`). The first fix (PR #463) cut path segments of 24 or more characters and missed the 22-character image signature. Now one function (`tools/redact-v1.mjs`) cleans everything the tools write or print: no query, the three identifier segments of an `/img` path cut by shape, identifier-like segments cut, and DIDs, content ids and SHA-256 hashes cut anywhere. The tests run a whole plan against made-up answers full of real-shaped identifiers and fail on any leak in any written file; `summary` warns about leaks in a run's files; CI scans the committed files under `testing/`.

## What changed in the plan on 2026-12-11

- **Rows expect the fixes on main:** canonical links name the staging host (S06-01, PR #431); every account page has its own title (S03 rows, PR #425 and PR #430); account pages load in time (PR #426); the header does not show Sign in to a signed-in person (S03-17, PR #429). Issues #419, #420 and #423 are in the known-issue map as fixed.
- **Stronger checks:** account pages also fail on a 4xx request or a broken image; image rows check the pixel size and the cache lifetime; the profile JSON must carry the run's handle and DID; the public profile's canonical link is checked; the delivery origin's refusal must be `origin_forbidden`.
- **Load time:** the limit stays 10000 ms; a slowest load above 3000 ms is a warning.
- **Console:** the `ERR_NAME_NOT_RESOLVED` exclusion covers only the Cloudflare Insights beacon.
- **New rows:** S04-12 (avatar by linked email hash), S05-04 to S05-09 (phone width), S07-01 to S07-03 (writes).
- **Never run:** S03-18, S04-12 and suite S07 were written from the source and have no recorded run. The S05 rows and the new S03 checks (4xx requests, broken images, slowest request) have not run in a signed-in tab since they were written. The first signed-in run can show a check that is too strict; fix the plan in a new version when it does.

## What changed in the plan on 2026-12-29

- **Corrected expectations:** S02-04 and S02-08 expected a 404 for a signed-out visitor. Every admin route calls `requireAdmin` (`apps/web/lib/admin/guard.ts:15`), which sends a signed-out visitor to `/login` with a 307 (`apps/web/lib/auth.ts:88`). Checked on staging 2026-12-29.
- **New rows:** S03-19 (import avatar page); S08-01 to S08-10 (admin portal, PRs #476 to #479; sign-in "Create your handle", PRs #481 and #482, which is Not available by default).
- **Versions:** test-plan v5 to v6, RUN-RULES v6 to v7, RUNBOOK v6 to v7, PROCEDURES v5 to v6, suites v4 to v5. Known issues: no status changed in this version.
- **Checks by hand:** the judge reads no page text, so the personal-data and CSV checks on the S08 pages are done with PROC-ADMIN-READ.
- **Never run:** S03-19 and S08-01 to S08-10 were written from the source on 2026-12-29 and have no recorded run.

## What changed in the plan on 2026-12-30

- **Admin accounts (PR #487):** admins sign in at `/admin/login` with their own email, password and authenticator code; the atproto QA account is no longer involved. S02-04, S02-08 and S08-01 expect `/admin/login` (h1 "Admin sign-in") where they expected `/login`, and `/admin/login` itself answers 200. S08-02, the S08 suite note, RUN-RULES item 8 and the runbook describe the new sign-in. Checked on staging 2026-12-30.
- **Versions:** test-plan v6 to v7, RUN-RULES v7 to v8, RUNBOOK v7 to v8, suites v5 to v6. PROCEDURES and known issues are unchanged.

## Not covered, and why

- **Avatar upload and delete:** an upload writes a blob and a record to the account's atproto repository, the upload form has rating fields whose labels were not read (Unknown), and a deleted image's copies cannot be recalled.
- **Linking an email:** it needs a code sent by email, and a run never types a code.
- **Profile header image cropper, per-section visibility toggles, admin settings form:** they change data and need a row written from the page. The admin settings page is covered as a signed-out redirect (S02-08).
- **Verified-account search results:** they need an API key the run does not have. The refusal without a key is covered (S04-11).
- **Sign-in and sign-out:** a person signs the tab in; a run never does.
- **Admin license page** (`/admin/usage/license/<id>`): the id appears only as a link on the usage page, and RUN-RULES section 3.3 forbids opening a URL no step prints.
- **Account verification** (`/account/verify`): it redirects to `/account` unless a verification code is pending (`apps/web/app/account/verify/page.tsx:16`).
- **Organization page** (`/account/orgs/<id>`): it needs an organization id.
- **Admin without the owner role on owner pages:** an admin who is not an owner gets a 404 on `/admin/admins` (`requireOwner` in `apps/web/lib/admin/guard.ts`). Testing it needs a second admin account.

## Safety design

- An exact host allowlist instead of a domain suffix: a `*.fly.dev` or `*.blueyvatar.com` rule would admit production.
- Read only by default. Capabilities `writes`, `outside-send`, `origin-secret`, `admin` and `email-hash` start `missing`; only a person turns one on at `new-run`, and `writes` also needs `--disposable-account`.
- Nothing the tools write or print holds a query, a signed image path, a DID, a content id or a SHA-256 hash (`tools/redact-v1.mjs`). The tests check every file a whole run writes, and CI runs `pnpm -s qa scan --tracked`. `run-values.tsv` keeps the run's own keys (the QA DID, the hashes rows use) and is never scanned or pasted.
- The agent never signs in, and the tools stop the run when the tab leaves staging or shows `/login`. They do not stop on `/admin/login` yet (RUN-RULES section 4), so a person watches the tab while the admin code is entered.
