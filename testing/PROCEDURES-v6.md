# Procedures (v6)

Run every command from the repository root (the folder that holds `testing/`). Every command is `pnpm -s qa <command>`; `pnpm -s qa` alone lists them.

The tools read the pages, judge every check and write every result. You never decide Pass or Fail, never count, and never retype a reading.

## PROC-RUN-OUT

The signed-out rows (session `out`). No browser and no agent work per row:

```
pnpm -s qa run-out
```

It fetches each step with no cookies, refuses any host outside the staging list (also after a redirect), judges the checks, saves the readings as evidence and records the result. Rows it cannot run are recorded for you (`Not run`, `Not available`, `Blocked`). Run one row again with `pnpm -s qa run-out --row <row id>`.

To look at one request yourself: `pnpm -s qa fetch '<URL>' [--follow]`. It prints the fields the checks name.

## PROC-OMP

The signed-in rows (session `in`) with omp's relay browser, in the eval tool (JavaScript). A person signs the staging tab in first. Never sign in.

```js
const qa = await import("<repository root>/testing/tools/browser-v1.mjs");
const tab = await browser.open({ name: "qa", app: "relay", target: "https://staging.blueyvatar.com/account" });
await qa.preflight(tab);   // where the tab is and who is signed in; `problems` must be empty
await qa.runIn(tab);       // every signed-in row without a result, in plan order
```

1. `target` adopts the one signed-in staging tab. A subagent must pass `app: "relay"`. Never open, adopt or navigate any other tab.
2. `runIn` returns a report: one line per row, with the failed checks under it. It loads each page, takes the three loads of a `load3` step 3 seconds apart, reads the Console of the first load only, sets and restores the phone width, judges and records. Give the eval cell a long timeout, for example 900 seconds: the waits between loads alone are 6 seconds per three-load row, and the full tier has 26 of those.
3. `await qa.runRow(tab, "<row id>")` runs one row again. The newest line counts.
4. `runIn` stops by itself when a stop rule holds (RUN-RULES section 4) and says why. Tell the user.
5. `runIn` also stops at a row that is done by hand (suite S07) and names it: do PROC-BY-HAND, then call `runIn` again.
6. If the tools changed since the module was imported, start a fresh eval kernel so the new code is loaded.

If a call fails because the tab is gone, follow "If the relay tab drops" in `RUNBOOK-v8.md`.

## PROC-PANE

The signed-in rows with the Claude desktop app's built-in browser pane (tools named `mcp__Claude_Browser__*`), when omp's browser is missing. Never use Claude in Chrome or any other browser.

Once per run: call `tabs_context`. If `browserOpen` is false, call `preview_start` with `url` set to `https://staging.blueyvatar.com/account`. Use the one tab on a staging host. Never open a second tab on staging.

Print a page script with `pnpm -s qa page-script read` (also `viewer`, `hosts`, `header`). Run it in `javascript_tool` unchanged. Do this for each step of the row that `pnpm -s qa next` prints:

- **`load1 <url>` or `load3 <url>`**
  1. If the step ends with `--phone`, call `resize_window` with `preset: "mobile"` first.
  2. `navigate` to the URL. Run the `read` script. If `readyState` is not `complete` or `loadMs` is 0, wait 10 seconds (`computer` action `wait`) and run it again, at most 4 times (rule R2). Keep the last result as it is.
  3. After the first load, call `read_console_messages` with `onlyErrors: true` and keep the text of every entry.
  4. For `load3`: wait 3 seconds, `navigate` to the same URL, run the `read` script; then once more. Exactly three loads.
  5. If the step ended with `--phone`, call `resize_window` with `preset: "desktop"`, then run `window.innerWidth` and keep the number.
  6. The step's reading is `{ "op": "load3", "loads": [<result 1>, <result 2>, <result 3>], "console": ["<entry text>", ...], "restoredInnerWidth": <number, phone rows only> }`.
- **`viewer`, `hosts`, `header`**: run that script on the page the step before it loaded. The step's reading is the script's result.

Write the readings of all steps as one JSON list, in step order, to a file with your file tool (no shell quoting), for example `[ {load reading}, {viewer result} ]`. Then:

```
pnpm -s qa judge <row id> --json-file <file>
```

The tool refuses readings that do not fit the row: a wrong number of loads, a page off staging, or a page other than the one the step prints. Fix the reading and run the command again. If `host` is not a staging host, or the page is `/login`, follow the stop rules in RUN-RULES section 4.

## PROC-BY-HAND

A row whose steps are sentences (suite S07) changes the QA account. It is printed only when a person started the run with the `writes` capability.

1. Do the steps in order in the signed-in tab, one at a time, and nothing that is not in a step.
2. Each step that says "report it as `name`" gives one field. Read counts with PROC-TWO-READS.
3. Always do the steps that put the setting back, even when an earlier step failed (rule R10).
4. Write the fields as one JSON object to a file, for example `{ "before": false, "saved": "Saved.", "after": true, "restored": false }`, then `pnpm -s qa judge <row id> --json-file <file>`.
5. If a control a step names is not on the page, record `Plan mismatch` with PROC-RESULT and say in the note what state the account is in.

Never read, copy or save a secret the page shows.

## PROC-ADMIN-READ

The admin rows (suite S08) are judged by the tools for status, title, h1, load times and Console. The judge reads no page text, so the personal-data and CSV checks are done by hand, once per run, after `runIn` has judged the S08 rows. Read only: never click, type or submit.

1. For each S08 row with a result (`pnpm -s qa list S08`), print its URL with `pnpm -s qa show <row id>`. Navigate the signed-in tab to that URL, let it finish, and run this JavaScript in the tab unchanged:

```js
(() => { const t = document.body.innerText; const n = (re) => (t.match(re) || []).length; return { path: location.pathname, email: n(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g), email_enc: n(/email_enc/g), hex64: n(/\b[0-9a-f]{64}\b/gi) }; })()
```

2. Write the result to a file and save it: `pnpm -s qa save '<row id>-pii.txt' --file <file>`.
3. On `/admin/usage` (row S08-05), run this once in the same tab. It reads the CSV export for period 2026-11 and prints counts and the first line only:

```js
(async () => { const r = await fetch('/admin/usage/export?period=2026-11', { credentials: 'same-origin' }); const s = await r.text(); const lines = s.split(/\r?\n/); const n = (re) => (s.match(re) || []).length; return { status: r.status, contentType: r.headers.get('content-type'), header: lines[0], lines: lines.filter(Boolean).length, email: n(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g), email_enc: n(/email_enc/g), hex64: n(/\b[0-9a-f]{64}\b/gi) }; })()
```

4. Save it: `pnpm -s qa save 'S08-05-csv.txt' --file <file>`. Never save the CSV body or the page text.
5. A pass has every count at 0 on every S08 page, status 200, a content type that starts with `text/csv`, and this header line: `license_id,tier,status,period,origin_resolution,profile_json,included_volume,included_per`. Anything else: `pnpm -s qa result <row id> --result 'Needs review' --note '<which count or field, and its value>'`. A person decides what the reading means.

## PROC-TWO-READS

Read the value, wait 3 seconds, read it again. Same value: that is the reading. Different: wait 3 seconds and read a third time; if the third read differs from both, record the row `Needs review` with PROC-RESULT.

## PROC-RESULT

For the results the judge cannot give (`Needs review`, `Plan mismatch`), and for `Blocked`, `Not available` or `Not run` when the tool did not record them already:

```
pnpm -s qa result <row id> --result 'Plan mismatch' --note '<one line why>'
```

Long text: write it to a file and pass `--note-file <file>`. The tool refuses `Pass` and `Fail` here: those come only from `run-out`, `runIn`, `runRow` and `judge`.

## PROC-KEY

```
pnpm -s qa key '<key>' '<value>' --id <row id>
pnpm -s qa get '<key>'
```

`get` prints the newest value, or `MISSING`.

## PROC-SAVE

The tools save the readings of every judged row as `<row id>-read.json` in the run's evidence folder. To keep something else you read:

```
pnpm -s qa save '<row id>-<short name>.txt' --file <path>
```

The tool refuses empty input and adds `-2`, `-3` when the name exists. Never save a cookie, token, signed link or secret.
