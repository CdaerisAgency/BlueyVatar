// Creates a run folder under testing/results/ and seeds every starting key, including the QA handle and DID, so
// signed-out rows never wait for the browser.
// Usage: pnpm -s qa new-run [--tier smoke|core|full] [--handle <handle>] [--did <did>] [--email-hash <hex>]
//          [--build <commit or tag>] [--cap name=present ...] [--disposable-account] [--offline] [--force]
//   --handle       the QA account's handle. Default: "handle" in testing/qa-local.json (gitignored), then the
//                  handle of the newest earlier run. A run cannot start without one.
//   --did          its DID. Default: read from the staging profile API for the handle.
//   --email-hash   SHA-256 (or MD5) hex of an email linked to the QA account; turns on capability email-hash.
//                  Default: "emailHash" in testing/qa-local.json.
//   --build        the commit or tag staging runs, when you know it. Staging publishes none.
//   --offline      make no request (then pass --did with --handle).
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { CAPS, CHECK_COLUMNS, CURRENT, EVIDENCE_DIR, FINDING_COLUMNS, PLAN, QA, RESULTS_DIR, RESULT_COLUMNS, STAGING_HOSTS, TIERS, VALUE_COLUMNS, fail, flags, isStagingHost, loadRun, planRows, planSha, qaAccount, sha256, staleReason, stopReason } from "./lib-v4.mjs";
import { buildFingerprint, fetchOut } from "./fetch-v4.mjs";
import { newestResults } from "./store-v1.mjs";

/** The current run when it can still take results: same plan, not stopped, rows without a result. */
function openRun() {
    const run = loadRun();
    if (!run || staleReason(run) || stopReason(run)) return null;
    const done = newestResults(run.dir);
    return planRows().rows.some((r) => !done.has(r.id)) ? run : null;
}

export default async function main(argv, { fetchImpl = fetch, now = new Date() } = {}) {
    const f = flags(argv);
    const tier = f.get("tier") ?? "smoke";
    if (!TIERS.includes(tier)) fail(`--tier must be ${TIERS.join(", ")}`, 1);
    const open = openRun();
    if (open && !f.has("force")) fail(`A run is in progress: ${open.id}. Resume it (${QA} next) or pass --force to start a new one.`, 1);
    const web = (f.get("web") ?? "https://staging.blueyvatar.com").replace(/\/+$/, "");
    if (!isStagingHost(new URL(web).host)) fail(`${new URL(web).host} is not a staging host. Allowed: ${STAGING_HOSTS.join(", ")}`, 1);
    const img = "https://img-staging.blueyvatar.com";

    const caps = { ...CAPS };
    for (const c of f.all("cap")) {
        const [k, v] = String(c).split("=");
        if (!(k in caps) || !["present", "missing"].includes(v)) fail(`--cap needs name=present|missing with a name from: ${Object.keys(caps).join(", ")}`, 1);
        caps[k] = v;
    }
    // A write reaches a real atproto account, so writes run only against an account a person says is disposable.
    if (caps.writes === "present" && !f.has("disposable-account")) fail("--cap writes=present also needs --disposable-account: the write rows change the QA account, so use them only on an account made for testing.", 1);

    const known = qaAccount();
    const offline = f.has("offline");
    const handle = f.get("handle") ?? known.handle;
    if (!handle) fail(`The run needs the QA account's handle: rows read its public profile, and the signed-in rows check that the tab is that account. Pass --handle <handle>, or put {"handle": "..."} in testing/qa-local.json (gitignored).`, 1);
    let did = f.get("did") ?? (known.handle === handle ? known.did : undefined);
    if (!did) {
        if (offline) fail("--offline with a handle needs --did", 1);
        const r = await fetchOut(`${img}/profile/${handle}`, { timeout: 90, fetchImpl });
        did = r.fields.get("json did");
        if (!did) fail(`Could not read the DID of the QA handle from ${img}/profile/<handle> (status ${r.fields.get("status")}). Check the handle, or pass --did.`, 1);
    }
    const emailHash = f.get("email-hash") ?? known.emailHash;
    if (emailHash !== undefined) {
        if (!/^([0-9a-f]{32}|[0-9a-f]{64})$/.test(emailHash)) fail("--email-hash must be the lowercase hex SHA-256 (64 characters) or MD5 (32) of the email address", 1);
        caps["email-hash"] = "present";
    }

    const p = (n) => String(n).padStart(2, "0");
    const date = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
    const hhmm = `${p(now.getHours())}${p(now.getMinutes())}`;
    const id = `${date}-${hhmm}`;
    const dir = join(RESULTS_DIR, id);
    if (existsSync(dir)) fail(`${dir} exists. Wait a minute and run again.`, 1);
    const digits = `${date.replace(/-/g, "")}${hhmm}`;

    const kv = [
        ["run_id", id],
        ["{WEB}", web],
        ["{IMG}", img],
        ["{WEBFLY}", "https://blueyvatar-web-staging.fly.dev"],
        ["{DELIVERYFLY}", "https://blueyvatar-delivery-staging.fly.dev"],
        // The hash of an address nobody has, so the "unknown email" rows never touch a real account.
        ["{NOHASH}", sha256(`qa-nobody-${digits}@zzqa.example`)],
        ...(emailHash ? [["{EMAILHASH}", emailHash]] : []),
        ["<run timestamp>", `${date} ${hhmm}`],
        ["<digits>", digits],
        ["Run start time (ISO)", now.toISOString()],
        ["Tier run", tier],
        ["Plan file", basename(PLAN)],
        ["Plan sha256", planSha()],
        ["Staging build", f.get("build") ?? "Unknown (staging publishes no build id; pass --build when you know the commit)"],
        ["Staging build fingerprint", offline ? "Unknown (offline)" : await buildFingerprint(web, fetchImpl)],
        ["QA handle", handle],
        ["QA did", did.startsWith("did:") ? encodeURIComponent(did) : did],
        ...(caps.writes === "present" ? [["QA account disposable", "yes"]] : []),
        ...Object.entries(caps).map(([k, v]) => [`cap:${k}`, v]),
    ];
    mkdirSync(dir, { recursive: true });
    mkdirSync(join(EVIDENCE_DIR, id), { recursive: true });
    const t = now.toISOString();
    writeFileSync(join(dir, "run-values.tsv"), [VALUE_COLUMNS, ...kv.map(([k, v]) => [k, v, "new-run", t])].map((c) => c.join("\t")).join("\n") + "\n");
    writeFileSync(join(dir, "results.tsv"), RESULT_COLUMNS.join("\t") + "\n");
    writeFileSync(join(dir, "checks.tsv"), CHECK_COLUMNS.join("\t") + "\n");
    writeFileSync(join(dir, "findings.tsv"), FINDING_COLUMNS.join("\t") + "\n");
    writeFileSync(CURRENT, id + "\n");
    console.log(`created ${dir} (tier ${tier}, plan ${basename(PLAN)})`);
    if (!emailHash) console.log("NOTE: no email hash, so the linked-email avatar row will be recorded Not available (--email-hash).");
    console.log(`Next: ${QA} run-out   (signed-out rows, no browser)   and   ${QA} next   (signed-in rows)`);
    return 0;
}
