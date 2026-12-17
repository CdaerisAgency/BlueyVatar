// Prints a run: counts per result, rows that did not pass with the checks that failed, failed checks grouped by
// field, warnings, the account page titles, and the findings (one per cause, newest state of each).
// Usage: pnpm -s qa summary [run id]      Older runs (made with earlier tools) stay readable.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fail, findingStates, loadRun, planRows, staleReason, stopReason, tsv } from "./lib-v4.mjs";
import { parseCheck } from "./judge-v1.mjs";
import { newestResults } from "./store-v1.mjs";
import { scanFiles } from "./scan-v1.mjs";

export default function main(argv) {
    const run = loadRun(argv.find((a) => !a.startsWith("--"))) ?? fail("no such run");
    const newest = newestResults(run.dir);
    const stale = staleReason(run);
    // A run made with another plan is listed in its own row order: the current plan's rows are not its rows.
    const order = stale ? [...newest.keys()] : planRows().rows.map((r) => r.id);
    const missing = order.filter((r) => !newest.has(r));
    const v = (k) => run.values.get(k);
    console.log(`RUN ${run.id}: tier ${v("Tier run") ?? "?"}, plan ${v("Plan file") ?? "unrecorded"}${stale ? " (not the current plan)" : ""}`);
    const prints = tsv(join(run.dir, "run-values.tsv")).filter((c) => c[0] === "Staging build fingerprint").map((c) => c[1]);
    if (v("Staging build")) console.log(`Staging build: ${v("Staging build")}; fingerprint ${prints[0]}`);
    if (new Set(prints).size > 1) console.log(`WARNING: the staging build changed during the run (fingerprints ${[...new Set(prints)].join(" -> ")}). Rows before and after ran against different builds.`);
    console.log(`${newest.size} of ${order.length} rows have a result${missing.length ? `; no result yet: ${missing.join(", ")}` : ""}`);
    const counts = {};
    for (const c of newest.values()) counts[c[3]] = (counts[c[3]] ?? 0) + 1;
    for (const [k, n] of Object.entries(counts).sort((a, b) => b[1] - a[1])) console.log(`  ${k}: ${n}`);

    console.log("\nNOT PASS (rows above the tier left out):");
    for (const r of order) {
        const c = newest.get(r);
        if (c && c[3] !== "Pass" && c[8] !== "tier") console.log(`  ${r}  ${c[3]}  ${c[8]}${c[9] ? "  " + c[9] : ""}`);
    }

    // checks.tsv: the lines of a row's newest result share its time.
    const checks = existsSync(join(run.dir, "checks.tsv")) ? tsv(join(run.dir, "checks.tsv")).slice(1).filter((c) => newest.get(c[1])?.[5] === c[2]) : [];
    const byField = new Map();
    for (const c of checks.filter((x) => x[5] === "fail")) {
        const field = parseCheck(c[4]).field;
        byField.set(field, [...(byField.get(field) ?? []), c[1]]);
    }
    if (byField.size) {
        console.log("\nFAILED CHECKS BY FIELD:");
        for (const [field, rows] of [...byField].sort((a, b) => b[1].length - a[1].length)) console.log(`  ${field}: ${rows.length} (${[...new Set(rows)].join(", ")})`);
    }
    const warns = checks.filter((c) => c[5] === "warn");
    if (warns.length) {
        console.log(`\nWARNINGS (${warns.length}; a warning does not fail its row):`);
        for (const c of warns) console.log(`  ${c[1]}  ${c[4]}  (read ${c[6]})`);
    }
    // Every account page row checks its own title; this is the cross-page reading of them.
    const titles = checks.filter((c) => c[1].startsWith("S03-") && parseCheck(c[4]).field === "title");
    if (titles.length) {
        const noTitle = order.filter((r) => r.startsWith("S03-") && !titles.some((c) => c[1] === r));
        const wrong = titles.filter((c) => c[5] !== "ok");
        console.log(`\nACCOUNT PAGE TITLES: ${titles.length} read, ${wrong.length} wrong${noTitle.length ? `; no title read: ${noTitle.join(", ")}` : ""}`);
        for (const c of wrong) console.log(`  ${c[1]}  read "${c[6]}"  (${c[4]})`);
    }

    // The newest line per finding counts; retracted findings are listed apart and left out of the count.
    const states = [...findingStates(run.dir).values()];
    const show = (c) => `  ${c.finding_id}  [${c.status}${c.issue ? " " + c.issue : ""}]  ${c.summary}\n      rows: ${c.test_id.split(";").join(", ")}${c.reviewer_note ? `\n      note: ${c.reviewer_note}` : ""}`;
    const live = states.filter((c) => c.status !== "retracted");
    console.log(`\nFINDINGS (${live.length}, one per cause):`);
    for (const c of live) console.log(show(c));
    const retracted = states.filter((c) => c.status === "retracted");
    if (retracted.length) {
        console.log(`\nRETRACTED FINDINGS (${retracted.length}, not counted):`);
        for (const c of retracted) console.log(show(c));
    }
    if (stopReason(run)) console.log(`\nRUN STOPPED: ${stopReason(run)}`);
    // Files written by older tools can hold signed image paths, DIDs or hashes (README, lessons of 2026-12-17).
    const files = [run.dir, run.evidence].filter(existsSync).flatMap((d) => readdirSync(d).filter((f) => f !== "run-values.tsv").map((f) => join(d, f)));
    const leaks = scanFiles(files);
    if (leaks.length) console.log(`\nWARNING: ${leaks.length} line(s) in this run's files hold a signed path, DID, content id or hash. Never paste them anywhere. List them: pnpm -s qa scan ${run.id}`);
    return 0;
}
