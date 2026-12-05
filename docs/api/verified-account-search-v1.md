# Verified account search and services (v1)

Part of issue #292. Both routes are marked experimental, like the Gravatar routes they follow, so the response shape can still change.

## List the services

`GET /verified-accounts/services` lists the services a verified account can be on. The `id` is the value of `platform` in the `verifiedAccounts` of the profile JSON, and it is the value `service` takes on the search route.

```json
{ "services": [ { "id": "github", "label": "GitHub" }, { "id": "mastodon", "label": "Mastodon" } ] }
```

It works with or without a key and counts toward the usual rate limit. The list is the same for every plan. A service in the list can still have no verified accounts yet, because some verification methods depend on a provider being enabled.

## Search by verified account

`GET /profiles/search/by-verified-account?username={name}&service={id}&page={n}`

| Parameter | Meaning |
| --- | --- |
| `username` | Required. The account name: a bare name, `@name`, or a profile URL. A Mastodon account is `@name@instance.social`. At most 200 characters. |
| `service` | Optional. An `id` from the services list. With it, the name is read for that service only. Without it, every service the name could belong to is tried. |
| `page` | Optional, 1 to 100. Ten results per page. |

Send an API key in the `x-api-key` header. Any plan can search. A key in the query string is refused, so a key does not end up in URLs and logs.

```json
{
  "page": 1,
  "pageSize": 10,
  "hasMore": false,
  "results": [
    { "handle": "alice.test", "profileUrl": "https://blueyvatar.com/p/alice.test", "service": "github", "label": "GitHub Alice", "url": "https://github.com/Alice" }
  ]
}
```

`hasMore` is true when another page may have results. A page can hold fewer than ten results, because results that fail a check below are dropped after the page is read. The response is `cache-control: private, no-store` and carries no CORS headers, so call it from a server.

### What is searchable

A result appears only when all of these hold. Each one is checked on every request.

- The claim is attested: its latest attestation is `verified` and was issued for the claim's current address (the same rule as the profile JSON).
- The claim is not hidden. Hiding a claim removes it from search as soon as the index has read the changed record.
- The profile is not hidden, and its repo is active.
- The owner did not hide the `verifiedAccounts` section. If the owner's profile record cannot be read, the result is dropped.
- The profile's visibility rules allow the caller. A profile that only allows certain websites, or that excludes the caller, leaves no result and no error, so a search cannot tell a restricted profile from a missing one.
- The claim is among the verified accounts the profile JSON shows to this caller's plan. On the Free plan the profile JSON shows the 4 oldest verified accounts, and search follows the same cap.

### Matching

The name must be the whole account name. The search never matches a prefix, a part of a name, or a wildcard, so it cannot be used to list accounts. For each service the name is turned into the same canonical address that verification stores (for example `https://github.com/alice`) and compared to it exactly. Comparison ignores case for every service except `website` and `youtube`, whose addresses are case-sensitive. A name that is not valid for a service produces no match for it.

### Limits

Each key may search 30 times in 60 seconds. Every call counts, including calls that find nothing and calls with bad parameters. Past the limit the answer is `429 rate_limited` with `retry-after`. Search calls also count toward the plan's normal request window. Other routes are not affected by the search window.

### Errors

| Status and code | When |
| --- | --- |
| `401 invalid_key` | No key, an unknown key, or a key only in the query string. |
| `400 invalid_query` | `username` missing or too long or has control characters, or `page` outside 1 to 100. |
| `400 invalid_platform` | `service` is not in the services list. |
| `429 rate_limited` | The search window or the plan limit is used up. |

Other codes are in [errors-v3.md](errors-v3.md).
