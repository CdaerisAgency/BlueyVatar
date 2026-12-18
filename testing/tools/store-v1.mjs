// Writes a run's files: results.tsv, checks.tsv, findings.tsv, run-values.tsv and the evidence folder. Each file
// is tab-separated and append-only; the newest line for a row, a finding or a key counts.
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { FINDING_COLUMNS, FINDING_STATUS, TIERS, dataSteps, fail, filler, findingStates, isStagingHost, iso, knownIssues, planRows, rowChecks, rowSteps, tsv } from "./lib-v4.mjs";
import { causes, flattenStep, judge, rawProblems, signature } from "./judge-v1.mjs";
import { sanitize } from "./redact-v1.mjs";

const clean = (s) => String(s ?? "").replace(/[\t\r\n]+/g, " ").trim();
// run-values.tsv holds the run's own keys (the QA DID, the hashes rows fill in), so it is the one file written as is.
const append = (run, file, cells) => appendFileSync(join(run.dir, file), cells.map((c) => (file === "run-values.tsv" ? clean(c) : sanitize(clean(c)))).join("\t") + "\n");

/** Newest results.tsv line per row id. */
export function newestResults(dir) {
    const newest = new Map();
    for (const c of tsv(join(dir, "results.tsv")).slice(1)) newest.set(c[1], c);
    return newest;
}

export function setKey(run, key, value, id) {
    append(run, "run-values.tsv", [key, value, id, iso()]);
    run.values.set(clean(key), clean(value));
}

/** Appends one result line and returns its time, which also marks the row's lines in checks.tsv. */
export function addResult(run, row, { result, url = "", reading = "", evidence = "", note = "", finding = "", time = iso() }) {
    append(run, "results.tsv", [run.id, row.id, row.session, result, url, time, reading || "-", evidence, note, finding]);
    return time;
}

/**
 * Records every row that cannot run, so nobody has to: a row above the run's tier (Not run), a row whose
 * capability is missing (Not available), a row whose dependency did not pass (Blocked). Returns the rows still without a result, each with `ready` (its dependencies have results).
 */
export function settle(run, rows = planRows().rows) {
    const done = new Map([...newestResults(run.dir)].map(([id, c]) => [id, c[3]]));
    const tierRun = TIERS.indexOf(run.values.get("Tier run") ?? "full");
    const auto = [];
    const pending = [];
    for (const row of rows) {
        if (done.has(row.id)) continue;
        const deps = row.depends_on.split(/[ ,]+/).filter(Boolean);
        const cap = row.requires.split(/[ ,]+/).filter((c) => c && c !== "none").find((c) => run.values.get(`cap:${c}`) !== "present");
        const dep = deps.find((d) => done.has(d) && done.get(d) !== "Pass");
        let why;
        if (TIERS.indexOf(row.tier) > tierRun) why = ["Not run", "tier"];
        else if (cap) why = ["Not available", `capability ${cap} missing`];
        else if (dep) why = ["Blocked", `dependency ${dep}`];
        if (why) {
            addResult(run, row, { result: why[0], note: why[1] });
            done.set(row.id, why[0]);
            auto.push({ id: row.id, result: why[0], note: why[1] });
        } else pending.push({ row, ready: deps.every((d) => done.has(d)) });
    }
    return { auto, pending };
}

/** Saves text in the run's evidence folder and returns the file name. A re-run keeps the earlier file: the new one gets -2, -3. */
export function saveEvidence(run, name, content) {
    if (!String(content).trim()) fail("REFUSED: the input is empty or only whitespace, so nothing was saved. Check the command that feeds save (it printed nothing) and run it again.");
    mkdirSync(run.evidence, { recursive: true });
    let file = basename(name);
    for (let n = 2; existsSync(join(run.evidence, file)); n++) file = basename(name).replace(/(\.[^.]*)?$/, (ext) => `-${n}${ext}`);
    writeFileSync(join(run.evidence, file), sanitize(content));
    return file;
}

/**
 * Attaches each cause of failure to a finding and returns the finding ids. A row's failed checks are first grouped
 * by cause (judge: causes), so a step that answered 502 gives one finding, not one per check. One finding per cause
 * across the run: a cause joins the finding in this run with the same signature (its row is added to the finding's
 * rows), and a cause that rules/known-issues-v1.tsv maps to an issue joins that issue's finding. An open issue gives
 * status `known`; an issue closed as fixed gives a candidate marked REGRESSION.
 */
function attachFindings(run, row, fails, evidence, steps) {
    const known = knownIssues();
    const ids = new Set();
    for (const { line, follows } of causes(fails, steps.length)) {
        const issue = known.find((k) => k.rows.test(row.id) && k.field.test(line.field));
        const sig = issue ? `issue ${issue.issue}` : signature(line);
        const states = findingStates(run.dir);
        let f = [...states.values()].find((x) => x.signature === sig && x.status !== "retracted");
        if (f) {
            const rows = f.test_id.split(";");
            if (!rows.includes(row.id)) append(run, "findings.tsv", FINDING_COLUMNS.map((k) => (k === "test_id" ? [...rows, row.id].join(";") : f[k])));
        } else {
            f = {
                finding_id: `F-${run.id}-${String(states.size + 1).padStart(2, "0")}`,
                test_id: row.id,
                summary: issue ? issue.summary : `${line.field}: expected ${line.op} ${line.value}`.trim() + `, read ${line.actual}`,
                steps_to_reproduce: steps.map((s, i) => `${i + 1}. ${s.op}${s.url ? " " + s.url : ""}`).join(" "),
                expected: line.text,
                actual: line.actual + (follows.length ? `. Also failed, as a result: ${follows.map((l) => `${l.text} (read ${l.actual})`).join("; ")}` : ""),
                frames: evidence,
                needs_root_cause: "yes",
                copy_only: "no",
                status: issue?.state === "open" ? "known" : "candidate",
                reviewer_note: issue?.state === "fixed" ? `REGRESSION: ${issue.issue} was closed as fixed (${issue.fixed_by})` : "",
                issue: issue?.issue ?? "",
                signature: sig,
            };
            append(run, "findings.tsv", FINDING_COLUMNS.map((k) => f[k]));
        }
        ids.add(f.finding_id);
    }
    return [...ids];
}

/** The values the checks read, as one line for results.tsv, plus the load times and the slowest request when a step has them. */
function readingOf(lines, flats) {
    const parts = new Map();
    for (const l of lines) {
        const targets = l.step === "all" ? flats.map((_, i) => i + 1) : [l.step];
        for (const s of targets) {
            const v = flats[s - 1]?.get(l.field);
            parts.set(`${flats.length > 1 ? `step ${s} ` : ""}${l.field}`, v === undefined ? "(absent)" : v === "" ? "(empty)" : v);
        }
    }
    for (const [i, f] of flats.entries()) for (const k of ["loadMs", "slowest", "time ms"]) if (f.has(k)) parts.set(`${flats.length > 1 ? `step ${i + 1} ` : ""}${k}`, f.get(k));
    return [...parts].map(([k, v]) => `${k}: ${v}`).join("; ").slice(0, 1500);
}

/**
 * Judges a row's raw step readings against its checks and records everything: the raw readings as evidence, one
 * checks.tsv line per check, findings for failed checks, and the result line. Refuses readings that do not fit
 * the row's steps. Returns the verdict.
 */
export function recordJudged(run, row, raw) {
    const fill = filler(run.values);
    const steps = dataSteps(rowSteps(row, fill));
    if (!Array.isArray(raw) || raw.length !== steps.length) fail(`REFUSED: ${row.id} needs readings for ${steps.length} step(s) (${steps.map((s) => s.op).join(", ")}), got ${Array.isArray(raw) ? raw.length : "no list"}.`);
    const problem = rawProblems(steps, raw, isStagingHost);
    if (problem) fail(`REFUSED: ${row.id}: ${problem}`);
    const flats = raw.map(flattenStep);
    const verdict = judge(rowChecks(row, fill), flats);
    const evidence = saveEvidence(run, `${row.id}-read.json`, JSON.stringify(raw, null, 2) + "\n");
    const time = iso();
    for (const l of verdict.lines) append(run, "checks.tsv", [run.id, row.id, time, l.n, l.text, l.status, l.actual]);
    const fails = verdict.lines.filter((l) => l.status === "fail");
    const findings = fails.length ? attachFindings(run, row, fails, evidence, steps) : [];
    addResult(run, row, {
        result: verdict.result,
        url: (steps.find((s) => s.url)?.url ?? "").replace(/[?#].*$/, ""),
        time,
        reading: readingOf(verdict.lines, flats),
        evidence,
        note: fails.map((l) => `${l.text} (read ${l.actual})`).join("; "),
        finding: findings.join(";"),
    });
    return { id: row.id, ...verdict, evidence, findings };
}

/** One line per verdict, for tool output. */
export function verdictText(v) {
    const bad = v.lines.filter((l) => l.status !== "ok");
    return sanitize([`${v.id}  ${v.result}${v.findings.length ? "  " + v.findings.join(" ") : ""}`, ...bad.map((l) => `    ${l.status.toUpperCase()} ${l.text}  (read ${l.actual})`)].join("\n"));
}

/** The manager's change to a finding: appends a full copy of its line with the new status, note and issue. */
export function updateFinding(run, id, { status, note, issue }) {
    const cur = findingStates(run.dir).get(id);
    if (!cur) fail(`${id ?? "finding id required"} is not a finding id in run ${run.id} (the summary lists them)`);
    if (!FINDING_STATUS.includes(status)) fail(`--status must be one of: ${FINDING_STATUS.join(", ")}`);
    let ref = clean(issue ?? cur.issue);
    if (issue !== undefined) {
        if (/^#?\d+$/.test(ref)) ref = "#" + ref.replace("#", "");
        else if (!/^https:\/\/github\.com\/\S+\/issues\/\d+$/.test(ref)) fail("--issue must be an issue number such as 423 or a https://github.com/<owner>/<repo>/issues/<N> link");
    }
    if ((status === "filed" || status === "known") && !ref) fail(`status ${status} needs --issue <N or url>`);
    append(run, "findings.tsv", FINDING_COLUMNS.map((k) => ({ ...cur, status, reviewer_note: note, issue: ref })[k]));
    return `${id} -> ${status}${ref ? " " + ref : ""}`;
}
