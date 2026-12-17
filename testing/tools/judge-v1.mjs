// The judge: turns a row's readings into Pass or Fail, one verdict per check line. Pure functions, no file or
// network access, so the same code judges fetch output, browser readings and fields an agent reports.
//
// A check line is `[warn ][N:|all:]<field> <op> [value]`.
//   N:    the step the field is read from (default 1); all: every step must hold.
//   warn  a failed line is reported and does not fail the row.
//   ops   =  !=  contains  lacks  starts  ends  matches  <=  >=  has  has not  is empty  is absent  is present
// `has` and `has not` test one entry of a list field. List fields are joined with " | ".
// A value that starts with `$` names another field of the same step, for example `restored = $before`.

export const LIST_SEP = " | ";
const UNARY = ["is empty", "is absent", "is present"];
const BINARY = ["has not", "has", "!=", "<=", ">=", "=", "contains", "lacks", "starts", "ends", "matches"];
export const CHECK_OPS = [...UNARY, ...BINARY];
const CHECK = new RegExp(`^(warn )?(?:(\\d+|all):)?(.+?) (${CHECK_OPS.join("|")})(?: (.*))?$`);

export function parseCheck(text) {
    const m = CHECK.exec(text);
    if (!m) throw new Error(`not a check line: ${text}`);
    const [, warn, step, field, op, value] = m;
    if (UNARY.includes(op) && value !== undefined) throw new Error(`"${op}" takes no value: ${text}`);
    if (BINARY.includes(op) && (value === undefined || value === "")) throw new Error(`"${op}" needs a value: ${text}`);
    if (op === "matches") new RegExp(value);
    return { text, warn: !!warn, step: step === "all" ? "all" : Number(step ?? 1), field, op, value: value ?? "" };
}

/** Exact text, except that a typographic quote and a straight one count as the same character (rule R9). */
const norm = (s) => String(s).replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').trim();
const shown = (raw) => (raw === undefined ? "(absent)" : norm(raw) === "" ? "(empty)" : norm(raw).slice(0, 200));

function holds(check, fields) {
    const raw = fields.get(check.field);
    const absent = raw === undefined;
    const a = absent ? "" : norm(raw);
    const ref = check.value.startsWith("$") ? fields.get(check.value.slice(1)) : undefined;
    const v = norm(ref ?? check.value);
    switch (check.op) {
        case "is absent": return absent;
        case "is present": return !absent && a !== "";
        case "is empty": return !absent && a === "";
        case "=": return !absent && a === v;
        case "!=": return !absent && a !== v;
        case "contains": return a.includes(v);
        case "lacks": return !absent && !a.includes(v);
        case "starts": return !absent && a.startsWith(v);
        case "ends": return !absent && a.endsWith(v);
        case "matches": return !absent && new RegExp(check.value).test(a);
        case "<=": return a !== "" && Number.isFinite(Number(a)) && Number(a) <= Number(v);
        case ">=": return a !== "" && Number.isFinite(Number(a)) && Number(a) >= Number(v);
        case "has": return a !== "" && a.split(LIST_SEP).includes(v);
        case "has not": return !absent && !a.split(LIST_SEP).includes(v);
    }
}

/**
 * Judges check lines against the readings of a row's steps (one Map of field to text per step).
 * Returns the row result and one line per check: status ok, fail or warn, with the value that was read.
 */
export function judge(checkTexts, steps) {
    const lines = checkTexts.map((text, i) => {
        const check = parseCheck(text);
        const targets = check.step === "all" ? steps.map((_, s) => s + 1) : [check.step];
        const bad = [];
        let actual = "";
        for (const s of targets) {
            const fields = steps[s - 1];
            if (!fields) {
                bad.push(`step ${s}: (no such step)`);
                continue;
            }
            actual = shown(fields.get(check.field));
            if (!holds(check, fields)) bad.push(targets.length > 1 ? `step ${s}: ${actual}` : actual);
        }
        const ok = bad.length === 0;
        return { n: i + 1, ...check, status: ok ? "ok" : check.warn ? "warn" : "fail", actual: ok ? actual : bad.join("; ") };
    });
    return { result: lines.some((l) => l.status === "fail") ? "Fail" : "Pass", lines };
}

/**
 * What groups failed checks into one finding. An `=` failure groups by the wrong value that was read (twelve pages
 * with the same wrong title are one cause); every other failure groups by the check itself.
 */
export const signature = (line) => (line.op === "=" && line.step !== "all" ? `${line.field} = -> ${line.actual}` : `${line.field} ${line.op} ${line.value}`.trim());

/** Fields that say whether a step got an answer at all. When one fails, the step's other failed checks follow from it. */
const GATES = ["status", "docStatus"];
const stepsOf = (line, count) => (line.step === "all" ? Array.from({ length: count }, (_, i) => i + 1) : [line.step]);

/**
 * Groups a row's failed checks by cause. A failed status (`status` or `docStatus`) is the cause of every other
 * failed check on the same step: a 502 page also has the wrong content type, no image size and another cache
 * lifetime. Those checks ride along with it as `follows`; every other failed check is a cause of its own.
 */
export function causes(fails, stepCount) {
    const gates = fails.filter((l) => GATES.includes(l.field));
    const gated = gates.map((line) => ({ line, follows: [] }));
    const own = [];
    for (const line of fails) {
        if (gates.includes(line)) continue;
        const mine = stepsOf(line, stepCount);
        const cause = gated.find((c) => stepsOf(c.line, stepCount).some((s) => mine.includes(s)));
        if (cause) cause.follows.push(line);
        else own.push({ line, follows: [] });
    }
    return [...gated, ...own];
}

/** A path with every segment of 24 or more characters cut to "…": a DID, a content hash, an email hash or an image signature never reaches the evidence. */
export const shortPath = (path) => path.replace(/\/[^/]{24,}(?=\/|$)/g, "/…");
/** Every URL in a text as host and short path, with no query or fragment. */
export const redactUrls = (text) =>
    String(text).replace(/https?:\/\/[^\s"'<>)]+/g, (match) => {
        // Punctuation after a URL ("GET <url>: net::ERR_...") stays outside it.
        const [, u, tail] = match.match(/^(.*?)([:;,.]*)$/);
        try {
            const x = new URL(u);
            return x.host + shortPath(x.pathname) + tail;
        } catch {
            return "(url)" + tail;
        }
    });

/** The step readings with the URLs in Console entries redacted, as they are saved and judged. The page read already keeps paths only. */
export function redactReadings(raw) {
    const entry = (e) => (typeof e === "string" ? redactUrls(e) : { ...e, text: redactUrls(e.text ?? ""), location: redactUrls(e.location ?? "") });
    return raw.map((r) => {
        if (!r || typeof r !== "object" || !r.console) return r;
        const c = Array.isArray(r.console) ? r.console.map(entry) : { ...r.console, entries: (r.console.entries ?? []).map(entry) };
        return { ...r, console: c };
    });
}

/**
 * Console entries that do not count (rule R4): a request the browser pane blocks itself, an entry the pane marks
 * as from an earlier page load, and the Cloudflare Insights beacon when the tester's DNS or a blocker stops it.
 * Any other ERR_NAME_NOT_RESOLVED entry counts.
 */
export function consoleExcluded(entry) {
    const text = typeof entry === "string" ? entry : `${entry.text ?? ""} ${entry.location ?? ""}`;
    return /ERR_BLOCKED_BY_CLIENT|from an earlier page load/.test(text) || (text.includes("ERR_NAME_NOT_RESOLVED") && text.includes("static.cloudflareinsights.com"));
}
const entryText = (entry) => (typeof entry === "string" ? entry : String(entry.text ?? "")).replace(/\s+/g, " ").slice(0, 120);

const complete = (l) => l.readyState === "complete" && l.loadMs > 0;
const union = (loads, key) => [...new Set(loads.flatMap((l) => l[key] ?? []))].join(LIST_SEP);

/** Fields of a load1 or load3 step. Page facts come from the first load; load times and failed requests from all loads. */
function flattenLoads(raw) {
    const loads = raw.loads;
    const first = loads[0] ?? {};
    const m = new Map();
    const set = (k, v) => v !== undefined && v !== null && m.set(k, String(v));
    set("host", first.host);
    set("path", first.path);
    set("title", first.title);
    set("h1", (first.h1 ?? []).join(LIST_SEP));
    set("h1 count", (first.h1 ?? []).length);
    set("h2", (first.h2 ?? []).join(LIST_SEP));
    set("canonical", first.canonical);
    set("innerWidth", first.innerWidth);
    set("overflowPx", first.overflowPx);
    set("loads", loads.length);
    set("docStatus", [...new Set(loads.map((l) => l.docStatus))].join(LIST_SEP));
    set("loadMs", loads.map((l) => (complete(l) ? l.loadMs : "not complete")).join(", "));
    set("loadMs max", loads.every(complete) ? Math.max(...loads.map((l) => l.loadMs)) : "not complete");
    set("serverErrors", union(loads, "serverErrors"));
    set("clientErrors", union(loads, "clientErrors"));
    set("brokenImages", union(loads, "brokenImages"));
    // The slowest request of the slowest load, so a slow-load finding names what held the page.
    const slowest = loads.flatMap((l, i) => [...(l.slow ?? []), ...(l.ttfbMs ? [{ ms: l.ttfbMs, path: "document, time to first byte" }] : [])].map((s) => ({ ...s, load: i + 1 }))).sort((a, b) => b.ms - a.ms)[0];
    if (slowest) set("slowest", `${slowest.ms} ms ${slowest.path} (load ${slowest.load})`);
    const entries = Array.isArray(raw.console) ? raw.console : raw.console?.entries;
    if (entries) {
        const counted = entries.filter((e) => !consoleExcluded(e));
        set("console count", counted.length);
        set("console entries", counted.map(entryText).join(LIST_SEP));
        set("console excluded", entries.length - counted.length);
    }
    set("restoredInnerWidth", raw.restoredInnerWidth);
    return m;
}

function flattenObject(obj, prefix, m) {
    for (const [k, v] of Object.entries(obj)) {
        if (v === null || v === undefined) continue;
        if (Array.isArray(v)) m.set(prefix + k, v.join(LIST_SEP));
        else if (typeof v === "object") flattenObject(v, `${prefix}${k} `, m);
        else m.set(prefix + k, String(v));
    }
    return m;
}

/**
 * One step's raw reading as a Map of field to text. `{ fields }` is taken as is (fetch output, agent-reported
 * fields); `{ loads }` is a page load step; anything else is flattened by key, nested keys joined with a space.
 */
export function flattenStep(raw) {
    if (raw.fields) return new Map(Object.entries(raw.fields).map(([k, v]) => [k, String(v)]));
    if (Array.isArray(raw.loads)) return flattenLoads(raw);
    const { op: _op, url: _url, ...rest } = raw;
    return flattenObject(rest, "", new Map());
}

const pathOf = (url) => new URL(url).pathname.replace(/(.)\/+$/, "$1");

/**
 * Why raw readings cannot be judged for these steps, or null. Catches a wrong number of loads, a page off the
 * staging hosts, and a page other than the one the step prints (the document that loaded, with no redirect, has
 * another path): readings of an off-plan page are refused instead of recorded.
 */
export function rawProblems(steps, raw, isStagingHost) {
    for (const [i, step] of steps.entries()) {
        const r = raw[i];
        if (!r || typeof r !== "object") return `step ${i + 1} has no reading`;
        if (step.op !== "load1" && step.op !== "load3") continue;
        const want = step.op === "load3" ? 3 : 1;
        if (!Array.isArray(r.loads) || r.loads.length !== want) return `step ${i + 1} (${step.op}) needs exactly ${want} load reading(s) in "loads", got ${r.loads?.length ?? 0}`;
        for (const l of r.loads) {
            if (!isStagingHost(l.host)) return `step ${i + 1} read a page on ${l.host}, which is not a staging host. Stop the run (RUN-RULES section 4).`;
            if (l.redirects === 0 && l.navPath && l.navPath.replace(/(.)\/+$/, "$1") !== pathOf(step.url)) return `step ${i + 1} prints ${step.url} and the tab loaded ${l.navPath} with no redirect. Open only the URL the step prints, then read again.`;
        }
    }
    return null;
}
