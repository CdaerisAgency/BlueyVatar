// Prints plan rows for the current run, with placeholders filled.
// Usage:
//   pnpm -s qa next                 records every row that cannot run, then prints the next signed-in row
//   pnpm -s qa show <row id> [--full]
//   pnpm -s qa list [suite]         ids and titles in plan order, with results
// Rule texts and the suite note are printed for the first row you do in a suite and with --full; later rows name the rule ids only.
import { QA, RULES, STAGING_HOSTS, SUITES, fail, filler, loadRun, planRows, requireRun, rowChecks, rowSteps, stopReason, tsv } from "./lib-v4.mjs";
import { newestResults, settle } from "./store-v1.mjs";

function print(run, row, done, full) {
    const fill = filler(run.values);
    const steps = rowSteps(row, fill);
    const byHand = steps.some((s) => s.op === "do");
    console.log(`SAFETY: staging hosts only (${STAGING_HOSTS.join(", ")}). Never sign in or out. Change nothing unless the row requires writes. Do only what the steps say.`);
    console.log(`RUN ${run.id}   tier ${run.values.get("Tier run")}`);
    console.log(`ROW ${row.id} (${row.session}, ${row.tier}): ${row.title}`);
    if (row.requires !== "none" || row.depends_on) console.log(`requires ${row.requires} | depends_on ${row.depends_on || "none"}`);
    if (done.has(row.id)) console.log(`ALREADY RECORDED: ${done.get(row.id)[3]} (a new line is a re-run; the newest line counts)`);
    if (row.basis) console.log(`BASIS: ${fill(row.basis)}`);
    console.log("\nSTEPS:");
    steps.forEach((s, i) => console.log(`  ${i + 1}. ${s.op === "do" ? s.text : fill(row.run.split(" ¶ ")[i])}`));
    console.log("\nCHECKS (the tool judges these; you never decide Pass or Fail):");
    rowChecks(row, fill).forEach((c, i) => console.log(`  ${i + 1}. ${c}`));
    console.log("\nHOW:");
    if (row.session === "out") console.log(`  ${QA} run-out --row ${row.id}`);
    else if (byHand) console.log(`  Do the steps by hand in the signed-in tab. Write the fields the checks name as one JSON object, then:\n  ${QA} judge ${row.id} --json-file <file>`);
    else console.log(`  omp browser: await qa.runRow(tab, "${row.id}")   (PROC-OMP)\n  Claude pane: PROC-PANE, then ${QA} judge ${row.id} --json-file <file>`);
    const ids = row.rule_ids.split(/\s+/).filter(Boolean);
    const firstOfSuite = !planRows().rows.some((r) => r.suite === row.suite && r.session === row.session && r.id !== row.id && ["Pass", "Fail", "Needs review", "Plan mismatch"].includes(done.get(r.id)?.[3]));
    if (full || firstOfSuite) {
        const note = new Map(tsv(SUITES).slice(1)).get(row.suite);
        if (note) console.log(`\nSUITE ${row.suite}: ${fill(note)}`);
        const rules = new Map(tsv(RULES).slice(1).map(([id, title, text]) => [id, `${title}] ${text}`]));
        if (ids.length) console.log("\nRULES:");
        for (const id of ids) console.log(`  [${id} ${rules.get(id) ?? "?] UNKNOWN RULE"}`);
    } else if (ids.length) console.log(`\nRULES: ${ids.join(" ")} (texts: ${QA} show ${row.id} --full)`);
}

export default function main(argv) {
    const [cmd, a] = argv;
    const { rows } = planRows();
    if (cmd === "list") {
        const run = loadRun();
        const done = run ? newestResults(run.dir) : new Map();
        for (const r of rows) if (!a || r.suite === a) console.log(`${done.has(r.id) ? "[x]" : "[ ]"} ${r.id}\t${r.tier}\t${r.session}\t${r.title}${done.has(r.id) ? "  -> " + done.get(r.id)[3] : ""}`);
        return 0;
    }
    const run = requireRun();
    const stop = stopReason(run);
    if (stop) {
        console.log(`RUN STOPPED: ${stop}\nRun no more rows. Tell the user why the run stopped and give the run id ${run.id}.`);
        return 0;
    }
    if (cmd === "show") {
        const row = rows.find((r) => r.id === a) ?? fail(`no row ${a}. ${QA} list shows the ids.`);
        print(run, row, newestResults(run.dir), argv.includes("--full"));
        return 0;
    }
    if (cmd !== "next") fail("commands: next, show <row id> [--full], list [suite]");
    const { auto, pending } = settle(run);
    if (auto.length) console.log(`RECORDED WITHOUT RUNNING: ${auto.length} rows (${[...new Set(auto.map((x) => x.note.replace(/ S\d\d-\d\d$/, "")))].join(", ")}).`);
    const out = pending.filter((p) => p.row.session === "out").length;
    if (out) console.log(`SIGNED-OUT ROWS: ${out} have no result. One command runs them all, with no browser: ${QA} run-out`);
    const next = pending.find((p) => p.ready && p.row.session === "in");
    if (!next) {
        if (!pending.length) console.log(`ALL ROWS HAVE A RESULT. The run is complete. Next: ${QA} summary`);
        else if (pending.some((p) => p.row.session === "in")) console.log("No signed-in row is ready: a row it depends on has no result yet.");
        else console.log("Every signed-in row has a result.");
        return 0;
    }
    if (out) console.log("");
    print(run, next.row, newestResults(run.dir), argv.includes("--full"));
    return 0;
}
