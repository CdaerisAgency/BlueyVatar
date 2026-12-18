// Checks the plan, the rules, the known-issue map and the file names the docs mention. Exit 1 on any error.
// Usage: pnpm -s qa validate [plan.tsv] [--strict]   (--strict turns warnings into errors)
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CAP_NAMES, COLUMNS, KNOWN, OPS, PLACEHOLDERS, PLAN, PROCEDURES, ROOT, RULES, SESSIONS, SUITES, TIERS, parseStep, placeholdersIn, tsv } from "./lib-v4.mjs";
import { parseCheck } from "./judge-v1.mjs";

const HOSTS = /^(\{WEB\}|\{IMG\}|\{WEBFLY\}|\{DELIVERYFLY\})(\/|$)/;
const JUDGMENT = /\b(similar|roughly|normal|approximately|as appropriate|if needed|if necessary|probably|reasonable|looks? (fine|good|ok))\b/i;

/** Returns `{ rows, errors, warns }` for a plan file. */
export function validatePlan(file = PLAN) {
    const errors = [];
    const warns = [];
    const err = (id, m) => errors.push(`${id}: ${m}`);
    const raw = readFileSync(file, "utf8").replace(/\r/g, "");
    const lines = raw.split("\n").filter(Boolean);
    if (lines[0] !== COLUMNS.join("\t")) err("header", `columns must be ${COLUMNS.join(",")}`);
    const rows = [];
    for (const [i, l] of lines.slice(1).entries()) {
        const c = l.split("\t");
        if (c.length !== COLUMNS.length) err(`line ${i + 2}`, `${c.length} cells, expected ${COLUMNS.length}`);
        else rows.push(Object.fromEntries(COLUMNS.map((k, j) => [k, c[j]])));
    }
    const rules = new Set(tsv(RULES).slice(1).map((c) => c[0]));
    const suites = new Set(tsv(SUITES).slice(1).map((c) => c[0]));
    const procText = readFileSync(PROCEDURES, "utf8");
    const procs = new Set([...procText.matchAll(/^## (PROC-[A-Z-]+)/gm)].map((m) => m[1]));
    if (/\u2014/.test(raw)) err("file", "contains an em dash");
    const pos = new Map(rows.map((r, i) => [r.id, i]));
    const ids = new Set();

    for (const r of rows) {
        const id = r.id;
        if (ids.has(id)) err(id, "duplicate id");
        ids.add(id);
        if (!suites.has(r.suite) || !id.startsWith(r.suite + "-")) err(id, "suite does not match id");
        if (!r.title.trim()) err(id, "title is empty");
        if (!TIERS.includes(r.tier)) err(id, `tier must be ${TIERS.join(", ")}`);
        if (!SESSIONS.includes(r.session)) err(id, `session must be ${SESSIONS.join(" or ")}`);
        if (!r.requires) err(id, "requires is empty (write none)");
        const caps = r.requires.split(/[ ,]+/).filter(Boolean);
        for (const c of caps) if (!CAP_NAMES.includes(c)) err(id, `unknown capability ${c}`);
        if (r.session === "in" && !caps.includes("signed-in")) err(id, "session in needs requires signed-in");
        for (const d of r.depends_on.split(/[ ,]+/).filter(Boolean)) {
            if (!pos.has(d)) err(id, `depends_on ${d} is not a row id`);
            else if (pos.get(d) >= pos.get(id)) err(id, `depends_on ${d} is not earlier in the plan`);
            // run-out never waits for the browser, so a signed-out row cannot depend on a signed-in one.
            else if (r.session === "out" && rows[pos.get(d)].session === "in") err(id, `signed-out row depends on signed-in row ${d}`);
        }
        const ruleIds = r.rule_ids.split(/\s+/).filter(Boolean);
        for (const x of ruleIds) if (!rules.has(x)) err(id, `unknown rule ${x}`);
        for (const p of placeholdersIn(`${r.basis} ${r.run} ${r.checks}`)) if (!PLACEHOLDERS.includes(p)) err(id, `unknown placeholder ${p}`);

        // Steps: known words for the session, and every URL starts with a staging host placeholder.
        const steps = r.run ? r.run.split(" ¶ ").map(parseStep) : [];
        if (!steps.length) err(id, "run is empty");
        for (const [i, s] of steps.entries()) {
            if (!OPS[r.session]?.includes(s.op)) err(id, `step ${i + 1}: "${s.op}" is not a step for session ${r.session} (${OPS[r.session]?.join(", ")})`);
            if (["fetch", "load1", "load3"].includes(s.op)) {
                if (!s.url || !HOSTS.test(s.url)) err(id, `step ${i + 1}: the URL must start with {WEB}, {IMG}, {WEBFLY} or {DELIVERYFLY}`);
                if (s.extra.length) err(id, `step ${i + 1}: unknown words ${s.extra.join(" ")}`);
                if (s.timeout !== undefined && !(s.timeout > 0)) err(id, `step ${i + 1}: --timeout needs seconds`);
                if (s.phone && s.op === "fetch") err(id, `step ${i + 1}: --phone is for load steps`);
                if ((s.follow || s.line !== undefined || s.timeout !== undefined) && s.op !== "fetch") err(id, `step ${i + 1}: --follow, --line and --timeout are for fetch steps`);
            } else if (s.op === "do") {
                if (!s.text.trim()) err(id, `step ${i + 1}: do needs a sentence`);
                if (JUDGMENT.test(s.text.replace(/"[^"]*"|`[^`]*`/g, ""))) warns.push(`${id}: judgment word in step ${i + 1}: ${s.text.match(JUDGMENT)[0]}`);
            } else if (s.url || s.extra?.length) err(id, `step ${i + 1}: ${s.op} takes no words`);
        }
        const byHand = steps.filter((s) => s.op === "do").length;
        if (byHand && byHand !== steps.length) err(id, "a row is either all do steps or none");
        // A row done by hand changes the account, so it must be gated: nothing is clicked or typed on staging without the writes capability.
        if (byHand && !caps.includes("writes")) err(id, "a row with do steps needs requires writes");
        const dataCount = byHand ? 1 : steps.length;

        // Checks: each parses, and names a step the row has.
        const checks = [];
        if (!r.checks.trim()) err(id, "checks is empty");
        else
            for (const text of r.checks.split(" ¶ ")) {
                try {
                    const c = parseCheck(text);
                    checks.push(c);
                    if (c.step !== "all" && c.step > dataCount) err(id, `check names step ${c.step} and the row has ${dataCount}: ${text}`);
                } catch (e) {
                    err(id, e.message);
                }
            }
        const has = (field, op) => checks.some((c) => !c.warn && c.field === field && (!op || c.op === op));
        // Load time (rule R6): a load3 row judges the slowest of its three loads.
        if (steps.some((s) => s.op === "load3")) {
            if (!has("loadMs max", "<=")) err(id, "a load3 row needs the check: loadMs max <= <limit>");
            for (const x of ["R2", "R6"]) if (!ruleIds.includes(x)) err(id, `a load3 row needs rule ${x}`);
        }
        if (steps.some((s) => s.phone)) for (const [field, op] of [["innerWidth", "<="], ["overflowPx", "<="], ["restoredInnerWidth", ">="]]) if (!has(field, op)) err(id, `a --phone row needs a check on ${field}`);
        if (r.suite === "S03" && steps[0]?.op === "load3") {
            if (!checks.some((c) => c.field === "title" && c.op === "=" && c.value.endsWith(" | BlueyVatar"))) err(id, "an account page row needs the check: title = <h1> | BlueyVatar");
            for (const field of ["path", "h1", "docStatus", "serverErrors", "clientErrors", "brokenImages", "console count"]) if (!has(field)) err(id, `an account page row needs a check on ${field}`);
        }
        const size = Object.values(r).join("").length;
        if (size > 6000) err(id, `row is ${size} chars (limit 6000)`);
    }

    // Procedures, rules and docs: every name they mention must resolve.
    for (const m of procText.matchAll(/\bPROC-[A-Z-]+/g)) if (!procs.has(m[0])) err("PROCEDURES", `mentions ${m[0]}, which has no section`);
    for (const m of procText.matchAll(/\bR(\d+)\b/g)) if (!rules.has(m[0])) err("PROCEDURES", `mentions rule ${m[0]}, which does not exist`);
    for (const [rid, , text] of tsv(RULES).slice(1)) {
        for (const m of text.matchAll(/\bPROC-[A-Z-]+/g)) if (!procs.has(m[0])) err(rid, `rule text mentions ${m[0]}, which has no section`);
        for (const m of text.matchAll(/\bR\d+\b/g)) if (!rules.has(m[0])) err(rid, `rule text mentions ${m[0]}, which does not exist`);
    }
    // The known-issue map: each line must compile, and its row pattern must match a row.
    for (const [issue, state, rowsRe, fieldRe] of tsv(KNOWN).slice(1)) {
        if (!/^#\d+$/.test(issue)) err("known-issues", `${issue}: the issue is written #N`);
        if (!["open", "fixed"].includes(state)) err("known-issues", `${issue}: state must be open or fixed`);
        try {
            new RegExp(fieldRe);
            if (!rows.some((r) => new RegExp(rowsRe).test(r.id))) err("known-issues", `${issue}: the rows pattern ${rowsRe} matches no row`);
        } catch (e) {
            err("known-issues", `${issue}: ${e.message}`);
        }
    }
    // File names in docs and tools must exist, so a rename cannot leave a dead link.
    const present = new Set();
    for (const d of [ROOT, join(ROOT, "tools"), join(ROOT, "tools", "test"), join(ROOT, "rules")]) if (existsSync(d)) for (const f of readdirSync(d)) present.add(f);
    const scan = [...readdirSync(ROOT).filter((f) => f.endsWith(".md")).map((f) => join(ROOT, f)), ...readdirSync(join(ROOT, "tools")).filter((f) => f.endsWith(".mjs")).map((f) => join(ROOT, "tools", f))];
    for (const f of scan) {
        const text = readFileSync(f, "utf8");
        if (f.endsWith(".md") && /\u2014/.test(text)) err(f.slice(ROOT.length + 1), "contains an em dash");
        for (const m of text.matchAll(/[A-Za-z][A-Za-z-]*-v\d+\.(?:md|mjs|tsv)/g)) if (!present.has(m[0])) err(f.slice(ROOT.length + 1), `names ${m[0]}, which does not exist`);
    }
    return { rows, errors, warns };
}

export default function main(argv) {
    const { rows, errors, warns } = validatePlan(argv.find((x) => !x.startsWith("--")));
    console.log(`${rows.length} rows, ${errors.length} errors, ${warns.length} warnings`);
    for (const e of errors) console.log("ERROR " + e);
    for (const w of warns) console.log("WARN  " + w);
    return errors.length || (argv.includes("--strict") && warns.length) ? 1 : 0;
}
