# Runbook (v8): how to run the BlueyVatar staging QA plan

You are the manager of a run, or a tester who a manager started. Follow this file in order. Every command runs from the repository root and starts with `pnpm -s qa`.

## Before you start (once)

1. Read `testing/RUN-RULES-v8.md` (safety, the loop, the results, stop rules).
2. Read `testing/PROCEDURES-v6.md`.
3. Run the preflight and fix what it calls a `PROBLEM`:

   ```
   pnpm -s qa preflight
   ```

   It checks node (22 or newer), the plan, that staging answers, that the QA handle resolves, and whether a run is already in progress.
4. A run cannot start without the QA account's handle. `new-run` takes it from `--handle`, then from `testing/qa-local.json` (gitignored), then from the newest earlier run on this machine. To set it once:

   ```json
   { "handle": "<the QA account's handle>", "emailHash": "<optional: SHA-256 hex of an email linked to it>" }
   ```

5. Signed-in rows need one browser tab signed in to `https://staging.blueyvatar.com` as the QA account, by a person. Never sign in yourself. Use omp's relay browser (PROC-OMP), or the Claude desktop app's browser pane (PROC-PANE) when omp's browser is missing. If neither is available, run the signed-out rows and tell the user: the tool records nothing for the signed-in rows until a tab exists.

## Start a run

```
pnpm -s qa new-run --tier <tier>
```

`--tier` is `smoke` (default), `core` or `full`. Smoke runs smoke rows, core runs smoke and core, full runs all. If a run is in progress the tool refuses: resume it instead. A finished run, a stopped run, and a run made with an older plan do not block a new one. A run made with an older plan takes no more results.

Pass `--build <commit>` when you know which commit staging runs. Staging publishes no build id, so without it the run records `Unknown` plus a fingerprint of the build's file names, and the summary warns if staging was redeployed during the run.

Capabilities default to read-only. Only the user turns one on, for example `--cap writes=present --disposable-account`. The write rows (suite S07) change the account, so they are for an account made for testing.

The admin rows (suite S08) also need `--cap admin=present`. Pass it only when the user confirms that a person will sign the tab in at `/admin/login` with a staging admin account (email, password, and authenticator code). An owner adds admin accounts on the Admins page (RUN-RULES section 2, item 8). The admin session lasts 30 minutes.

## Run rows

1. Signed-out rows, all at once, no browser:

   ```
   pnpm -s qa run-out
   ```

2. Signed-in rows. With omp's browser (PROC-OMP):

   ```js
   const qa = await import("<repository root>/testing/tools/browser-v1.mjs");
   const tab = await browser.open({ name: "qa", app: "relay", target: "https://staging.blueyvatar.com/account" });
   await qa.runIn(tab);
   ```

   With the Claude pane, repeat until the tool says the run is complete: `pnpm -s qa next`, PROC-PANE, `pnpm -s qa judge <row id> --json-file <file>`.

The two can run at the same time: the signed-out rows touch no tab.

3. Admin rows (suite S08) need PROC-ADMIN-READ after `runIn` has judged them: the PII and CSV readings, by hand, in the same tab.

### Who drives what

- **Signed-in rows** share one browser tab. One worker at a time drives it. Never start two workers on signed-in rows: they would navigate the same tab and read each other's pages, loads and Console entries.
- **Signed-out rows** need no worker of their own: `run-out` runs them four at a time.

### If the relay tab drops mid-run

Calls fail because the tab was closed or the extension detached. Do this, in order:

1. Re-adopt the same tab with `browser.open({ name: "qa", app: "relay", target })`, where `target` is the signed-in staging target used at the start. Never adopt a tab on any other host.
2. Run `await qa.preflight(tab)`. If `problems` is empty, call `await qa.runIn(tab)` again: it continues with the first row that has no result.
3. If the tab cannot be re-adopted, or it is signed out, stop. Record key `Run stopped` as `browser unavailable` (or `signed out`) with PROC-KEY and tell the user. Never sign in.

## Resuming

If your context fills, end the session. In a new one: read `RUN-RULES-v8.md` and `PROCEDURES-v6.md` again, then run `pnpm -s qa next`. Every result is in the run folder. Do not start a new run to resume.

`pnpm -s qa list [suite]` lists rows with `[x]` and the result for rows that have one.

## At the end (manager)

1. `pnpm -s qa summary` prints the counts, every row that did not pass with its failed checks, failed checks grouped by field, warnings, the account page titles, and the findings (one per cause, with the rows of each).
2. Re-check every `Fail` by running its row again: `pnpm -s qa run-out --row <row id>` for a signed-out row, `await qa.runRow(tab, "<row id>")` for a signed-in one. The newest line counts. If the row now passes and the first failure does not hold, retract its finding:

   ```
   pnpm -s qa finding-update <finding id> --status retracted --note '<why>'
   ```

   A finding lists every row with the same cause. Retract it only when none of its rows still fails.
3. Spot-check at least one `Pass` per suite: open its evidence file (`testing/evidence/<run-id>/<row id>-read.json`) and compare the readings with the checks that `pnpm -s qa show <row id>` prints. If one disagrees, run every row of that suite again.
4. Read the notes of findings that start with `REGRESSION`: the failed check belongs to an issue that was closed as fixed. Say so to the user.
5. Attach an issue that already exists to a finding:

   ```
   pnpm -s qa finding-update <finding id> --status filed --issue <N or url> --note '<why>'
   ```

   When an issue stays open across runs, add a line for it to `rules/known-issues-v1.tsv` so the next run attaches the failure to it by itself.
6. Tell the user: the run id, the staging build line, the counts, the warnings, and each finding's id, status, rows and summary. Findings are candidates; the user decides which become issues.
