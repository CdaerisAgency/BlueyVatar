// What the QA tools may write or print. Every file the tools write (except run-values.tsv, which holds the run's
// own keys) and everything they print goes through `sanitize`, so a new field cannot leak by being forgotten.
// `findLeaks` is the check: the tests, `summary`, `pnpm -s qa scan` and CI use it.
//
// Removed: queries and fragments; every path segment that looks like an identifier or a token (a DID, a content
// id, an email hash, an image signature, a build chunk name); the three segments of a signed image path
// (/img/<did>/<cid>/<sig>/<file>); and DIDs, content ids and SHA-256 hashes anywhere in the text.

/**
 * One path, with identifier and token segments replaced by "…". Self-contained (no outer references), because the
 * browser page script runs this same function. A segment is kept when it is lowercase words joined by `-` or `.`
 * (`gravatar-alternative`, `security.txt`, a handle), or when it is short: under 16 characters, or under 24 without
 * a digit. An image signature is 22 characters and can be all letters, so /img paths are cut by shape, not length.
 */
export function redactPath(path) {
    const parts = String(path).split("/");
    const img = parts.indexOf("img");
    if (img > 0 && parts.length - img >= 5) for (let i = img + 1; i < parts.length - 1; i++) parts[i] = "…";
    const slug = /^[a-z]+(?:[-.][a-z]+)*$/;
    return parts.map((s) => (s !== "…" && !slug.test(s) && (s.length >= 24 || (s.length >= 16 && /\d/.test(s))) ? "…" : s)).join("/");
}

const DID = /did(?::|%3A)(plc|web)(?::|%3A)[A-Za-z0-9._%-]+/gi;
const CID = /\bbaf[a-z2-7]{20,}/g;
const HASH = /\b[0-9a-f]{64}\b/g;
// A query or fragment after a path, up to a space, quote, backslash or separator. Punctuation that ends it
// ("...?v=1: net::ERR") is given back, because it belongs to the text around the URL. A backslash ends it so that a URL
// inside an escaped JSON string ("docs":"https://x/errors#not_found\"}) keeps its `\"` and the file stays valid JSON.
const QUERY = /(\/[^\s"'<>?#\\]*)[?#][^\s"'<>;|,)\\]*?(?=[:.]?(?:[\s"'<>;|,)\\]|$))/g;
const PATH = /(?:\/[^/\s"'<>?#;|,()\\]+)+\/?/g;

/** A text as the tools may write or print it. */
export function sanitize(text) {
    return String(text)
        .replace(QUERY, "$1")
        .replace(PATH, (p) => redactPath(p))
        .replace(DID, (_, method) => `did:${method}:…`)
        .replace(CID, "…")
        .replace(HASH, "…");
}

const LEAKS = [
    ["signed image path", /\/img\/(?!…\/…\/…\/)[^/\s"']+\/[^/\s"']+\/[^/\s"']+\/[^/\s"']+\.(?:png|jpe?g|webp)/],
    ["DID", /did(?::|%3A)(?:plc|web)(?::|%3A)(?!…)[A-Za-z0-9._%-]{4,}/i],
    ["content id", /\bbaf[a-z2-7]{20,}/],
    ["SHA-256 hash", /\b[0-9a-f]{64}\b/],
];

/** Names of the kinds of leak in a text: an empty list means it is clean. */
export const findLeaks = (text) => LEAKS.filter(([, re]) => re.test(text)).map(([name]) => name);
