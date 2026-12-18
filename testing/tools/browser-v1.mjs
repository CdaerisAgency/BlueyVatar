// The signed-in rows, driven through omp's relay browser tab. Import this module in the omp eval tool (JavaScript):
//
//   const qa = await import("<repo>/testing/tools/browser-v1.mjs");
//   const tab = await browser.open({ name: "qa", app: "relay", target: "https://staging.blueyvatar.com/account" });
//   await qa.preflight(tab);   // is the tab on staging and signed in as the QA account?
//   await qa.runIn(tab);       // every signed-in row: loads, reads, judges and records
//   await qa.runRow(tab, "S03-01");   // one row again (the manager's re-check)
//
// The page scripts below are also what the Claude browser pane runs (`pnpm -s qa page-script read`), so both
// browser paths read the same fields. A person signs the tab in. Nothing here signs in, submits a form or
// opens a host outside the staging list.
/* global document, location, window -- pageRead, viewer, hosts and header run in the browser page, not in node */
import { QA, STAGING_HOSTS, fail, filler, isStagingHost, planRows, requireRun, rowSteps, stopReason } from "./lib-v4.mjs";
import { buildFingerprint } from "./fetch-v4.mjs";
import { redactPath } from "./redact-v1.mjs";
import { recordJudged, setKey, settle, verdictText } from "./store-v1.mjs";

/**
 * Runs in the page. Reads what a row judges, from the page and its performance entries. Paths only, never a
 * query, cut by redact-v1's redactPath (passed in, so the page and node cut paths the same way).
 */
function pageRead(hosts, redactPath) {
    const nav = performance.getEntriesByType("navigation")[0];
    const res = performance.getEntriesByType("resource");
    const short = (name) => {
        try {
            const u = new URL(name, location.href);
            return (u.host === location.host ? "" : u.host) + redactPath(u.pathname);
        } catch {
            return "(unreadable url)";
        }
    };
    const withStatus = (test) => [nav, ...res].filter((e) => e && test(e.responseStatus)).map((e) => `${e.responseStatus} ${short(e.name)}`);
    return {
        readyState: document.readyState,
        host: location.host,
        path: location.pathname,
        title: document.title,
        h1: [...document.querySelectorAll("h1")].map((h) => h.innerText.trim()),
        h2: [...document.querySelectorAll("h2")].map((h) => h.innerText.trim()).slice(0, 10),
        loadMs: nav ? Math.round(nav.loadEventEnd || 0) : null,
        ttfbMs: nav ? Math.round(nav.responseStart) : null,
        docStatus: nav ? nav.responseStatus : null,
        // The document that loaded and how many redirects led to it: tells a redirect from a wrong page.
        navPath: nav ? new URL(nav.name).pathname : null,
        redirects: nav ? nav.redirectCount : null,
        serverErrors: withStatus((s) => s >= 500 || s === 429),
        clientErrors: withStatus((s) => s >= 400 && s < 500 && s !== 429),
        // An image on a staging host that finished loading with no pixels. SVG is left out: one with no size of its own reports zero width.
        brokenImages: [...document.images]
            .filter((i) => i.complete && i.naturalWidth === 0 && (i.currentSrc || i.src))
            .map((i) => new URL(i.currentSrc || i.src, location.href))
            .filter((u) => hosts.includes(u.host) && !/\.svg$/i.test(u.pathname))
            .map((u) => short(u.href)),
        slow: res.map((e) => ({ ms: Math.round(e.duration), path: short(e.name) })).sort((a, b) => b.ms - a.ms).slice(0, 3),
        innerWidth: window.innerWidth,
        overflowPx: document.documentElement.scrollWidth - window.innerWidth,
        canonical: document.querySelector('link[rel="canonical"]')?.href ?? null,
    };
}
function viewer() {
    return fetch("/api/viewer").then((r) => r.json()).then((v) => ({ signedIn: v.signedIn, name: v.name ?? null, did: (v.avatarSrc ?? "").match(/did%3A[^?/]+/)?.[0] ?? null }));
}
function hosts() {
    const of = (list, url) => [...new Set(list.map(url).filter(Boolean).map((u) => new URL(u, location.href).host))];
    return { linkHosts: of([...document.querySelectorAll("a[href]")], (a) => a.href), imageHosts: of([...document.images], (i) => i.currentSrc || i.src) };
}
/** The header right after load and once it settles (up to 5 seconds), because it is drawn before the session is known. */
async function header() {
    const read = () => ({
        signIn: [...document.querySelectorAll("header a, [role=banner] a")].filter((a) => a.innerText.trim() === "Sign in").length,
        accountMenu: [...document.querySelectorAll("header button[aria-label], [role=banner] button[aria-label]")].some((x) => x.getAttribute("aria-label").startsWith("Account menu")),
    });
    const first = read();
    let settled = first;
    for (const start = Date.now(); Date.now() - start < 5000 && !settled.accountMenu; settled = read()) await new Promise((r) => setTimeout(r, 100));
    return { first, settled };
}

/** Page scripts as expressions, for `tab.evaluate` and for the pane's `javascript_tool`. */
export const SCRIPTS = {
    read: `(${pageRead})(${JSON.stringify(STAGING_HOSTS)}, ${redactPath})`,
    viewer: `(${viewer})()`,
    hosts: `(${hosts})()`,
    header: `(${header})()`,
};

const PHONE = { width: 375, height: 812 };
const DESKTOP = { width: 1280, height: 800 };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Thrown when a stop rule holds. The reason is already recorded as key `Run stopped`. */
export class QaStop extends Error {}
function stop(run, reason) {
    setKey(run, "Run stopped", reason, "browser");
    throw new QaStop(`RUN STOPPED: ${reason}. Run no more rows. Tell the user why and give the run id ${run.id}.`);
}

/** One navigation and its reading. Waits for the load event for up to 40 seconds (rule R2), then reads whatever is there. */
async function load(tab, url, run, sleep) {
    let gotoError;
    try {
        await tab.goto(url);
    } catch (e) {
        gotoError = String(e?.message ?? e).slice(0, 200); // a slow page can outlast goto; the reads below decide
    }
    let r;
    for (let i = 0; i < 40; i++) {
        // A read can fail while the document is being replaced; the next one decides.
        r = (await tab.evaluate(SCRIPTS.read).catch(() => null)) ?? r;
        if (r?.readyState === "complete" && r.loadMs > 0) break;
        await sleep(1000);
    }
    if (!r) stop(run, "browser unavailable");
    if (!isStagingHost(r.host)) stop(run, `STOPPED host ${r.host}`);
    if (r.path === "/login" && new URL(url).pathname !== "/login") stop(run, "signed out");
    return gotoError ? { ...r, gotoError } : r;
}

/** A load1 or load3 step: the console window is the first load only (rule R4); loads are 3 seconds apart (rule R6). */
async function loadStep(tab, step, run, sleep) {
    const out = { op: step.op, url: step.url, phone: step.phone, loads: [] };
    if (step.phone) await tab.emulate({ viewport: PHONE });
    try {
        const base = (await tab.errors({})).nextSeq;
        for (let i = 0; i < (step.op === "load3" ? 3 : 1); i++) {
            if (i) await sleep(3000);
            out.loads.push(await load(tab, step.url, run, sleep));
            if (i === 0) out.console = { base, entries: (await tab.errors({ since: base })).entries.map((e) => ({ seq: e.seq, text: String(e.text ?? "").slice(0, 300), location: String(e.location ?? "").replace(/[?#].*$/, "") })) };
        }
    } finally {
        if (step.phone) {
            await tab.emulate({ viewport: DESKTOP });
            out.restoredInnerWidth = await tab.evaluate("window.innerWidth");
        }
    }
    return out;
}

/** Where the tab is and who is signed in. Navigates nowhere. `problems` is empty when signed-in rows can run. */
export async function preflight(tab) {
    const at = await tab.evaluate("({ host: location.host, path: location.pathname })");
    const problems = [];
    if (!isStagingHost(at.host)) return { ...at, signedIn: null, problems: [`the tab is on ${at.host}, which is not a staging host. Attach the signed-in staging tab.`] };
    const v = await tab.evaluate(SCRIPTS.viewer);
    if (!v.signedIn) problems.push("the tab is not signed in. A person signs it in; never sign in yourself.");
    const run = requireRun();
    const fill = filler(run.values);
    if (v.signedIn && v.name !== fill("<handle>")) problems.push(`the tab is signed in as another account than the run's QA handle. Start the run with ${QA} new-run --handle <the tab's handle>.`);
    return { ...at, signedIn: v.signedIn, handle: v.name, problems };
}

/** Runs one signed-in row: does its steps in the tab, then judges and records it. Returns the verdict. */
export async function runRow(tab, id, { sleep = pause } = {}) {
    const run = requireRun();
    if (stopReason(run)) fail(`RUN STOPPED: ${stopReason(run)}`, 1);
    const row = planRows().rows.find((r) => r.id === id);
    if (!row || row.session !== "in") fail(`${id} is not a signed-in row (${QA} list shows them)`);
    const blocked = settle(run, [row]).auto[0];
    if (blocked) return { id, result: blocked.result, note: blocked.note, lines: [], findings: [] };
    const steps = rowSteps(row, filler(run.values));
    if (steps.some((s) => s.op === "do")) fail(`${id} is done by hand: ${QA} show ${id}, then ${QA} judge ${id} --json-file <file>`);
    const raw = [];
    for (const step of steps) {
        if (step.op === "load1" || step.op === "load3") raw.push(await loadStep(tab, step, run, sleep));
        else raw.push({ op: step.op, ...(await tab.evaluate(SCRIPTS[step.op])) });
    }
    return recordJudged(run, row, raw);
}

/**
 * Runs every signed-in row that has no result, in plan order, and returns a text report. Stops at a stop rule, and
 * at a row done by hand (a write row), which the report names.
 */
export async function runIn(tab, { sleep = pause, fetchImpl } = {}) {
    const run = requireRun();
    const out = [];
    const pre = await preflight(tab);
    if (pre.signedIn === false) setKey(run, "cap:signed-in", "missing", "browser");
    else if (pre.problems.length) return `NOT STARTED: ${pre.problems.join(" ")}`;
    try {
        for (;;) {
            const next = settle(run).pending.find((p) => p.ready && p.row.session === "in")?.row;
            if (!next) break;
            if (rowSteps(next).some((s) => s.op === "do")) {
                out.push(`${next.id} is done by hand: ${QA} show ${next.id}. Call runIn again after you record it.`);
                return out.join("\n");
            }
            out.push(verdictText(await runRow(tab, next.id, { sleep })));
        }
    } catch (e) {
        if (!(e instanceof QaStop)) throw e;
        out.push(e.message);
        return out.join("\n");
    }
    const now = await buildFingerprint(run.values.get("{WEB}"), fetchImpl);
    if (now !== run.values.get("Staging build fingerprint")) setKey(run, "Staging build fingerprint", now, "browser");
    out.push(pre.signedIn === false ? "The tab is not signed in: the signed-in rows were recorded Not available." : "Signed-in rows are done.", `Next: ${QA} summary`);
    return out.join("\n");
}

export default function main(argv) {
    const name = argv[0] ?? "read";
    if (!SCRIPTS[name]) fail(`usage: ${QA} page-script read|viewer|hosts|header`);
    console.log(SCRIPTS[name]);
    return 0;
}
