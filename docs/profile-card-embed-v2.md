# Profile card embed and oEmbed (v2)

Reference for issue #288. The card is a 415 by 228 px page you can put in an iframe. The oEmbed endpoint lets tools that support oEmbed (blog editors, chat apps) find it from a profile link. The sizes match the Gravatar card described in the [Gravatar profiles SDK docs](https://docs.gravatar.com/sdk/profiles/).

## Embed a card

```html
<iframe
  src="https://blueyvatar.com/p/alice.example.com/card?token=pk_your_publishable_key"
  width="415" height="228" style="border:0;max-width:100%" loading="lazy"
  title="Alice on BlueyVatar"></iframe>
```

- `/p/{handle}.card` is an alias of `/p/{handle}/card`.
- The card shows the avatar, display name, handle, a short bio (160 characters at most), up to three links, and a link to the profile page. It follows the profile's background color. Wallets, location, and contact details never appear.
- `token` is a publishable key (`pk_...`). It is needed when your plan setting requires a key for embeds (see below).

## Who may embed it

Embedding on another site follows the same plan setting as hovercards: the admin setting "Who may use profile embeds". The card passes the embedding site's origin and your key to the delivery service, which makes the same decision it makes for hovercard profile JSON. With the default setting, Plus, Business, and Enterprise keys may embed, and Free keys and unkeyed embeds see a "Card not available" card. Opening the card directly in a browser tab is not gated, as with the profile JSON.

Hidden profiles, unknown profiles, and profiles restricted to keys or domains the caller does not match show a "Profile not found" card with a 404 status.

## oEmbed

```
GET https://blueyvatar.com/oembed?url=https%3A%2F%2Fblueyvatar.com%2Fp%2Falice.example.com&format=json
```

```json
{
  "version": "1.0",
  "type": "rich",
  "provider_name": "BlueyVatar",
  "provider_url": "https://blueyvatar.com",
  "title": "Alice",
  "width": 415,
  "height": 228,
  "cache_age": 300,
  "html": "<iframe src=\"https://blueyvatar.com/p/alice.example.com/card\" width=\"415\" height=\"228\" ...></iframe>"
}
```

| Case | Answer |
| --- | --- |
| `url` missing | 400 |
| URL on another host, or not a profile URL | 404 |
| Unknown, hidden, or restricted profile | 404 |
| `format` other than `json` (`xml`, for example) | 501 |

Accepted URL forms: `/p/{handle}`, `/p/{handle}/card`, and `/p/{handle}.card`. An optional `token` parameter is copied into the iframe URL. Every profile page carries `<link rel="alternate" type="application/json+oembed" ...>` pointing at this endpoint.

## Framing

The card page sends `Content-Security-Policy: ... frame-ancestors *` and no `X-Frame-Options`, so any site may frame it. This applies to both URL forms, `/p/{handle}/card` and `/p/{handle}.card`.

Every other page and route in the web app, the oEmbed endpoint included, sends `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`, so only BlueyVatar itself may frame it. To show a profile on another site, embed the card.
