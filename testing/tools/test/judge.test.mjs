import assert from "node:assert/strict";
import { test } from "node:test";
import { causes, flattenStep, judge, parseCheck, rawProblems, redactUrls, signature } from "../judge-v1.mjs";
import { imageSize } from "../fetch-v4.mjs";

const staging = (h) => h === "staging.blueyvatar.com";
const fields = (o) => new Map(Object.entries(o));
const load = (o = {}) => ({ readyState: "complete", host: "staging.blueyvatar.com", path: "/account", title: "Overview | BlueyVatar", h1: ["Overview"], h2: [], loadMs: 500, ttfbMs: 120, docStatus: 200, navPath: "/account", redirects: 0, serverErrors: [], clientErrors: [], brokenImages: [], slow: [{ ms: 90, path: "/_next/x.js" }], innerWidth: 1280, overflowPx: -15, canonical: null, ...o });
const statuses = (checks, steps) => judge(checks, steps).lines.map((l) => l.status);

test("a failed status is the cause of the other failed checks on its step, and only its step", () => {
    const steps = [fields({ status: "502", "content-type": "text/html", title: "x" }), fields({ status: "200", title: "y" })];
    const fails = judge(["status = 200", "content-type starts image/", "2:title = z", "all:title = q"], steps).lines.filter((l) => l.status === "fail");
    const groups = causes(fails, 2).map((c) => [c.line.text, c.follows.map((l) => l.text)]);
    // `all:` touches the failed step, so it follows from the 502; step 2's own title is a cause of its own.
    assert.deepEqual(groups, [["status = 200", ["content-type starts image/", "all:title = q"]], ["2:title = z", []]]);
    // Without a failed status every failed check is its own cause (a wrong title and a slow load stay two findings).
    assert.equal(causes(judge(["title = a", "loadMs max <= 1"], [fields({ title: "b", "loadMs max": "9" })]).lines, 1).length, 2);
});

test("URLs in text keep host and short path only", () => {
    assert.equal(redactUrls("GET https://img-staging.blueyvatar.com/img/did%3Aplc%3Aabcdefghijklmnopqrstuvwx/96.png?sig=abc: failed"), "GET img-staging.blueyvatar.com/img/…/96.png: failed");
    assert.equal(redactUrls("no url here"), "no url here");
});

test("a check line splits at the first operator, so values may hold operators and separators", () => {
    assert.deepEqual({ ...parseCheck("title = API docs | BlueyVatar"), text: undefined }, { text: undefined, warn: false, step: 1, field: "title", op: "=", value: "API docs | BlueyVatar" });
    assert.equal(parseCheck("h2 has not Pro").op, "has not");
    assert.equal(parseCheck("h2 has not Pro").value, "Pro");
    assert.equal(parseCheck("warn loadMs max <= 3000").warn, true);
    assert.equal(parseCheck("all:canonical host = staging.blueyvatar.com").step, "all");
    assert.equal(parseCheck("3:x-frame-options is absent").step, 3);
    assert.throws(() => parseCheck("status 200"));
    assert.throws(() => parseCheck("status ="));
    assert.throws(() => parseCheck("serverErrors is empty now"));
    assert.throws(() => parseCheck("h2 matches ("));
});

test("each operator judges present, empty and absent fields", () => {
    const step = fields({ status: "200", h2: "Free | Plus | Business", errors: "", title: "Pricing | BlueyVatar", ms: "not complete" });
    assert.deepEqual(statuses(["status = 200", "status != 404", "status <= 200", "status >= 201", "h2 has Plus", "h2 has not Pro", "h2 has Pro", "errors is empty", "title ends | BlueyVatar", "title matches ^Pric"], [step]), ["ok", "ok", "ok", "fail", "ok", "ok", "fail", "ok", "ok", "ok"]);
    // A reading that was never taken cannot pass a check, except the check that it is absent.
    assert.deepEqual(statuses(["gone is absent", "gone is empty", "gone = ", "gone != x", "gone has not x", "gone lacks x", "status is absent"].filter((c) => c !== "gone = "), [step]), ["ok", "fail", "fail", "fail", "fail", "fail"]);
    // A load that never completed is over any limit.
    assert.deepEqual(statuses(["ms <= 10000"], [step]), ["fail"]);
});

test("a warn line is reported and does not fail the row; a plain failure does", () => {
    const step = fields({ "loadMs max": "4200" });
    const slow = judge(["loadMs max <= 10000", "warn loadMs max <= 3000"], [step]);
    assert.equal(slow.result, "Pass");
    assert.deepEqual(slow.lines.map((l) => l.status), ["ok", "warn"]);
    assert.equal(judge(["loadMs max <= 4000"], [step]).result, "Fail");
});

test("step prefixes: N reads one step, all needs every step, a missing step fails", () => {
    const steps = [fields({ status: "200", host: "a" }), fields({ status: "400", host: "a" })];
    assert.deepEqual(statuses(["status = 200", "2:status = 400", "all:host = a", "all:status = 200", "3:status = 200"], steps), ["ok", "ok", "ok", "fail", "fail"]);
    assert.match(judge(["all:status = 200"], steps).lines[0].actual, /step 2: 400/);
});

test("a $name value compares with another field of the same step", () => {
    const step = fields({ before: "false", after: "true", restored: "false" });
    assert.equal(judge(["after != $before", "restored = $before"], [step]).result, "Pass");
    assert.equal(judge(["restored = $before"], [fields({ before: "false", restored: "true" })]).result, "Fail");
});

test("typographic and straight quotes compare equal; other text is exact", () => {
    assert.equal(judge(["h1 = Don't"], [fields({ h1: "Don\u2019t" })]).result, "Pass");
    assert.equal(judge(["h1 = Sign in"], [fields({ h1: "Sign In" })]).result, "Fail");
});

test("three loads: the slowest is judged, and an incomplete load is not a number", () => {
    const f = flattenStep({ op: "load3", loads: [load({ loadMs: 820 }), load({ loadMs: 35273, ttfbMs: 34900 }), load({ loadMs: 951 })], console: [] });
    assert.equal(f.get("loadMs"), "820, 35273, 951");
    assert.equal(f.get("loadMs max"), "35273");
    assert.equal(f.get("slowest"), "34900 ms document, time to first byte (load 2)");
    const stuck = flattenStep({ op: "load3", loads: [load(), load({ readyState: "loading", loadMs: 0 }), load()], console: [] });
    assert.equal(stuck.get("loadMs max"), "not complete");
    assert.equal(judge(["loadMs max <= 10000"], [stuck]).result, "Fail");
});

test("failed requests of every load are collected; page facts come from the first load", () => {
    const f = flattenStep({ op: "load3", loads: [load({ title: "A" }), load({ title: "B", serverErrors: ["500 /api/x"], docStatus: 500 }), load({ clientErrors: ["404 /a.js"], brokenImages: ["img-staging.blueyvatar.com/x.png"] })], console: [] });
    assert.equal(f.get("title"), "A");
    assert.equal(f.get("docStatus"), "200 | 500");
    assert.equal(f.get("serverErrors"), "500 /api/x");
    assert.equal(f.get("clientErrors"), "404 /a.js");
    assert.equal(f.get("brokenImages"), "img-staging.blueyvatar.com/x.png");
    assert.equal(judge(["docStatus = 200", "serverErrors is empty", "clientErrors is empty", "brokenImages is empty"], [f]).lines.filter((l) => l.status === "fail").length, 4);
});

test("console: only the Cloudflare beacon, pane self-blocks and earlier-load entries are left out", () => {
    const entries = [
        { seq: 1, text: "GET https://static.cloudflareinsights.com/beacon.min.js/v1: net::ERR_NAME_NOT_RESOLVED", location: "https://static.cloudflareinsights.com/beacon.min.js/v1" },
        { seq: 2, text: "GET https://img-staging.blueyvatar.com/x.png: net::ERR_NAME_NOT_RESOLVED" },
        "Failed to load resource: net::ERR_BLOCKED_BY_CLIENT",
        "TypeError: x is undefined (from an earlier page load)",
        "Uncaught TypeError: y is not a function",
    ];
    const f = flattenStep({ op: "load1", loads: [load()], console: { base: 0, entries } });
    assert.equal(f.get("console count"), "2");
    assert.equal(f.get("console excluded"), "3");
    assert.match(f.get("console entries"), /img-staging.*\| Uncaught TypeError/);
    // No console reading at all cannot pass a console check.
    assert.equal(judge(["console count = 0"], [flattenStep({ op: "load1", loads: [load()] })]).result, "Fail");
});

test("other steps flatten by key: lists join with the separator, nested keys with a space", () => {
    const f = flattenStep({ op: "header", first: { signIn: 1, accountMenu: false }, settled: { signIn: 0, accountMenu: true } });
    assert.equal(f.get("settled accountMenu"), "true");
    assert.equal(flattenStep({ op: "hosts", linkHosts: ["staging.blueyvatar.com", "stripe.com"], imageHosts: [] }).get("linkHosts"), "staging.blueyvatar.com | stripe.com");
    assert.equal(judge(["linkHosts has not blueyvatar.com", "imageHosts has not blueyvatar.com"], [flattenStep({ op: "hosts", linkHosts: ["staging.blueyvatar.com"], imageHosts: [] })]).result, "Pass");
    assert.equal(flattenStep({ op: "viewer", signedIn: true, name: null }).has("name"), false);
});

test("readings that do not fit the steps are refused", () => {
    const step3 = [{ op: "load3", url: "https://staging.blueyvatar.com/pricing" }];
    assert.match(rawProblems(step3, [{ loads: [load(), load()] }], staging), /exactly 3/);
    assert.match(rawProblems(step3, [{ loads: [load({ host: "blueyvatar.com" }), load(), load()] }], staging), /not a staging host/);
    // The 2026-12-06 run recorded /account/avatars under a row whose step loads /pricing.
    const offPlan = load({ path: "/account/avatars", navPath: "/account/avatars" });
    assert.match(rawProblems(step3, [{ loads: [offPlan, offPlan, offPlan] }], staging), /loaded \/account\/avatars with no redirect/);
    // A redirect the app made is a reading for the checks, never a refusal.
    const redirected = load({ path: "/login", navPath: "/login", redirects: 1 });
    assert.equal(rawProblems(step3, [{ loads: [redirected, redirected, redirected] }], staging), null);
    const right = load({ path: "/pricing", navPath: "/pricing" });
    assert.equal(rawProblems(step3, [{ loads: [right, right, right] }], staging), null);
    assert.match(rawProblems(step3, [], staging), /no reading/);
});

test("one cause, one signature: the same wrong value groups, different limits do not", () => {
    const [a, b, c] = judge(["title = Overview | BlueyVatar", "title = Profile | BlueyVatar", "title = Appeal | BlueyVatar"], [fields({ title: "BlueyVatar" })]).lines;
    assert.equal(signature(a), signature(b));
    const other = judge(["title = Appeal | BlueyVatar"], [fields({ title: "Appeal a decision | BlueyVatar" })]).lines[0];
    assert.notEqual(signature(c), signature(other));
    const [slow1, slow2] = [judge(["loadMs max <= 10000"], [fields({ "loadMs max": "35273" })]).lines[0], judge(["loadMs max <= 10000"], [fields({ "loadMs max": "35507" })]).lines[0]];
    assert.equal(signature(slow1), signature(slow2));
});

test("image size is read from PNG, GIF, JPEG and WebP headers", () => {
    const png = Buffer.alloc(33);
    png.writeUInt32BE(0x89504e47, 0);
    png.writeUInt32BE(80, 16);
    png.writeUInt32BE(96, 20);
    assert.equal(imageSize(png), "80x96");
    const gif = Buffer.concat([Buffer.from("GIF89a"), Buffer.from([0x40, 0x00, 0x20, 0x00, 0, 0, 0])]);
    assert.equal(imageSize(gif), "64x32");
    // SOI, an APP0 segment of length 4, then SOF0 with height 200 and width 300.
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xc8, 0x01, 0x2c, 0x03, 0, 0, 0, 0]);
    assert.equal(imageSize(jpeg), "300x200");
    const webp = Buffer.alloc(32);
    webp.write("RIFF", 0, "latin1");
    webp.write("WEBPVP8X", 8, "latin1");
    webp.writeUIntLE(127, 24, 3);
    webp.writeUIntLE(63, 27, 3);
    assert.equal(imageSize(webp), "128x64");
    assert.equal(imageSize(Buffer.from('{"error":"x"}')), null);
});
