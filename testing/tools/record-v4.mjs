// Records what a tool cannot record by itself. Pass and Fail come only from `judge`: the tool compares readings
// with the row's checks, saves the evidence and writes the findings.
// Usage (long text and JSON come from a file or stdin, so nothing needs shell quoting):
//   pnpm -s qa judge <row id> --json-file <path|->          readings of a signed-in row; the tool judges and records
//   pnpm -s qa result <row id> --result 'Plan mismatch' --note '<why>'      (or --note-file <path|->)
//        results a person or agent may record: Needs review, Plan mismatch, Blocked, Not available, Not run
//   pnpm -s qa finding-update <finding id> --status candidate|known|retracted|duplicate|filed [--issue <N or url>] --note '<why>'   (manager)
//   pnpm -s qa key '<key>' '<value>' --id <row id>
//   pnpm -s qa get '<key>'
//   pnpm -s qa save '<file name>' [--file <path>]             saves stdin (or the file) in the evidence folder
//   pnpm -s qa clear-stop --reason '<why>'                    lifts a Run stopped key (user only)
import { readFileSync } from "node:fs";
import { MANUAL_RESULTS, QA, TIERS, fail, flags, loadRun, planRows, requireRun } from "./lib-v4.mjs";
import { addResult, recordJudged, saveEvidence, setKey, updateFinding, verdictText } from "./store-v1.mjs";

function rowOf(id) {
    if (!id) fail("row id required");
    const row = planRows().rows.find((r) => r.id === id);
    if (!row) fail(`${id} is not a row id in the plan (${QA} list shows them)`);
    return row;
}
const aboveTier = (run, row) => TIERS.indexOf(row.tier) > TIERS.indexOf(run.values.get("Tier run") ?? "full");

export default function main(argv) {
    const [cmd, a, b] = argv;
    const f = flags(argv);
    if (cmd === "judge") {
        const run = requireRun();
        const row = rowOf(a);
        if (aboveTier(run, row)) fail(`REFUSED: ${row.id} is tier ${row.tier} and this run is tier ${run.values.get("Tier run")}. Run no step of it.`);
        let raw;
        try {
            raw = JSON.parse(f.need("json"));
        } catch (e) {
            fail(`REFUSED: the readings are not JSON (${e.message}). Pass what the page script returned, unchanged.`);
        }
        // Accepted shapes: a list of step readings, { steps: [...] }, one step reading, or plain fields for a row done by hand.
        if (!Array.isArray(raw)) raw = raw.steps ?? [raw.loads || raw.fields || raw.op ? raw : { op: "manual", fields: raw }];
        console.log(verdictText(recordJudged(run, row, raw)));
    } else if (cmd === "result") {
        const run = requireRun();
        const row = rowOf(a);
        const result = f.need("result");
        if (!MANUAL_RESULTS.includes(result)) fail(`REFUSED: --result must be one of: ${MANUAL_RESULTS.join(", ")}. Pass and Fail come from the judge: ${QA} judge ${row.id} --json-file <file>`);
        if (aboveTier(run, row) && result !== "Not run") fail(`REFUSED: ${row.id} is tier ${row.tier} and this run is tier ${run.values.get("Tier run")}. The only result allowed is Not run.`);
        addResult(run, row, { result, note: f.need("note"), reading: f.text("reading") });
        console.log(`${row.id}  ${result}`);
    } else if (cmd === "finding-update") {
        const run = loadRun() ?? fail("no run");
        console.log(updateFinding(run, a, { status: f.need("status"), note: f.need("note"), issue: f.get("issue") }));
    } else if (cmd === "key") {
        if (!a || b === undefined) fail(`usage: ${QA} key '<key>' '<value>' --id <row id>`);
        setKey(requireRun(), a, b, f.need("id"));
        console.log(`${a} = ${b}`);
    } else if (cmd === "get") {
        if (!a) fail(`usage: ${QA} get '<key>'`);
        console.log((loadRun() ?? fail("no run")).values.get(a) ?? "MISSING");
    } else if (cmd === "save") {
        if (!a) fail(`usage: ${QA} save '<file name>' [--file <path>]   (content on stdin without --file)`);
        console.log(saveEvidence(requireRun(), a, readFileSync(f.get("file") ?? 0)));
    } else if (cmd === "clear-stop") {
        setKey(loadRun() ?? fail("no run"), "Run stopped", "CLEARED: " + f.need("reason"), "user");
        console.log("stop cleared");
    } else fail("commands: judge, result, finding-update, key, get, save, clear-stop");
    return 0;
}
