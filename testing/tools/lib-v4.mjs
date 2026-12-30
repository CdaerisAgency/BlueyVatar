// Shared constants and helpers for the staging QA tools: paths, the staging host allowlist, capabilities, TSV
// reading, placeholders, plan rows and the current run. Every other tool imports from here.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** testing/ folder, whatever the current directory is. */
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const PLAN = join(ROOT, "test-plan-v7.tsv");
export const RULES = join(ROOT, "rules", "rules-v5.tsv");
export const SUITES = join(ROOT, "rules", "suites-v6.tsv");
export const KNOWN = join(ROOT, "rules", "known-issues-v1.tsv");
export const PROCEDURES = join(ROOT, "PROCEDURES-v6.md");
/** Local, gitignored settings: { "handle": "...", "emailHash": "..." }. Personal data never goes in the repo. */
export const LOCAL = join(ROOT, "qa-local.json");
/** QA_DATA_DIR moves results/ and evidence/ (the tests use it). */
const DATA = process.env.QA_DATA_DIR ? resolve(process.env.QA_DATA_DIR) : ROOT;
export const RESULTS_DIR = join(DATA, "results");
export const EVIDENCE_DIR = join(DATA, "evidence");
export const CURRENT = join(RESULTS_DIR, "current-run.txt");
/** The one command agents type. */
export const QA = "pnpm -s qa";

export const COLUMNS = ["id", "suite", "title", "tier", "session", "requires", "depends_on", "basis", "run", "checks", "rule_ids"];
export const RESULT_COLUMNS = ["run_id", "test_id", "session", "result", "url", "time", "reading", "evidence_files", "root_cause_note", "finding_id"];
export const CHECK_COLUMNS = ["run_id", "test_id", "time", "n", "check", "result", "actual"];
export const FINDING_COLUMNS = ["finding_id", "test_id", "summary", "steps_to_reproduce", "expected", "actual", "frames", "needs_root_cause", "copy_only", "status", "reviewer_note", "issue", "signature"];
export const VALUE_COLUMNS = ["key", "value", "test_id", "time"];
export const FINDING_STATUS = ["candidate", "known", "retracted", "duplicate", "filed"];
/** Pass and Fail come only from the judge. A person or agent may record the other five. */
export const MANUAL_RESULTS = ["Needs review", "Plan mismatch", "Blocked", "Not available", "Not run"];
export const TIERS = ["smoke", "core", "full"];
export const SESSIONS = ["in", "out"];
/** Step words a row's `run` column may use, per session. `do` is a prose step an agent performs by hand. */
export const OPS = { out: ["fetch"], in: ["load1", "load3", "viewer", "hosts", "header", "do"] };

/**
 * Exact hosts a run may open. Production (blueyvatar.com, img.blueyvatar.com, blueyvatar-*.fly.dev without
 * -staging) is never on this list. Sign-in pages are not on it either: a person signs the browser tab in.
 */
export const STAGING_HOSTS = ["staging.blueyvatar.com", "img-staging.blueyvatar.com", "blueyvatar-web-staging.fly.dev", "blueyvatar-delivery-staging.fly.dev"];
export const isStagingHost = (h) => STAGING_HOSTS.includes(h);

/** Capability defaults. `present` means rows that need it run. */
export const CAPS = {
    "signed-in": "present", // the browser tab is signed in to staging as the QA account (S00-02 checks it)
    writes: "missing", // rows that change the account; only for a disposable QA account
    "outside-send": "missing", // rows whose action sends mail or anything else off staging
    "origin-secret": "missing", // direct calls to the delivery Fly origin need a secret header
    admin: "missing", // a person signed the tab in at /admin/login with a staging admin account; new-run is given --cap admin=present (suite S08)
    "email-hash": "missing", // new-run was given the hash of an email linked to the QA account
};
export const CAP_NAMES = ["none", ...Object.keys(CAPS)];

/** A problem the caller reports and exits on. Library code throws it, so the omp eval kernel is never killed by process.exit. */
export class QaError extends Error {
    constructor(message, code = 2) {
        super(message);
        this.code = code;
    }
}
export const fail = (message, code = 2) => {
    throw new QaError(message, code);
};

export const tsv = (f) => readFileSync(f, "utf8").replace(/\r/g, "").split("\n").filter(Boolean).map((l) => l.split("\t"));
export const iso = () => new Date().toISOString();
export const sha256 = (data) => createHash("sha256").update(data).digest("hex");

/** Newest value per key of a run's run-values.tsv. */
export function runValues(dir) {
    const values = new Map();
    for (const [k, v] of tsv(join(dir, "run-values.tsv")).slice(1)) values.set(k, v);
    return values;
}

export const PLACEHOLDERS = ["{WEB}", "{IMG}", "{WEBFLY}", "{DELIVERYFLY}", "{NOHASH}", "{EMAILHASH}", "<run timestamp>", "<digits>", "<handle>", "<did>", "<plain did>"];
const PLACEHOLDER = /\{[A-Z]+\}|<[a-z][a-z ]*>/g;
const ALIAS = { "<handle>": "QA handle", "<did>": "QA did" };
/** Returns a function that fills placeholders from run values. An unknown or unset one is left as written. */
export const filler = (values) => (s) =>
    s.replace(PLACEHOLDER, (m) => {
        if (m === "<plain did>") return values.has("QA did") ? decodeURIComponent(values.get("QA did")) : m;
        return values.get(ALIAS[m] ?? m) ?? m;
    });
/** Placeholders in a text (after filling: the ones still unset). */
export const placeholdersIn = (s) => [...new Set(s.match(PLACEHOLDER) ?? [])];

export function planRows(file = PLAN) {
    const [head, ...body] = tsv(file);
    return { head, rows: body.map((c) => Object.fromEntries(head.map((h, i) => [h, c[i] ?? ""]))) };
}

/** One line of a row's `run` column: `fetch <url> [--follow] [--timeout N] [--line 'text']`, `load3 <url> [--phone]`, `viewer`, `do <prose>`. */
export function parseStep(text) {
    const [, op = "", rest = ""] = text.match(/^(\S+)(?: (.*))?$/s) ?? [];
    if (op === "do") return { op, text: rest };
    const line = rest.match(/(?:^| )--line '([^']*)'/);
    const words = rest.replace(/(?:^| )--line '[^']*'/, "").split(/\s+/).filter(Boolean);
    const step = { op, url: undefined, follow: false, phone: false, timeout: undefined, line: line?.[1], extra: [] };
    for (let i = 0; i < words.length; i++) {
        const w = words[i];
        if (w === "--follow") step.follow = true;
        else if (w === "--phone") step.phone = true;
        else if (w === "--timeout") step.timeout = Number(words[++i]);
        else if (!w.startsWith("--") && !step.url) step.url = w;
        else step.extra.push(w);
    }
    return step;
}
const same = (s) => s;
export const rowSteps = (row, fill = same) => row.run.split(" ¶ ").map((s) => parseStep(fill(s)));
export const rowChecks = (row, fill = same) => fill(row.checks).split(" ¶ ");
/** Steps that produce a reading. A row made only of `do` steps has one: the fields the agent reports. */
export const dataSteps = (steps) => {
    const data = steps.filter((s) => s.op !== "do");
    return data.length ? data : [{ op: "manual" }];
};

export const planSha = (file = PLAN) => sha256(readFileSync(file)).slice(0, 16);
export const currentRunId = () => (existsSync(CURRENT) ? readFileSync(CURRENT, "utf8").trim() || null : null);

/** The run with this id (default: the current one), or null. `values` is the newest value per key. */
export function loadRun(id = currentRunId()) {
    if (!id) return null;
    const dir = join(RESULTS_DIR, id);
    if (!existsSync(join(dir, "run-values.tsv"))) return null;
    return { id, dir, values: runValues(dir), evidence: join(EVIDENCE_DIR, id) };
}
/** Why a run cannot take results from the current plan, or null. A run belongs to the plan file it started with. */
export function staleReason(run) {
    const name = run.values.get("Plan file");
    if (name !== basename(PLAN)) return `it was made with ${name ?? "an older plan (no Plan file key)"} and the plan is now ${basename(PLAN)}`;
    if (run.values.get("Plan sha256") !== planSha()) return `${basename(PLAN)} changed after the run started`;
    return null;
}
/** The current run, refused when there is none or when it belongs to another plan. */
export function requireRun() {
    const run = loadRun();
    if (!run) fail(`NO RUN: start one with ${QA} new-run --tier smoke|core|full`, 1);
    const why = staleReason(run);
    if (why) fail(`STALE RUN ${run.id}: ${why}. It takes no more results. Start a new run: ${QA} new-run --tier <tier>`, 1);
    return run;
}
/** The reason the run is stopped, or null. A person lifts a stop with clear-stop. */
export const stopReason = (run) => {
    const stop = run.values.get("Run stopped");
    return stop && !stop.startsWith("CLEARED") ? stop : null;
};

/**
 * Newest line per finding id in findings.tsv, in order of first appearance. Every change appends a full copy of
 * the line, so the newest line counts. Short lines (older runs) are padded to every column.
 */
export function findingStates(dir) {
    const states = new Map();
    for (const c of tsv(join(dir, "findings.tsv")).slice(1)) states.set(c[0], Object.fromEntries(FINDING_COLUMNS.map((k, i) => [k, c[i] ?? ""])));
    return states;
}

/**
 * What this machine already knows about the QA account, so the handle is typed once: testing/qa-local.json, then
 * the newest earlier run that recorded a handle. Returns `{ handle, did, emailHash }`, each possibly undefined.
 */
export function qaAccount() {
    const local = existsSync(LOCAL) ? JSON.parse(readFileSync(LOCAL, "utf8")) : {};
    let earlier;
    for (const id of existsSync(RESULTS_DIR) ? readdirSync(RESULTS_DIR).sort().reverse() : []) {
        if (!existsSync(join(RESULTS_DIR, id, "run-values.tsv"))) continue;
        const values = runValues(join(RESULTS_DIR, id));
        if (!values.get("QA handle")) continue;
        earlier = values;
        break;
    }
    const handle = local.handle ?? earlier?.get("QA handle");
    return { handle, did: earlier && earlier.get("QA handle") === handle ? earlier.get("QA did") : undefined, emailHash: local.emailHash };
}

/** rules/known-issues-v1.tsv: which failing check belongs to which GitHub issue. */
export function knownIssues(file = KNOWN) {
    return tsv(file).slice(1).map(([issue, state, rows, field, summary, fixed_by]) => ({ issue, state, rows: new RegExp(rows), field: new RegExp(field), summary, fixed_by: fixed_by ?? "" }));
}

/** Flags of a command line. `text("note")` reads --note, or --note-file <path> ("-" is stdin), so long text needs no shell quoting. */
export function flags(argv) {
    const get = (n) => {
        const i = argv.indexOf(`--${n}`);
        return i >= 0 ? argv[i + 1] : undefined;
    };
    const text = (n) => {
        const file = get(`${n}-file`);
        if (file === undefined) return get(n);
        return readFileSync(file === "-" ? 0 : file, "utf8");
    };
    const need = (n) => {
        const v = text(n);
        if (v === undefined || v.trim() === "") fail(`--${n} is required (or --${n}-file <path>, "-" for stdin)`);
        return v;
    };
    return { get, text, need, has: (n) => argv.includes(`--${n}`), all: (n) => argv.flatMap((a, i) => (a === `--${n}` ? [argv[i + 1]] : [])) };
}
