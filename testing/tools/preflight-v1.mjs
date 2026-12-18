// Checks that a run can start, before one is created: node, the plan, the QA handle, staging, and the state of
// the current run. Prints one line per check and what to do about each problem. Exit 1 when a problem blocks a run.
// Usage: pnpm -s qa preflight [--handle <handle>]
import { QA, flags, loadRun, planRows, qaAccount, staleReason, stopReason } from "./lib-v4.mjs";
import { fetchOut } from "./fetch-v4.mjs";
import { newestResults } from "./store-v1.mjs";
import { validatePlan } from "./validate-plan-v4.mjs";

export default async function main(argv, { fetchImpl = fetch } = {}) {
    let problems = 0;
    const ok = (m) => console.log(`OK       ${m}`);
    const note = (m) => console.log(`NOTE     ${m}`);
    const bad = (m) => (problems++, console.log(`PROBLEM  ${m}`));

    const major = Number(process.versions.node.split(".")[0]);
    if (major >= 22) ok(`node ${process.versions.node}`);
    else bad(`node ${process.versions.node}: version 22 or newer is needed`);

    const plan = validatePlan();
    if (plan.errors.length) bad(`the plan has ${plan.errors.length} errors: ${QA} validate`);
    else ok(`plan: ${plan.rows.length} rows, no errors`);

    const web = await fetchOut("https://staging.blueyvatar.com/api/health", { timeout: 90, fetchImpl });
    if (web.fields.get("status") === "200") ok(`staging web answers (${web.fields.get("time ms")} ms)`);
    else bad(`staging web health: status ${web.fields.get("status")}. Staging is down or still waking; try again in a minute.`);
    const img = await fetchOut("https://img-staging.blueyvatar.com/readyz", { timeout: 90, fetchImpl });
    if (img.fields.get("status") === "200") ok(`staging image host answers (${img.fields.get("time ms")} ms)`);
    else bad(`staging image host readiness: status ${img.fields.get("status")}`);

    const known = qaAccount();
    const handle = flags(argv).get("handle") ?? known.handle;
    if (!handle) bad(`no QA handle, and a run cannot start without one. Pass --handle to new-run, or put {"handle": "..."} in testing/qa-local.json (gitignored).`);
    else {
        const p = await fetchOut(`https://img-staging.blueyvatar.com/profile/${handle}`, { timeout: 90, fetchImpl });
        if (p.fields.get("json did")) ok("the QA handle resolves to a DID on staging");
        else bad(`the QA handle does not resolve on staging (status ${p.fields.get("status")}). Check the handle.`);
    }
    if (!known.emailHash) note("no email hash, so the linked-email avatar row will be Not available (--email-hash at new-run, or emailHash in testing/qa-local.json).");

    const run = loadRun();
    if (!run) ok(`no run yet: ${QA} new-run --tier smoke|core|full`);
    else if (staleReason(run)) ok(`run ${run.id} takes no more results (${staleReason(run)}): ${QA} new-run --tier <tier>`);
    else if (stopReason(run)) note(`run ${run.id} is stopped: ${stopReason(run)}. Start a new run, or a person clears the stop.`);
    else {
        const left = planRows().rows.length - newestResults(run.dir).size;
        if (left > 0) note(`run ${run.id} is in progress (${left} rows without a result). Resume it: ${QA} next`);
        else ok(`run ${run.id} is complete: ${QA} summary, or start a new run`);
    }

    note("signed-in rows need one browser tab signed in to staging as the QA account, by a person. With omp's browser, check it with: await qa.preflight(tab) (PROC-OMP).");
    console.log(problems ? `\n${problems} problem(s). Fix them before starting a run.` : "\nReady.");
    return problems ? 1 : 0;
}
