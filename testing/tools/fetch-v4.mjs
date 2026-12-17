// Signed-out HTTP check: fetches one staging URL with no cookies and returns the fields rows check.
// Refuses any host outside the staging allowlist, before and after redirects.
// Usage: pnpm -s qa fetch <url> [--follow] [--timeout <seconds>] [--line '<exact line>']
import { STAGING_HOSTS, isStagingHost, sha256 } from "./lib-v4.mjs";
import { LIST_SEP, shortPath } from "./judge-v1.mjs";

const HEADERS = ["cache-control", "x-robots-tag", "x-frame-options", "content-security-policy", "access-control-allow-origin"];
const JSON_KEYS = ["status", "error", "code", "signedIn", "handle", "did", "version", "type", "width", "height"];
const AGENT = { "user-agent": "blueyvatar-staging-qa" };

/** Pixel size of a PNG, GIF, JPEG or WebP as "WxH", or null. Read from the file header, so a wrong size is caught without decoding. */
export function imageSize(b) {
    if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return `${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`;
    if (b.length > 10 && b.toString("latin1", 0, 4) === "GIF8") return `${b.readUInt16LE(6)}x${b.readUInt16LE(8)}`;
    if (b.length > 30 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
        const kind = b.toString("latin1", 12, 16);
        if (kind === "VP8X") return `${1 + b.readUIntLE(24, 3)}x${1 + b.readUIntLE(27, 3)}`;
        if (kind === "VP8 ") return `${b.readUInt16LE(26) & 0x3fff}x${b.readUInt16LE(28) & 0x3fff}`;
        if (kind === "VP8L") return `${(b.readUInt32LE(21) & 0x3fff) + 1}x${((b.readUInt32LE(21) >>> 14) & 0x3fff) + 1}`;
    }
    if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
        // JPEG: walk the segments to the start-of-frame marker, which holds height then width.
        for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) {
            const marker = b[i + 1];
            if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return `${b.readUInt16BE(i + 7)}x${b.readUInt16BE(i + 5)}`;
        }
    }
    return null;
}

/**
 * Fetches a staging URL and returns `{ fields, refused, error }`. `fields` is a Map in print order. A field that
 * the response does not have is left out, so a check can test `is absent`. Lists are joined with " | ".
 */
export async function fetchOut(url, { follow = false, timeout, line, fetchImpl = fetch } = {}) {
    const fields = new Map();
    const set = (k, v) => v !== undefined && v !== null && v !== "" && fields.set(k, String(v));
    let current = new URL(url);
    const hops = [];
    let res;
    const t0 = performance.now();
    for (let i = 0; i < 6; i++) {
        if (!isStagingHost(current.host)) {
            set("REFUSED", `${current.host} is not a staging host (${STAGING_HOSTS.join(", ")})`);
            if (hops.length) set("redirect chain", hops.join(" -> "));
            return { fields, refused: true };
        }
        try {
            res = await fetchImpl(current, { redirect: "manual", signal: AbortSignal.timeout((timeout || 45) * 1000), headers: AGENT });
        } catch (e) {
            set("status", `ERROR ${e.name} after ${Math.round(performance.now() - t0)} ms`);
            return { fields, error: true };
        }
        const loc = res.headers.get("location");
        hops.push(`${res.status} ${shortPath(current.pathname)}`);
        if (!follow || res.status < 300 || res.status >= 400 || !loc) break;
        current = new URL(loc, current);
    }
    const type = res.headers.get("content-type") ?? "";
    const body = Buffer.from(await res.arrayBuffer());
    set("status", res.status);
    set("time ms", Math.round(performance.now() - t0));
    set("content-type", type);
    set("bytes", body.length);
    // Paths are shortened (judge-v1: shortPath), so a signed image path or a hash never reaches a reading or the evidence.
    if (res.headers.get("location")) set("location", (({ origin, pathname }) => origin + shortPath(pathname))(new URL(res.headers.get("location"), current)));
    set("final url", current.origin + shortPath(current.pathname));
    set("final host", current.host);
    set("final path", shortPath(current.pathname));
    set("redirect chain", hops.join(" -> "));
    for (const h of HEADERS) set(h, res.headers.get(h));
    const text = body.toString("utf8");
    if (type.includes("html")) {
        const strip = (s) => s.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ").trim();
        const all = (re) => [...text.matchAll(re)].map((m) => strip(m[1]));
        set("title", all(/<title[^>]*>([\s\S]*?)<\/title>/g)[0]);
        set("h1", all(/<h1[^>]*>([\s\S]*?)<\/h1>/g).join(LIST_SEP));
        set("h2", all(/<h2[^>]*>([\s\S]*?)<\/h2>/g).slice(0, 12).join(LIST_SEP));
        const canonical = text.match(/<link[^>]+rel="canonical"[^>]+href="([^"]+)"/)?.[1];
        set("canonical", canonical);
        if (canonical && URL.canParse(canonical)) set("canonical host", new URL(canonical).host);
        set("robots meta", text.match(/<meta[^>]+name="robots"[^>]+content="([^"]+)"/)?.[1]);
    } else if (type.includes("json")) {
        try {
            const j = JSON.parse(text);
            set("json keys", Array.isArray(j) ? `array of ${j.length}` : Object.keys(j).join(LIST_SEP));
            if (j && typeof j === "object" && !Array.isArray(j)) for (const k of JSON_KEYS) if (k in j) set(`json ${k}`, typeof j[k] === "string" ? j[k] : JSON.stringify(j[k]));
        } catch {
            set("json", "does not parse");
        }
    } else if (type.startsWith("image/") && !type.includes("svg")) {
        set("image size", imageSize(body));
    } else if (type.startsWith("text/")) {
        set("first lines", text.split("\n").slice(0, 8).join(" / ").slice(0, 600));
    }
    if (type.includes("xml")) {
        set("body start", text.replace(/\s+/g, " ").trim().slice(0, 60));
        if (!type.includes("svg")) {
            const locs = [...text.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
            set("loc count", locs.length);
            set("loc hosts", [...new Set(locs.map((l) => new URL(l).host))].join(LIST_SEP));
        }
    }
    if (line !== undefined) set(`lines exactly "${line}"`, text.split(/\r?\n/).filter((l) => l.trim() === line).length);
    return { fields };
}

/**
 * A fingerprint of the build staging serves: a hash of the script and style file names on the home page, which
 * change with every build. Staging publishes no build id or commit, so this is the only way a run can tell that
 * staging was redeployed. Returns "Unknown (...)" when it cannot be read.
 */
export async function buildFingerprint(web, fetchImpl = fetch) {
    if (!isStagingHost(new URL(web).host)) return "Unknown (not a staging host)";
    try {
        const res = await fetchImpl(new URL("/", web), { redirect: "manual", signal: AbortSignal.timeout(90_000), headers: AGENT });
        const names = [...new Set([...(await res.text()).matchAll(/\/_next\/static\/[^"'\\ )]+/g)].map((m) => m[0]))].sort();
        return names.length ? sha256(names.join("\n")).slice(0, 12) : "Unknown (the home page names no build files)";
    } catch {
        return "Unknown (the home page did not answer)";
    }
}

export default async function main(argv) {
    const li = argv.indexOf("--line");
    const ti = argv.indexOf("--timeout");
    const url = argv.find((a, i) => !a.startsWith("--") && (li < 0 || i !== li + 1) && (ti < 0 || i !== ti + 1));
    if (!url) {
        console.error("usage: pnpm -s qa fetch <url> [--follow] [--timeout <seconds>] [--line '<exact line>']");
        return 2;
    }
    const r = await fetchOut(url, { follow: argv.includes("--follow"), timeout: ti >= 0 ? Number(argv[ti + 1]) : undefined, line: li >= 0 ? argv[li + 1] : undefined });
    for (const [k, v] of r.fields) console.log(`${k}: ${v}`);
    return r.refused ? 3 : r.error ? 1 : 0;
}
