import assert from "node:assert/strict";
import { test } from "node:test";
import { findLeaks, redactPath, sanitize } from "../redact-v1.mjs";
import { CID, DID, ENC_DID, HASH, SIGS } from "./fixtures.mjs";

test("a signed image path keeps only the file name, whatever the signature looks like", () => {
    for (const sig of SIGS) {
        assert.equal(redactPath(`/img/${ENC_DID}/${CID}/${sig}/96.png`), "/img/…/…/…/96.png");
        assert.equal(sanitize(`GET https://img-staging.blueyvatar.com/img/${ENC_DID}/${CID}/${sig}/512.webp?v=1: net::ERR_BLOCKED_BY_ORB`), "GET https://img-staging.blueyvatar.com/img/…/…/…/512.webp: net::ERR_BLOCKED_BY_ORB");
        assert.equal(sanitize(`slowest: 956 ms img-staging.blueyvatar.com/img/${ENC_DID}/${CID}/${sig}/512.webp (load 1)`), "slowest: 956 ms img-staging.blueyvatar.com/img/…/…/…/512.webp (load 1)");
        assert.equal(sanitize(`302 /u/${ENC_DID} -> 502 /img/${ENC_DID}/${CID}/${sig}/96.png`), "302 /u/… -> 502 /img/…/…/…/96.png");
    }
});

test("page names, handles and short paths stay readable", () => {
    for (const p of ["/account/settings/danger", "/gravatar-alternative", "/migrate-from-gravatar", "/docs/profile-card-embed", "/.well-known/security.txt", "/p/someone.bsky.social/card", "/default/identicon/80.png", "/login"]) assert.equal(redactPath(p), p);
    assert.equal(redactPath(`/avatar/${HASH}`), "/avatar/…");
    assert.equal(redactPath("/_next/static/chunks/1eqw19qq5avn8.js"), "/_next/static/chunks/…");
    assert.equal(sanitize("redirect chain: 307 /account -> 200 /login; h1: Sign in"), "redirect chain: 307 /account -> 200 /login; h1: Sign in");
    assert.equal(sanitize("content-type starts image/ (read text/html; charset=UTF-8)"), "content-type starts image/ (read text/html; charset=UTF-8)");
});

test("identifiers outside paths are cut too", () => {
    assert.equal(sanitize(`json did = ${DID} (read ${DID})`), "json did = did:plc:… (read did:plc:…)");
    assert.equal(sanitize(`did = ${ENC_DID}`), "did = did:plc:…");
    assert.equal(sanitize(`cid ${CID} hash ${HASH}`), "cid … hash …");
});

test("a URL inside an escaped JSON string loses its query and fragment, and the JSON stays valid", () => {
    // The delivery API's error body, as fetch-v4 records it ("json error" holds the error object as a JSON string) and saveEvidence then writes it.
    for (const docs of ["https://blueyvatar.com/docs/errors#not_found", `https://blueyvatar.com/docs/errors?sig=${SIGS[0]}`]) {
        const raw = JSON.stringify({ "json error": JSON.stringify({ code: "not_found", message: "No avatar for this identity", docs }) }, null, 2);
        const inner = JSON.parse(JSON.parse(sanitize(raw))["json error"]);
        assert.equal(inner.docs, "https://blueyvatar.com/docs/errors");
        assert.equal(inner.code, "not_found");
    }
});

test("findLeaks names each kind, and finds none in sanitized text", () => {
    const raw = `/img/${ENC_DID}/${CID}/${SIGS[0]}/96.png ${DID} ${HASH}`;
    assert.deepEqual(findLeaks(raw), ["signed image path", "DID", "content id", "SHA-256 hash"]);
    assert.deepEqual(findLeaks(sanitize(raw)), []);
    assert.deepEqual(findLeaks("/img/…/…/…/96.png did:plc:… /default/identicon/80.png"), []);
});
