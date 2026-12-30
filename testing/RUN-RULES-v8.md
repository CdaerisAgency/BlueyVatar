# Run rules (v8)

Read this file once at the start of a run. Procedures named `PROC-...` are in `testing/PROCEDURES-v6.md`. Rule texts `R1` to `R10` are printed with the first row of each suite (`pnpm -s qa show <row id> --full` prints them again).

## 1. Words used in rows

- **Run folder**: `testing/results/<run-id>/`. The run id is in `testing/results/current-run.txt`. Evidence is in `testing/evidence/<run-id>/`.
- **Key `X`**: the newest line of `run-values.tsv` whose `key` column is exactly `X` (`pnpm -s qa get 'X'`).
- **Row**: one line of `testing/test-plan-v7.tsv`. Never read the TSV directly: `pnpm -s qa show <row id>`.
- **Session**: `out` rows are fetched signed out by `run-out`. `in` rows run in the one browser tab that a person signed in as the QA account.
- **Step**: one line of a row's steps. `fetch <url>` (signed out), `load1 <url>` (one page load), `load3 <url>` (three loads; `--phone` at phone width), `viewer` (who is signed in), `hosts` (hosts of links and images), `header` (the header's signed-in state), or a sentence you do by hand.
- **Check**: one line the tool judges, `<field> <op> <value>`, for example `title = Pricing | BlueyVatar` or `loadMs max <= 10000`. `2:` in front reads the field from step 2; `all:` from every step; `warn` marks a line that is reported and does not fail the row. The ops are `=`, `!=`, `contains`, `lacks`, `starts`, `ends`, `matches`, `<=`, `>=`, `has`, `has not` (one entry of a list), `is empty`, `is absent`, `is present`.
- **Staging hosts**: exactly `staging.blueyvatar.com`, `img-staging.blueyvatar.com`, `blueyvatar-web-staging.fly.dev`, `blueyvatar-delivery-staging.fly.dev`. Nothing else, not even another `*.fly.dev` or `*.blueyvatar.com` host.

## 2. Safety (stop and report if any line would be broken)

1. Staging hosts only. Never open `blueyvatar.com`, `img.blueyvatar.com`, `blueyvatar-web.fly.dev` or `blueyvatar-delivery.fly.dev`: those are production. If the browser tab is on any host outside the list, the run stops (section 4).
2. Never sign in, sign out, or type a password, code or key. The browser tab was signed in by a person. A sign-in page or an atproto server's authorization page where a row did not expect one means the session is gone: see section 4.
3. Read only. Change nothing on staging unless the row's `requires` names `writes` and key `cap:writes` is `present` (it is `missing` by default, and the tool then records the row `Not available`). The QA account is a real atproto account: a write can reach its home server.
4. Never print, log, save or screenshot a secret, cookie, token, signed link or email code.
5. Never file a GitHub issue. Never change code, git state, Fly, Cloudflare, Stripe, Infisical or database data. Never run `fly` or `infisical`.
6. Keep exactly one browser tab on staging: the relay tab the manager attached, or the pane tab. Never open, adopt or navigate any other tab.
7. Never press a control that sends anything outside staging (bug report, email, appeal, payment) unless the row requires `outside-send` and that key is `present`.
8. Admin rows (suite S08) need key `cap:admin` to be `present`. A person signs the tab in to the admin portal at `/admin/login` with an admin account (email, password, then a code from that admin's authenticator app). The admin account is separate from the atproto QA account. An agent never types the password or the code and never opens `/admin/login` to sign in. The admin session lasts 30 minutes; after it ends, an admin row lands on `/admin/login`. The `/admin` home page runs a moderation sync on every load (`apps/web/app/admin/page.tsx:17`), a write the app makes that no row can avoid.

## 3. The loop

The tools do the rows. Your part is small:

1. Signed-out rows: `pnpm -s qa run-out` (PROC-RUN-OUT). One command for all of them.
2. Signed-in rows: `await qa.runIn(tab)` with omp's browser (PROC-OMP). With the Claude pane, repeat: `pnpm -s qa next`, do the row's steps with PROC-PANE, `pnpm -s qa judge <row id> --json-file <file>`.
3. Do only what a step says, and open only the URL a step prints. A path you saw in a menu, a link, a title or another row is not a step: never open it. The tool refuses readings of a page the step does not print.
4. Pass readings unchanged. Never shorten, fix, count or filter what a script returned.
5. Do not retry a failed step to get a better reading. A row is run again only by the manager's re-check (RUNBOOK-v8.md).
6. Do not end your reply until `pnpm -s qa next` prints `ALL ROWS HAVE A RESULT` or `RUN STOPPED`.

`pnpm -s qa next` records rows that cannot run before it prints a row: a row above the run's tier (`Not run`), a row whose capability is missing (`Not available`), a row whose dependency did not pass (`Blocked`).

## 4. Results

| Result | Meaning | Who records it |
|---|---|---|
| `Pass` | Every check holds (a `warn` line may have failed) | the tool |
| `Fail` | A check does not hold | the tool, with a finding |
| `Needs review` | Reads of a value differ after the third read (PROC-TWO-READS) | you, with PROC-RESULT |
| `Plan mismatch` | The screen does not match a step (a control or page the step names is not there) | you, with PROC-RESULT |
| `Not available` | A capability is missing | the tool |
| `Blocked` | A dependency did not pass | the tool |
| `Not run` | The row is above the run's tier | the tool |

### When to stop the whole run

| Situation | What happens | Continue? |
|---|---|---|
| The browser tab is on a host that is not a staging host | key `Run stopped` = `STOPPED host <host>` | No |
| The tab shows `/login` where a row did not expect it | key `Run stopped` = `signed out` | No |
| Browser tools fail twice in a row | record key `Run stopped` = `browser unavailable` (PROC-KEY, id of the row) | No |
| A fetch is `REFUSED` (a redirect left staging) | it is a reading; the tool judges the row | Yes |
| A step's screen differs from the step | row `Plan mismatch` | Yes |
| The tab shows `/admin/login` where an admin row did not expect it (the admin session ended) | key `Run stopped` = `admin session ended` (PROC-KEY). The omp helper does not stop on this yet: the agent checks the tab's path after each S08 row | No |

The omp helper records the first two by itself. With the pane, record the key with PROC-KEY. After a stop, `pnpm -s qa next` prints `RUN STOPPED`: tell the user why and give the run id. The user clears a mistaken stop with `pnpm -s qa clear-stop --reason '<why>'`.

## 5. Files in the run folder

Each is tab-separated and append-only. The tools write them; never edit them by hand.

- `results.tsv`: `run_id test_id session result url time reading evidence_files root_cause_note finding_id`. The newest line for a row counts.
- `checks.tsv`: `run_id test_id time n check result actual`. One line per check of a judged row: `ok`, `fail` or `warn`, with the value that was read. The lines of a row's newest result share its `time`.
- `findings.tsv`: `finding_id test_id summary steps_to_reproduce expected actual frames needs_root_cause copy_only status reviewer_note issue signature`. One finding per cause: `test_id` lists every row that failed the same way, joined with `;`. The newest line per `finding_id` counts. Status starts as `candidate`, or `known` when `rules/known-issues-v1.tsv` maps the failed check to an open issue. A failure mapped to an issue closed as fixed is a `candidate` whose note starts with `REGRESSION`. The manager changes a status with `finding-update`. Testers never do, and nobody files an issue except a person.
- `run-values.tsv`: `key value test_id time`.

## 6. Placeholders

The tools fill `{WEB}`, `{IMG}`, `{WEBFLY}`, `{DELIVERYFLY}`, `{NOHASH}` (the hash of an address nobody has), `{EMAILHASH}`, `<run timestamp>`, `<digits>`, `<handle>`, `<did>` and `<plain did>` from the run's keys. `<handle>` and `<did>` come from `new-run`, so no row waits for another row to set them.
