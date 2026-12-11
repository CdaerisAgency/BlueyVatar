# Avatar server discovery with DNS SRV records (v1)

Reference setup for issue #295, phase 1. It covers the client-side helper `@blueyvatar/avatar/srv` and what a domain owner publishes in DNS. The hosted BlueyVatar service does not read these records yet (phase 2, see [the design memo](research/dns-delegation-v2.md)). Only code that calls the helper follows them.

The record names, priority and weight rules, one-day cache, and sanitizing rules follow the [Libravatar API](https://wiki.libravatar.org/api/). The SRV format and weighted selection follow [RFC 2782](https://www.rfc-editor.org/rfc/rfc2782).

## For a domain owner

1. Run a server that answers `GET /avatar/{sha256}` for the addresses in your domain. [Self-hosting guide](self-hosting-v2.md) covers running BlueyVatar delivery. The hash is the SHA-256 of the trimmed, lowercased email address.
2. Publish an SRV record for HTTPS:

   ```
   _avatars-sec._tcp.example.com. 3600 IN SRV 10 10 443 avatars.example.com.
   ```

   The fields are priority, weight, port, and target host. Add `_avatars._tcp.example.com.` the same way if you also serve plain HTTP.
3. Give the target host an `A` or `AAAA` record. RFC 2782 says the target must have address records and must not be a CNAME.

Rules the helper applies:

| Rule | Detail |
| --- | --- |
| Name order | `_avatars-sec._tcp` first (HTTPS), then `_avatars._tcp` (HTTP). Pass `allowInsecure: false` to skip the HTTP name. |
| Priority | Only the set with the lowest priority number is used. If none of its targets pass the checks below, the helper falls back. It does not move to the next set. |
| Weight | Within that set, selection is weighted at random as RFC 2782 describes. Weight 0 entries are chosen only rarely when other entries have weight. |
| Port | 1 to 65535. A port that is the scheme default (443 or 80) is left out of the URL. |
| Cache | A found SRV set is kept for at least one day, even if you configure less. No record is kept for one hour, a resolver failure for five minutes. These shorter periods are the memo's proposal. |
| Fallback | No record, an unusable record, a DNS error, or a timeout (2 seconds per query by default) returns `https://img.blueyvatar.com`. |
| Target host | Lower-cased, one trailing dot removed. Must be a plain host name with at least two labels. IP addresses, `.`, and the reserved endings `.local`, `.onion`, `.arpa`, `.localhost`, `.internal`, `.invalid`, `.test`, `.example`, `.home`, `.lan`, and `.corp` are rejected. |
| Addresses | Every `A` and `AAAA` answer for the target must be a public unicast address. Loopback, private (RFC 1918 and unique local), link-local (including `169.254.169.254`), carrier-grade NAT, documentation, multicast, reserved, and IPv6 forms that embed a non-public IPv4 address are rejected. A single bad address rejects the host. |

Privacy: a client that follows your record sends the image request, including the hash and size, to your server, so you see the requester's IP address.

## For a developer

Node 18 or newer. The helper uses `node:dns/promises`, so it does not run in a browser. The package root stays browser-safe because the helper lives in its own subpath.

```js
import { avatarUrl, emailHash } from '@blueyvatar/avatar'
import { discoverAvatarServer, emailDomain } from '@blueyvatar/avatar/srv'

const email = 'ada@example.com'
const { baseUrl, source, server } = await discoverAvatarServer(emailDomain(email))
const url = avatarUrl({ hash: await emailHash(email), size: 128, baseUrl })
```

`source` is `srv` when a record was followed and `fallback` otherwise. `discoverAvatarServer` shares one cache for the process. For your own cache, resolver, clock, or random source, use `createSrvDiscovery(options)`, which returns `{ discover(domain), clear() }`. Options: `resolver`, `random`, `now`, `fallbackBaseUrl`, `allowInsecure`, `timeoutMs`, `cacheTtlMs`, `negativeTtlMs`, `errorTtlMs`.

### Connecting safely

Validation happens when the SRV set is loaded. The result lists the addresses that passed (`server.addresses`). A fetch made later by host name does a new DNS lookup, so a hostile zone could answer differently the second time (DNS rebinding). If your code fetches the image itself on a server, connect to one of `server.addresses` with the host name as the TLS server name, disable redirects, and cap the response size and time. See the [OWASP SSRF cheat sheet](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html). Returning only the URL to a browser is the Libravatar model and needs none of this, but the browser then does its own lookup.

## Not covered

- DNSSEC validation. The helper trusts the configured resolver.
- Whether a delegated server's "not found" should fall through to the central service. Libravatar does not say, and the helper leaves the fetch to the caller.
- Hosted-side delegation for Enterprise domains (phase 2).
