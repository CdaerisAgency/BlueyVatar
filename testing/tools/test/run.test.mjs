// End-to-end tests of a run against the real plan, with results in a temp folder, a fake fetch and a fake browser tab.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

process.env.QA_DATA_DIR = mkdtempSync(join(tmpdir(), "qa-run-"));
const { QaError, findingStates, loadRun, planRows, requireRun, runValues } = await import("../lib-v4.mjs");
const { default: newRun } = await import("../new-run-v4.mjs");
const { default: record } = await import("../record-v4.mjs");
const { runOutRow } = await import("../run-out-v1.mjs");
const { newestResults, recordJudged, settle } = await import("../store-v1.mjs");
const { validatePlan } = await import("../validate-plan-v4.mjs");
const browser = await import("../browser-v1.mjs");
const { runOut } = await import("../run-out-v1.mjs");
const { scanFiles } = await import("../scan-v1.mjs");
const { CID, DID, ENC_DID, HASH, SIGS } = await import("./fixtures.mjs");

const HANDLE = "qa.example.test";
const rows = new Map(planRows().rows.map((r) => [r.id, r]));
let minute = 0;
/** A fresh run; each gets its own minute, which is its id. */
async function start(...args) {
    const log = console.log;
    console.log = () => {};
    try {
        await newRun(["--offline", "--force", ...args], { now: new Date(2026, 11, 11, 10, minute++) });
    } finally {
        console.log = log;
    }
    return requireRun();
}
const withHandle = ["--handle", HANDLE, "--did", "did:plc:abc"];
const results = (run) => new Map([...newestResults(run.dir)].map(([id, c]) => [id, c]));
const findings = (run) => [...findingStates(run.dir).values()];
const quiet = (fn) => {
    const log = console.log;
    console.log = () => {};
    try {
        return fn();
    } finally {
        console.log = log;
    }
};

const html = (body, headers = {}) => new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8", ...headers } });
const pageRead = (path, o = {}) => ({ readyState: "complete", host: "staging.blueyvatar.com", path, title: "Overview | BlueyVatar", h1: ["Overview"], h2: [], loadMs: 500, ttfbMs: 120, docStatus: 200, navPath: path, redirects: 0, serverErrors: [], clientErrors: [], brokenImages: [], slow: [], innerWidth: 1280, overflowPx: -15, canonical: null, ...o });
const load3 = (path, o) => [{ op: "load3", loads: [pageRead(path, o), pageRead(path, o), pageRead(path, o)], console: { base: 0, entries: [] } }];

test("the plan in the repository has no errors", () => {
    assert.deepEqual(validatePlan().errors, []);
});

test("rows that cannot run are recorded by the tool, each for its own reason", async () => {
    await assert.rejects(start("--tier", "core"), /needs the QA account's handle/);
    const run = await start("--tier", "core", ...withHandle);
    const { auto, pending } = settle(run);
    const done = results(run);
    assert.equal(done.get("S01-07")[3], "Not run"); // full-tier row in a core run
    assert.equal(done.get("S04-12")[8], "capability email-hash missing");
    assert.equal(done.get("S04-12")[3], "Not available");
    assert.equal(done.has("S01-13"), false); // the handle came from new-run, so this row is ready
    assert.ok(auto.length > 0 && pending.some((p) => p.row.id === "S01-01"));
    // Signed-in rows wait for S00-02; nothing is recorded for them until it has a result.
    assert.equal(pending.find((p) => p.row.id === "S03-01").ready, false);
    assert.equal(settle(run).auto.length, 0); // a second pass records nothing twice
});

test("write rows run only on a run a person opened for writes", async () => {
    await assert.rejects(start("--cap", "writes=present", ...withHandle), /--disposable-account/);
    const run = await start("--tier", "full", ...withHandle);
    settle(run);
    assert.equal(results(run).get("S07-01")[8], "capability writes missing");
});

test("a dependency that did not pass blocks its rows", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    recordJudged(run, rows.get("S00-02"), [{ op: "load1", loads: [pageRead("/account")], console: [] }, { op: "viewer", signedIn: false, name: null, did: null }]);
    settle(run);
    assert.equal(results(run).get("S00-02")[3], "Fail");
    assert.equal(results(run).get("S03-01")[8], "dependency S00-02");
});

test("a signed-out row is fetched, judged and recorded with its evidence", async () => {
    const run = await start("--tier", "core", ...withHandle);
    const seen = [];
    const v = await runOutRow(run, rows.get("S01-03"), (url, init) => (seen.push([url.href, init.headers.cookie]), html("<title>API docs | BlueyVatar</title><h1>BlueyVatar delivery API reference</h1>")));
    assert.equal(v.result, "Pass");
    assert.deepEqual(seen, [["https://staging.blueyvatar.com/docs", undefined]]);
    const line = results(run).get("S01-03");
    assert.equal(line[4], "https://staging.blueyvatar.com/docs");
    assert.match(line[6], /title: API docs \| BlueyVatar/);
    assert.equal(JSON.parse(readFileSync(join(run.evidence, line[7]), "utf8"))[0].fields.status, "200");
    assert.equal(findings(run).length, 0);
});

test("a redirect that leaves staging is refused, not followed, and fails the row", async () => {
    const run = await start("--tier", "core", ...withHandle);
    const asked = [];
    const v = await runOutRow(run, rows.get("S04-02"), (url) => (asked.push(url.host), new Response(null, { status: 302, headers: { location: "https://img.blueyvatar.com/default/identicon/80.png" } })));
    assert.deepEqual(asked, ["img-staging.blueyvatar.com"]);
    assert.equal(v.result, "Fail");
    assert.match(readFileSync(join(run.evidence, v.evidence), "utf8"), /REFUSED/);
});

test("failures with one cause share one finding, and a closed issue's failure is a regression", async () => {
    const run = await start("--tier", "full", ...withHandle);
    const prod = () => html('<link rel="canonical" href="https://blueyvatar.com/x">');
    const v = await runOutRow(run, rows.get("S06-01"), prod);
    assert.equal(v.result, "Fail");
    for (const id of ["S03-01", "S03-02", "S03-06"]) recordJudged(run, rows.get(id), load3(new URL(rows.get(id).run.split(" ")[1].replace("{WEB}", "https://x")).pathname, { title: "BlueyVatar", h1: [rows.get(id).checks.match(/h1 = ([^¶]+?) ¶/)[1]] }));
    const all = findings(run);
    assert.equal(all.length, 2);
    const titles = all.find((f) => f.issue === "#423");
    assert.equal(titles.test_id, "S03-01;S03-02;S03-06");
    assert.match(titles.reviewer_note, /^REGRESSION: #423/);
    assert.equal(all.find((f) => f.issue === "#419").test_id, "S06-01");
    assert.equal(results(run).get("S03-02")[9], titles.finding_id);
    // Running a row again does not list it twice.
    recordJudged(run, rows.get("S03-01"), load3("/account", { title: "BlueyVatar" }));
    assert.equal(findings(run).find((f) => f.issue === "#423").test_id, "S03-01;S03-02;S03-06");
});

test("a failure no issue explains is a candidate; the same wrong value on two rows is one finding", async () => {
    const run = await start("--tier", "full", ...withHandle);
    for (const id of ["S01-08", "S01-09"]) await runOutRow(run, rows.get(id), () => new Response("<h1>Server error</h1>", { status: 500, headers: { "content-type": "text/html" } }));
    const status = findings(run).filter((f) => f.signature === "status = -> 500");
    assert.equal(status.length, 1);
    assert.equal(status[0].test_id, "S01-08;S01-09");
    assert.equal(status[0].status, "candidate");
    // The wrong h1 on the error page follows from the 500: it rides along with the status finding, not one of its own.
    assert.equal(findings(run).length, 1);
    assert.match(status[0].actual, /Also failed, as a result: h1 = Privacy \(read Server error\)/);
});

test("a step that answers 502 gives one finding, and no signed path or hash reaches the evidence", async () => {
    const run = await start("--tier", "core", ...withHandle);
    const sig = SIGS[0];
    const v = await runOutRow(run, rows.get("S04-03"), (url) =>
        url.pathname.startsWith("/u/")
            ? new Response(null, { status: 302, headers: { location: `/img/${ENC_DID}/${CID}/${sig}/96.png` } })
            : new Response("<title>502: Bad gateway</title>", { status: 502, headers: { "content-type": "text/html", "cache-control": "no-store" } }),
    );
    assert.equal(v.lines.filter((l) => l.status === "fail").length, 4);
    assert.equal(v.findings.length, 1);
    const [f] = findings(run);
    assert.equal(f.expected, "status = 200");
    assert.match(f.actual, /^502\. Also failed, as a result: content-type starts image\/.*image size.*cache-control/);
    const saved = readFileSync(join(run.evidence, v.evidence), "utf8") + readFileSync(join(run.dir, "results.tsv"), "utf8") + readFileSync(join(run.dir, "findings.tsv"), "utf8");
    assert.ok(!saved.includes(sig) && !saved.includes(CID), "a signed image path was saved");
    assert.match(saved, /302 \/u\/\S+ -> 502 \/img\/…\/…\/…\/96\.png/);
});

test("Console entries are saved with URLs cut to host and short path", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    const signed = `https://img-staging.blueyvatar.com/img/${ENC_DID}/${CID}/${SIGS[0]}/512.webp?v=1`;
    const reading = load3("/account");
    reading[0].console = { base: 0, entries: [{ seq: 1, text: `GET ${signed}: net::ERR_BLOCKED_BY_ORB`, location: signed }, { seq: 2, text: "GET https://static.cloudflareinsights.com/beacon.min.js/vce701823e78c4301a35b7e07294d87301792088814092: net::ERR_NAME_NOT_RESOLVED" }] };
    const v = recordJudged(run, rows.get("S03-01"), reading);
    const saved = readFileSync(join(run.evidence, v.evidence), "utf8") + readFileSync(join(run.dir, "results.tsv"), "utf8") + readFileSync(join(run.dir, "checks.tsv"), "utf8");
    assert.ok(!saved.includes(SIGS[0]) && !saved.includes("?v=1") && !saved.includes(ENC_DID), "a signed image path was saved");
    assert.match(saved, /img-staging\.blueyvatar\.com\/img\/…\/…\/…\/512\.webp: net::ERR_BLOCKED_BY_ORB/);
    // The Cloudflare beacon is still recognized after redaction, so only the image entry counts.
    assert.equal(v.lines.find((l) => l.field === "console count").actual, "1");
});

test("a row with two failed checks reports both", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    const slow = pageRead("/account/profile", { title: "BlueyVatar", h1: ["Profile"], loadMs: 35273 });
    const v = recordJudged(run, rows.get("S03-02"), [{ op: "load3", loads: [slow, pageRead("/account/profile", { title: "BlueyVatar", h1: ["Profile"] }), slow], console: [] }]);
    assert.deepEqual(v.lines.filter((l) => l.status === "fail").map((l) => l.field), ["title", "loadMs max"]);
    assert.equal(v.findings.length, 2);
    assert.match(results(run).get("S03-02")[8], /title = .*loadMs max <= 10000/);
    assert.match(results(run).get("S03-02")[6], /loadMs: 35273, 500, 35273/);
});

test("Pass and Fail cannot be typed in; the other results need a note", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    assert.throws(() => record(["result", "S03-01", "--result", "Pass", "--note", "looked fine"]), /come from the judge/);
    assert.throws(() => record(["result", "S03-01", "--result", "Plan mismatch"]), /--note is required/);
    quiet(() => record(["result", "S03-01", "--result", "Plan mismatch", "--note", "no h1 on the page"]));
    assert.equal(results(run).get("S03-01")[3], "Plan mismatch");
    assert.throws(() => record(["result", "S01-07", "--result", "Blocked", "--note", "x"]), /tier full/);
});

test("judge takes readings from a file and refuses readings of another page", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    const file = join(process.env.QA_DATA_DIR, "reading.json");
    writeFileSync(file, JSON.stringify(load3("/account/avatars")));
    assert.throws(() => record(["judge", "S03-01", "--json-file", file]), /loaded \/account\/avatars with no redirect/);
    assert.equal(results(run).has("S03-01"), false);
    writeFileSync(file, JSON.stringify(load3("/account")));
    quiet(() => record(["judge", "S03-01", "--json-file", file]));
    assert.equal(results(run).get("S03-01")[3], "Pass");
    writeFileSync(file, "not json");
    assert.throws(() => record(["judge", "S03-01", "--json-file", file]), /not JSON/);
});

test("a row done by hand is judged from the fields reported", async () => {
    const run = await start("--tier", "full", "--cap", "writes=present", "--disposable-account", ...withHandle);
    const file = join(process.env.QA_DATA_DIR, "fields.json");
    writeFileSync(file, JSON.stringify({ before: false, saved: "Saved. Changes apply on the next request.", after: true, restored: true }));
    quiet(() => record(["judge", "S07-01", "--json-file", file]));
    const line = results(run).get("S07-01");
    assert.equal(line[3], "Fail"); // the setting was not put back
    assert.match(line[8], /restored = \$before/);
});

test("a run takes no results once the plan it started with has changed", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    writeFileSync(join(run.dir, "run-values.tsv"), readFileSync(join(run.dir, "run-values.tsv"), "utf8").replace(/^Plan sha256\t\w+/m, "Plan sha256\told"));
    assert.throws(requireRun, (e) => e instanceof QaError && /STALE RUN/.test(e.message));
    await start("--tier", "smoke"); // it does not block a new run, which takes the handle of the earlier run
});

/** A stand-in for omp's tab: serves page readings per path and records what was asked of it. */
function fakeTab(pages) {
    const tab = { at: "/account", width: 1280, calls: [], seq: 0 };
    tab.goto = async (url) => {
        tab.at = new URL(url).pathname;
        tab.calls.push(`goto ${tab.at}`);
        tab.seq++;
    };
    tab.evaluate = async (script) => {
        if (script === browser.SCRIPTS.read) return { ...(pages[tab.at] ?? pageRead(tab.at)), innerWidth: tab.width };
        if (script === browser.SCRIPTS.viewer) return { signedIn: true, name: HANDLE, did: "did%3Aplc%3Aabc" };
        if (script === browser.SCRIPTS.hosts) return { linkHosts: ["staging.blueyvatar.com"], imageHosts: ["img-staging.blueyvatar.com"] };
        if (script === "window.innerWidth") return tab.width;
        return { host: "staging.blueyvatar.com", path: tab.at };
    };
    tab.errors = async ({ since } = {}) => (tab.calls.push(`errors ${since ?? "all"}`), { entries: [], nextSeq: tab.seq });
    tab.emulate = async ({ viewport }) => (tab.calls.push(`width ${viewport.width}`), (tab.width = viewport.width));
    return tab;
}
const noSleep = { sleep: async () => {} };

test("the browser helper takes three loads, reads the console after the first, and records the row", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    const tab = fakeTab({});
    const v = await browser.runRow(tab, "S03-01", noSleep);
    assert.equal(v.result, "Pass");
    assert.deepEqual(tab.calls, ["errors all", "goto /account", "errors 0", "goto /account", "goto /account"]);
    assert.equal(results(run).get("S03-01")[3], "Pass");
});

test("a phone row sets the width, proves it, and restores it even when the page fails", async () => {
    const run = await start("--tier", "core", ...withHandle);
    const tab = fakeTab({ "/pricing": pageRead("/pricing", { overflowPx: 40 }) });
    recordJudged(run, rows.get("S00-02"), [{ op: "load1", loads: [pageRead("/account")], console: [] }, { op: "viewer", signedIn: true, name: HANDLE, did: "did%3Aplc%3Aabc" }]);
    const v = await browser.runRow(tab, "S05-01", noSleep);
    assert.equal(v.result, "Pass");
    assert.equal(v.lines.find((l) => l.field === "innerWidth").actual, "375");
    assert.deepEqual([tab.calls[0], tab.calls.at(-1), tab.width], ["width 375", "width 1280", 1280]);
    tab.evaluate = async () => {
        throw new Error("tab closed");
    };
    await assert.rejects(browser.runRow(tab, "S05-02", noSleep));
    assert.equal(tab.calls.at(-1), "width 1280");
});

test("a sign-in page stops the run and nothing more is recorded", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    const tab = fakeTab({ "/account": pageRead("/login", { navPath: "/login", redirects: 1 }) });
    const report = await browser.runIn(tab, { ...noSleep, fetchImpl: async () => html("") });
    assert.match(report, /RUN STOPPED: signed out/);
    assert.equal(runValues(run.dir).get("Run stopped"), "signed out");
    assert.equal(results(run).has("S00-02"), false);
    assert.equal(readdirSync(run.evidence).length, 0);
});

test("runIn runs every signed-in row in plan order and leaves the signed-out rows alone", async () => {
    const run = await start("--tier", "smoke", ...withHandle);
    const pages = { "/account": pageRead("/account"), "/account/profile": pageRead("/account/profile", { title: "Profile | BlueyVatar", h1: ["Profile"] }), "/": pageRead("/", { title: "BlueyVatar", h1: ["Home"] }) };
    const report = await browser.runIn(fakeTab(pages), { ...noSleep, fetchImpl: async () => html("") });
    const done = results(loadRun(run.id));
    assert.deepEqual(["S00-02", "S00-03", "S03-01", "S03-02"].map((id) => done.get(id)?.[3]), ["Pass", "Pass", "Pass", "Pass"]);
    assert.equal(done.has("S01-01"), false);
    assert.match(report, /Signed-in rows are done/);
});

test("no file a run writes holds a signed path, DID, content id or hash, whatever staging answers", async () => {
    const run = await start("--tier", "full", "--handle", HANDLE, "--did", DID, "--email-hash", HASH);
    const signed = (n) => `https://img-staging.blueyvatar.com/img/${ENC_DID}/${CID}/${SIGS[n % 2]}/96.png?v=1`;
    // Every answer carries identifiers: redirects to signed image paths, a 502 page that quotes its URL, pages that name the DID and a hash.
    const leaky = async (url) => {
        if (/^\/(u|avatar)\//.test(url.pathname)) return new Response(null, { status: 302, headers: { location: signed(1) } });
        if (url.pathname.startsWith("/img/")) return new Response(`<title>502</title><h1>${url.href} failed</h1>`, { status: 502, headers: { "content-type": "text/html" } });
        // A JSON error whose docs link has a fragment and a query: fetch-v4 stores the error object as an escaped JSON string.
        if (/^\/(profiles|verified-accounts)\//.test(url.pathname)) {
            const error = { code: "invalid_key", message: `bad key for ${DID}`, docs: `https://blueyvatar.com/docs/errors?sig=${SIGS[0]}#invalid_key` };
            return new Response(JSON.stringify({ error }), { status: 401, headers: { "content-type": "application/json" } });
        }
        const html = `<title>${DID} | BlueyVatar</title><h1>${DID}</h1><h2>${HASH}</h2><link rel="canonical" href="https://staging.blueyvatar.com/p/${ENC_DID}?x=${SIGS[0]}">`;
        return new Response(html, { status: 200, headers: { "content-type": "text/html", location: signed(0) } });
    };
    await runOut(run, { fetchImpl: leaky });
    // Signed-in rows: readings as the Claude pane path passes them, unredacted, with identifiers in every list.
    const tab = fakeTab({});
    const evaluate = tab.evaluate;
    tab.evaluate = async (script) => {
        if (script === browser.SCRIPTS.viewer) return { signedIn: true, name: HANDLE, did: ENC_DID };
        const r = await evaluate(script);
        if (script !== browser.SCRIPTS.read) return r;
        return { ...r, title: `${DID}`, canonical: signed(0), slow: [{ ms: 956, path: signed(1) }], clientErrors: [`404 ${signed(0)}`], brokenImages: [signed(1)], serverErrors: [`502 ${signed(0)}`] };
    };
    tab.errors = async ({ since } = {}) => ({ entries: since === undefined ? [] : [{ seq: 1, text: `GET ${signed(0)}: net::ERR_BLOCKED_BY_ORB`, location: signed(1) }], nextSeq: 0 });
    const report = await browser.runIn(tab, { ...noSleep, fetchImpl: leaky });
    assert.ok(!/(did:plc:|%3A)[a-z]{5}|bafkrei[a-z]|NVfdEBiZ|59cr2zI7|733e386e/.test(report), `the runIn report printed an identifier:\n${report}`);
    const files = [run.dir, run.evidence].flatMap((d) => readdirSync(d).filter((f) => f !== "run-values.tsv").map((f) => join(d, f)));
    assert.ok(files.length > 40, "the run wrote its files");
    assert.deepEqual(scanFiles(files), []);
    for (const f of files.filter((f) => f.endsWith(".json"))) assert.doesNotThrow(() => JSON.parse(readFileSync(f, "utf8")), `${f} is not valid JSON after redaction`);
    assert.equal(results(run).size, planRows().rows.length);
});
