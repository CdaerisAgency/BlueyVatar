// Runs the signed-out rows of the current run: fetches each step, judges the row and records it. No agent reads
// or types a value. Rows above the tier, rows with a missing capability and blocked rows are recorded for you.
// Usage: pnpm -s qa run-out [--suite S01] [--row S01-03] [--concurrency 4]
//   --row runs that one row again even when it has a result (the manager's re-check); the newest line counts.
import { QA, TIERS, fail, filler, flags, planRows, requireRun, rowSteps, stopReason } from "./lib-v4.mjs";
import { buildFingerprint, fetchOut } from "./fetch-v4.mjs";
import { recordJudged, setKey, settle, verdictText } from "./store-v1.mjs";

/** Fetches every step of one signed-out row, then judges and records it. */
export async function runOutRow(run, row, fetchImpl) {
    const raw = [];
    for (const s of rowSteps(row, filler(run.values))) {
        const r = await fetchOut(s.url, { follow: s.follow, timeout: s.timeout, line: s.line, fetchImpl });
        raw.push({ op: "fetch", url: s.url, fields: Object.fromEntries(r.fields) });
    }
    return recordJudged(run, row, raw);
}

/** Runs every ready signed-out row without a result. The S00 rows go first and alone, because they wake staging. */
export async function runOut(run, { suite, concurrency = 4, fetchImpl, log = () => {} } = {}) {
    const verdicts = [];
    const auto = [];
    for (;;) {
        const s = settle(run);
        auto.push(...s.auto);
        const ready = s.pending.filter((p) => p.ready && p.row.session === "out" && (!suite || p.row.suite === suite)).map((p) => p.row);
        if (!ready.length) return { verdicts, auto, pending: s.pending };
        const wake = ready.filter((r) => r.suite === "S00");
        const batch = wake.length ? wake : ready;
        let next = 0;
        const worker = async () => {
            while (next < batch.length) {
                const v = await runOutRow(run, batch[next++], fetchImpl);
                verdicts.push(v);
                log(verdictText(v));
            }
        };
        await Promise.all(Array.from({ length: wake.length ? 1 : Math.max(1, concurrency) }, worker));
    }
}

export default async function main(argv) {
    const run = requireRun();
    const stop = stopReason(run);
    if (stop) fail(`RUN STOPPED: ${stop}. Run no more rows.`, 1);
    const f = flags(argv);
    const one = f.get("row");
    if (one) {
        const row = planRows().rows.find((r) => r.id === one);
        if (!row || row.session !== "out") fail(`${one} is not a signed-out row (${QA} list shows them)`);
        if (TIERS.indexOf(row.tier) > TIERS.indexOf(run.values.get("Tier run") ?? "full")) fail(`REFUSED: ${one} is tier ${row.tier} and this run is tier ${run.values.get("Tier run")}.`);
        const blocked = settle(run, [row]).auto[0];
        console.log(blocked ? `${one}  ${blocked.result}  ${blocked.note}` : verdictText(await runOutRow(run, row)));
        return 0;
    }
    const { verdicts, auto, pending } = await runOut(run, { suite: f.get("suite"), concurrency: Number(f.get("concurrency") ?? 4), log: console.log });
    const now = await buildFingerprint(run.values.get("{WEB}"));
    if (now !== run.values.get("Staging build fingerprint")) setKey(run, "Staging build fingerprint", now, "run-out");
    const count = (r) => verdicts.filter((v) => v.result === r).length;
    console.log(`\nSIGNED-OUT ROWS: ${verdicts.length} run (${count("Pass")} Pass, ${count("Fail")} Fail), ${auto.length} recorded without running (tier, capability or blocked).`);
    const left = pending.filter((p) => p.row.session === "in").length;
    console.log(left ? `${left} signed-in rows have no result yet: ${QA} next` : `Next: ${QA} summary`);
    return 0;
}
