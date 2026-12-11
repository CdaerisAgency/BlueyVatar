# Wallet addresses: privacy rules and ownership verification (v1)

Checked: December 4, 2026, against `origin/main` at `d3470d4`. Issue #287 (part of #242). Docs only: nothing here changes code.

## Decisions needed (summary)

| # | Decision | Suggested default |
| --- | --- | --- |
| W1 | Is self-declared plus "not verified" enough for launch? | Yes. Verification is not a launch blocker. |
| W2 | Default visibility | Keep hidden by default. Fix the wording so people know a hidden wallet is still readable in their repository. |
| W3 | Can a wallet ever show a verified badge? | Yes, later, through a signed message only. |
| W4 | Chains in scope, and order | Phase 1: EVM accounts (EIP-191 / EIP-4361) and Solana. Phase 2: Bitcoin (BIP-322). Everything else stays self-declared. |
| W5 | Where the proof lives | Option B: a `com.blueyvatar.claim` plus a service `com.blueyvatar.attestation`, the same as verified accounts. No lexicon change. Message and signature kept in our database only. |
| W6 | Smart-contract wallets (ERC-1271) | Out of scope for phase 1. |
| W7 | Re-verification | No periodic re-check. The badge shows the date it was signed. It goes away when the claim or the address changes, the wallet is hidden or removed, or the owner asks. |
| W8 | Badge only for shown wallets? | Yes. Verify only a wallet whose Show box is on. |
| W9 | Per-chain address validation | Yes, for the chains in W4, on save. Other chain names keep the generic rules. |
| W10 | `payments.links` (payment URLs) | Defer to its own issue. |
| W11 | Paid plans get anything extra? | No (consistent with #262). |
| W12 | Is a wallet address personal data? | Treat it as personal data. Have counsel confirm. Deletion covers the claim rows, attestations, and stored signatures. |
| W13 | Purge window after hiding | No new purge job. Our surfaces update within about 5 to 10 minutes; say so on the privacy page. |
| W14 | Change the published API enum `verified: [false]` | Yes, widen to boolean when phase 1 ships, and note it in the changelog as a contract change. |
| W15 | Legal review | Counsel confirms the non-custodial position and the personal-data reading before phase 1. Sanctions screening out of scope for now. |

Details for each follow.

## 1. The question

Wallets shipped in #260 as self-declared, hidden by default, and labeled "not verified" everywhere. The owner asked for a documented decision on (a) privacy rules and (b) whether and how a person can prove they control an address so it can show a verified badge.

## 2. Current state in the code

| What | Where (on `origin/main`) |
| --- | --- |
| Lexicon: `wallets` array, max 10, described as "Self-declared wallet addresses. Never verified." | `lexicons/com/blueyvatar/profile.json:24` |
| Lexicon: `#wallet` object: `chain` (free text, 32 graphemes), `address` (128 graphemes), `label`, `visible` (default false) | `lexicons/com/blueyvatar/profile.json:72-81` |
| Section switch: `wallets` is one of the six `hiddenSections` values | `lexicons/com/blueyvatar/profile.json:25`, `packages/core/src/profile-sections.ts:10` |
| Validation: generic only (length, no whitespace or control characters). No checksum or format per chain | `packages/core/src/profile-extras.ts:10`, `:95-109` |
| `ProfileWallet.verified` is "Always false" | `packages/core/src/profile-extras.ts:33` |
| Only wallets with `visible: true` reach the profile JSON | `packages/core/src/profile-extras.ts:111-121`, `apps/delivery/src/routes/profile.ts:126` |
| Profile JSON response cache: `private, max-age=300` | `apps/delivery/src/routes/profile.ts:102` |
| OpenAPI: `verified: { type: 'boolean', enum: [false] }` | `apps/delivery/src/openapi.ts:353` |
| OpenAPI route text: "Exports list only wallets the owner chose to show, marked not verified." | `apps/delivery/src/openapi.ts:88` |
| JSON export sets `verified: false` | `packages/core/src/profile-export.ts:145` |
| Markdown export: heading "Wallets (not verified)" and "(not verified)" per line | `packages/core/src/profile-export.ts:279-283` |
| vCard export: `X-BLUEYVATAR-WALLET;...;X-VERIFIED=false` | `packages/core/src/profile-export.ts:390-394` |
| XML export: `verified="false"` | `packages/core/src/profile-export.ts:463-464` |
| Profile page heading "Wallets (not verified)" | `apps/web/app/p/[handle]/page.tsx:132-134` |
| Profile card never shows wallets | `apps/web/lib/profile-card.ts:114` |
| Form help: "Each one stays hidden unless you check Show on my public profile." | `apps/web/app/account/profile/ProfileForm.tsx:174` |
| Account export intro copy | `apps/web/lib/copy/account.ts:34` |
| Spec: wallets show only when chosen, marked not verified | `docs/spec/blueyvatar-product-spec-v16.md:341` |

Related machinery that a wallet proof could reuse:

- Claims and attestations: `lexicons/com/blueyvatar/claim.json` (`platform` with open `knownValues`, `uri` with `format: uri`), `lexicons/com/blueyvatar/attestation.json` (`method` is a free string, max 64). Tables `claims` and `attestations` in `db/migrations/0001_init.sql:49-69`, `claim_uri` in `0004_verification.sql`, re-check columns in `0011_reverify.sql`.
- Attestations are written to the service repo and removed when superseded or when the claim is deleted: `apps/web/lib/verification-service.ts:19-47`.
- Account deletion removes attestation records from the service repo: `apps/web/lib/account-data.ts:126-150`.
- The re-verification job re-runs the verifier for attested claims older than 30 days and revokes after three failures: spec section 8 (`docs/spec/blueyvatar-product-spec-v16.md:346`), `apps/indexer/src/reverify.ts:62`.
- Claim cap: 20 per account (`packages/core/src/verification/claims.ts:10`), enforced in `apps/web/app/account/claims/actions.ts:35`.

### Privacy gap found while checking

The form says a wallet "stays hidden unless you check Show". That is true for BlueyVatar surfaces only. The wallet sits in the `com.blueyvatar.profile` record in the person's atproto repository, and repository contents are public ([atproto repository spec](https://atproto.com/specs/repository)). The lexicon already says this for contact details (`profile.json:27`) and the privacy page says it for contact details (`apps/web/app/privacy/page.tsx:23`), but neither says it for wallets. This should be fixed regardless of the verification decision (W2).

## 3. Background (external sources)

**Signing standards.**

- EVM: [EIP-191](https://eips.ethereum.org/EIPS/eip-191) defines the `0x19` prefix for signed data. Version `0x45` (`personal_sign`) signs a human-readable message. [EIP-4361 Sign-In with Ethereum](https://eips.ethereum.org/EIPS/eip-4361) defines a message format on top of EIP-191 with `domain`, `address`, `uri`, `version`, `chain-id`, `nonce`, `issued-at`, and optional `expiration-time` and `resources`. The spec says wallets must prevent phishing by checking the request origin against the message's `scheme` and `domain`. Addresses use the [EIP-55](https://eips.ethereum.org/EIPS/eip-55) mixed-case checksum.
- Smart-contract wallets cannot produce an ECDSA signature from the address. [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271) lets a verifier call `isValidSignature` on the contract, and [ERC-6492](https://eips.ethereum.org/EIPS/eip-6492) covers contracts not yet deployed. Both need an RPC call to a chain node at verify time.
- Solana: wallets sign arbitrary bytes with the account's ed25519 key through the Wallet Standard `signMessage` feature ([Wallet Standard](https://github.com/wallet-standard/wallet-standard)). Phantom's [Sign In With Solana](https://github.com/phantom/sign-in-with-solana) is modeled on EIP-4361 (domain, address, nonce, issued-at, and others) and uses the Wallet Standard `signIn` feature, with server-side checking through `@solana/wallet-standard-util`. A Solana address is the base58 encoding of the 32-byte public key, so a signature checks offline.
- Bitcoin: [BIP-322](https://github.com/bitcoin/bips/blob/master/bip-0322.mediawiki) defines generic signed messages for every address type, including SegWit and Taproot. The older [BIP-137](https://github.com/bitcoin/bips/blob/master/bip-0137.mediawiki) format covers legacy and some SegWit addresses only. BIP-322's header lists its status as Complete. Its legacy format covers P2PKH only. I found no published matrix of which wallets can produce BIP-322 signatures, so wallet coverage is **Unknown**. Address formats: Base58Check, [BIP-173](https://github.com/bitcoin/bips/blob/master/bip-0173.mediawiki) bech32 and [BIP-350](https://github.com/bitcoin/bips/blob/master/bip-0350.mediawiki) bech32m.
- Chain-agnostic identifiers: [CAIP-10](https://github.com/ChainAgnostic/CAIPs/blob/main/CAIPs/caip-10.md) writes an account as a CAIP-2 chain id, a colon, and the address (examples in the spec: `eip155:1:0xab16...`, `bip122:000000000019d6689c085ae165831e93:128Lkh...`). The Solana mainnet form is `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:<address>` ([Solana CAIP-10 profile](https://namespaces.chainagnostic.org/solana/caip10)). CAIP-10 addresses are at most 128 characters and are case-sensitive. [CAIP-122](https://github.com/ChainAgnostic/CAIPs/blob/main/CAIPs/caip-122.md) generalizes Sign-In with Ethereum to other chains.

**atproto lexicon limits.** Once published, a lexicon can only add optional fields. It cannot remove required fields, rename fields, change types, or change length limits. `knownValues` is an open set ([atproto lexicon spec, Lexicon Evolution](https://atproto.com/specs/lexicon)). So any field added to `#wallet` is permanent, and the 128-grapheme address limit cannot change.

**Gravatar.** Gravatar publishes `payments.crypto_wallets` (label, address) and `payments.links`, and has a `section_visibility.hidden_wallet` flag ([Gravatar OpenAPI](https://api.gravatar.com/v3/openapi)). Whether Gravatar verifies wallet ownership: no published answer found.

**Scams and phishing.**

- Address poisoning: attackers send dust from look-alike addresses so a victim copies the wrong one from history. A USENIX Security 2025 study counted 270 million attempts on Ethereum and BNB Smart Chain over two years, with at least $83.8M lost ([Tsuchiya et al., Blockchain Address Poisoning](https://www.usenix.org/conference/usenixsecurity25/presentation/tsuchiya)). A public profile that lists an address gives poisoners a target and a label. A "verified" badge does not stop a visitor from copying a look-alike address from elsewhere.
- Signature phishing: drainer kits ask users to sign typed-data token approvals or raw hashes, which can move funds. A plain-text `personal_sign` message cannot move funds by itself. Any flow we build must ask only for a plain-text message, never `eth_sign`, typed data (EIP-712), or a transaction.
- Impersonation: anyone can paste a famous person's address and collect "tips". This is the main reason for a verified badge, and the main reason the "not verified" label must stay prominent until then.
- Exposure: a public address reveals the full on-chain balance and transaction history of that address, which can make a person a target. This supports hidden by default.

**Legal and regulatory.** This is not legal advice and should be reviewed by counsel.

- Custody: BlueyVatar would only display an address and check a signature. It would never hold keys or move funds. FinCEN guidance FIN-2019-G001 ([page](https://www.fincen.gov/resources/statutes-regulations/guidance/application-fincens-regulations-certain-business-models), [PDF](https://www.fincen.gov/sites/default/files/2019-05/FinCEN%20Guidance%20CVC%20FINAL%20508.pdf)) discusses unhosted wallets. Law-firm summaries say it treats non-custodial wallet software as outside money transmission (for example [Debevoise](https://www.debevoise.com/insights/publications/2019/05/applying-the-bank-secrecy-act-framework) and [O'Melveny](https://www.omm.com/resources/alerts-and-publications/alerts/fincen-speaks-crypto-new-guidance/)). I did not confirm the exact wording or section number against the primary text.
- Financial advice: the product must not suggest that a verified address is safe to pay, or rate or recommend anything. Badge copy should say only "signed by the owner of this address on DATE".
- Personal data: the EDPB adopted Guidelines 02/2025 on processing personal data through blockchain technologies (v2, July 2026) ([consultation page](https://www.edpb.europa.eu/our-work-tools/documents/public-consultations/2025/guidelines-022025-processing-personal-data_en), [v2 PDF](https://www.edpb.europa.eu/system/files/2026-07/edpb_guidelines_202502_blockchain_v2_en.pdf)). I could not extract the PDF text, so what it says about addresses specifically is **Unknown** here. An address tied to a named profile identifies a person, so treating it as personal data is the safe reading.
- Sanctions: OFAC lists some digital currency addresses on the SDN list ([OFAC FAQ topic](https://ofac.treasury.gov/faqs/topic/1626)). Whether displaying a listed address on a profile creates any obligation: no published answer found. Screening is out of scope for this decision. Raise it with counsel if wallets become popular.

## 4. Options

### Option A: Stay self-declared (status quo, plus fixes)

Keep wallets self-declared and labeled "not verified". Fix the hidden-wallet wording and add per-chain format checks.

- Privacy: unchanged. Hidden wallets are still readable in the repository.
- Abuse: impersonation stays possible. The label is the only defense.
- Cost: none.
- Effort: small (copy, validator, tests).
- Reversibility: full. No lexicon or schema change.

### Option B: Claim plus attestation, proof kept server side (recommended for phase 1)

The person picks a shown wallet and clicks "Verify". The web app builds a plain-text message (EIP-4361 for EVM, the SIWS equivalent for Solana) that names the BlueyVatar domain, the person's DID, the address, a random nonce, and an issue time, with a 10-minute expiry. The wallet signs it in the browser. The server checks the signature offline, then:

1. writes a `com.blueyvatar.claim` in the person's repo with `platform` set to a new open value (for example `wallet`) and `uri` set to the CAIP-10 form (`eip155:1:0xAb...`, `solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp:...`, `bip122:000000000019d6689c085ae165831e93:...`);
2. writes a `com.blueyvatar.attestation` to the service repo with `method` set to `eip4361`, `siws`, or `bip322`;
3. stores the exact message, signature, and nonce in a new server table, keyed to the claim, for audit and disputes.

The wallet row shows "verified" when a current attestation exists for a claim whose CAIP-10 address matches the row's normalized address.

- Lexicon: no change. `platform` `knownValues` is open and `method` is free text. A CAIP-10 string has a scheme followed by a colon, which fits the generic URI syntax. Confirm with the `@atproto/lexicon` validator before shipping, because I did not run it.
- Privacy: the claim is public in the repo, which is the point of a badge. It links the DID to the address permanently in anyone's copy of the repo or firehose, so verification must only be offered for wallets already shown (W8), and the button needs a clear warning. The signature stays private.
- Abuse: stops impersonation for EOA addresses. Does not stop address poisoning by third parties.
- Cost: no RPC for EOAs and Solana (offline checks). New dependencies for signature checks (for example `viem` or `@noble/curves`). Choosing them is an implementation decision.
- Effort: medium. Browser wallet connection (injected EVM provider, Wallet Standard for Solana), one server route, one migration, export and page changes, re-check exclusion (see section 5).
- Side effects to handle: the indexer stores claims with any `platform` (`apps/indexer/src/pg-writes.ts:57-66`), and `verifiedAccounts` has no platform filter (`apps/delivery/src/pg-store.ts:135-152`). Without changes, a wallet claim would appear in the profile JSON `verifiedAccounts` list, use one of the Free plan's 4 slots in that list, appear as a vCard `SOCIALPROFILE` line, and count toward the 20-claim cap. Implementation must filter wallet claims out of those paths (or decide to keep some, such as the cap). Search is unaffected, because it only builds queries for the platforms in `PLATFORMS`. This filtering is the main extra cost of B over D.
- Reversibility: high. Deleting the claim and attestation removes the badge. Nothing permanent is added to a lexicon.

### Option C: Proof embedded in the profile record

Add optional fields to `#wallet`, such as `proof: { method, message, signature }`, so anyone can check the proof without trusting BlueyVatar.

- Privacy: worst. The signed message and signature become public and permanent in repo history.
- Abuse: same as B, but BlueyVatar still has to verify before showing a badge, because the record is user-written.
- Cost: same as B.
- Effort: medium, plus a lexicon change.
- Reversibility: low. Added lexicon fields are permanent ([Lexicon Evolution](https://atproto.com/specs/lexicon)). Lengths for `signature` and `message` must be chosen once and cannot change later.

### Option D: Server database only

Keep the proof and the verified flag in a private table, with no atproto record.

- Privacy: best. Nothing new in any repo. Hidden wallets could be verified without exposing anything.
- Abuse: same as B for our surfaces. Other atproto apps cannot see the badge.
- Cost: same as B.
- Effort: slightly less than B (no record writes).
- Reversibility: full.
- Trade-off: departs from the claim and attestation pattern the rest of the product uses (spec section 8), so the badge is not portable.

## 5. Re-verification and revocation

The verified-accounts job re-fetches outside state every 30 days and revokes after three failures (spec section 8). A signature is a point-in-time proof: there is nothing to re-fetch, and loss of a key is not observable. Two consequences:

- The re-check job should skip wallet claims explicitly. Today an unknown method returns a transient result (`apps/indexer/src/reverify-wiring.ts:56`), and transient results never count toward revocation (`apps/indexer/src/reverify.ts:98`), so a wallet claim would not be revoked. It would be picked up and logged as inconclusive on every pass, forever. Implementation should exclude wallet methods in the due query and add a test.
- Options for freshness:
  1. **No expiry, show the date (suggested).** "Signed by the owner of this address on 2026-12-04." Revoke when the claim or address changes, the wallet is hidden or removed from the profile, or the owner revokes it.
  2. **Expire after N months** (for example 12) and ask the owner to sign again. More honest about stale keys, adds friction and an email.
  3. **On-chain re-check for ERC-1271 wallets only.** Needed only if W6 brings smart-contract wallets into scope, because their owners can change. Needs an RPC provider (cost and a new secret).

Hiding the wallet, or turning off the `wallets` section, should remove the badge from every surface immediately (it already removes the wallet itself). Whether it also deletes the claim and attestation is part of W7. The suggested default deletes them when the wallet is removed or its address changes, and keeps them while the wallet is only hidden, so showing it again does not need a new signature.

## 6. Display and export rules (if verification ships)

- Badge text: "Signed by the owner" plus the date, with a link to a short explainer. Never "safe", "trusted", or similar.
- Unverified wallets keep "(not verified)" in every place listed in section 2.
- `verified` becomes `true` only from an attestation, in the JSON, Markdown, vCard (`X-VERIFIED=true`), and XML exports, and on the profile page. Add `verifiedAt` as an optional field in JSON and XML.
- OpenAPI: `enum: [false]` at `apps/delivery/src/openapi.ts:353` becomes a plain boolean. Clients generated from the old schema may reject `true`, so this is a contract change for the changelog and the API docs (W14).
- The lexicon description "Never verified." at `profile.json:24` can be reworded, since descriptions are not constraints. Wording is a decision for the implementation PR.
- Exports follow the profile JSON, so they need no separate rule.

## 7. Recommendation

1. **Now (Option A fixes):** keep hidden by default. Fix the form, privacy page, and lexicon description so they say a hidden wallet is still in the person's repository. Add per-chain format checks for Ethereum and EVM chains (EIP-55 when mixed case), Solana (base58, 32 bytes), and Bitcoin (Base58Check, bech32, bech32m). Unknown chain names keep the generic rules.
2. **Phase 1 (Option B):** signed-message verification for EVM EOAs (EIP-4361) and Solana, only for shown wallets, recorded as claim plus attestation, with the message and signature in our database. No periodic re-check. Exclude wallet claims from the re-check job.
3. **Phase 2:** Bitcoin through BIP-322 once wallet support is checked. ERC-1271 only if there is demand, with an RPC provider decision.
4. **Do not** use Option C: it adds permanent lexicon fields and publishes signatures for little gain over B.

## 8. Decisions for the owner

1. **W1 Launch without verification?** Default: yes.
2. **W2 Default visibility.** Default: hidden, plus the wording fix about repository readability.
3. **W3 Allow a verified badge at all?** Default: yes, signed message only.
4. **W4 Chains and order.** Default: EVM and Solana in phase 1, Bitcoin BIP-322 in phase 2, all others self-declared.
5. **W5 Proof storage.** Default: Option B (claim and attestation, signature in our database). Alternative if repo exposure is unacceptable: Option D.
6. **W6 Smart-contract wallets.** Default: out of scope for phase 1.
7. **W7 Re-verification and revocation.** Default: no expiry, show the signing date. Revoke on address change, removal, or owner request. Keep the proof while the wallet is only hidden.
8. **W8 Verify only shown wallets.** Default: yes.
9. **W9 Per-chain format validation.** Default: yes, for the W4 chains, on save. Existing rows that fail are kept and flagged in the form, never dropped silently.
10. **W10 `payments.links`.** Default: separate issue, not part of #287.
11. **W11 Paid-plan extras.** Default: none.
12. **W12 Personal data and deletion.** Default: treat as personal data. Account deletion removes wallet claim rows, attestations (already handled for claims in `account-data.ts`), and the new signature table. Counsel to confirm.
13. **W13 Cache purge window.** Default: no purge job. The profile JSON is sent with `private, max-age=300` (`profile.ts:102`) and the profile page re-fetches it at most every 300 seconds (`apps/web/app/p/[handle]/page.tsx:25`). Delivery reads the profile record from the home server on each request (`apps/delivery/src/resolver.ts:115-125`, no positive cache). So a hidden wallet leaves our surfaces within about 5 to 10 minutes. Cloudflare caching of these routes: not checked, so **Unknown**. Copies others already downloaded cannot be recalled, which the privacy page already says for contact details.
14. **W14 API contract change.** Default: widen `verified` to boolean when phase 1 ships, with a changelog note.
15. **W15 Legal review.** Default: ask counsel to confirm the non-custodial position and the personal-data reading before phase 1 ships. Sanctions screening stays out of scope until counsel says otherwise.
