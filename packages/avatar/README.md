# @blueyvatar/avatar

Avatar URL builder, email hashing, a Gravatar migration helper, and an optional React component for BlueyVatar. It has no server dependencies and runs in browsers and Node 18 or newer.

## Quick start

```sh
npm install @blueyvatar/avatar
```

```js
import { avatarUrl, emailHash } from '@blueyvatar/avatar'

const hash = await emailHash('ada@example.com')
const url = avatarUrl({ hash, size: 128 }) // https://img.blueyvatar.com/...
document.querySelector('img').src = url
```

In React, use `import { Avatar } from '@blueyvatar/avatar/react'` (see below). Cross-origin profile access depends on your plan, see https://blueyvatar.com/pricing. Guides for adding avatars to your site: https://blueyvatar.com/docs.

## Usage

```js
import { avatarUrl, emailHash, profileUrl } from '@blueyvatar/avatar'

const hash = await emailHash('Ada@Example.com') // SHA-256 of the trimmed, lowercased email

avatarUrl({ hash, size: 128, default: 'identicon', rating: 'g', format: 'webp', quality: 80, key: 'pk_...' })
avatarUrl({ handle: 'alice.example.com', size: 64 })
avatarUrl({ did: 'did:plc:abc123' })
profileUrl({ id: 'alice.example.com', key: 'pk_...' }) // profile JSON endpoint
```

Options: `hash` (SHA-256 or MD5 hex), `handle`, `did` (exactly one), `size` (1 to 2048), `default` (a style or an HTTPS URL), `forceDefault`, `rating` (`g`, `pg`, `r`, `x`), `format` (`png`, `jpeg`, `webp`), `quality` (1 to 100), `key`, `name`, `baseUrl` (default `https://img.blueyvatar.com`). Raw email addresses are never sent: hash them first.

### DNS SRV discovery (Node only)

```js
import { discoverAvatarServer, emailDomain } from '@blueyvatar/avatar/srv'

const { baseUrl } = await discoverAvatarServer(emailDomain('ada@example.com'))
```

Looks up `_avatars-sec._tcp` then `_avatars._tcp` for the domain, uses the highest-priority records with weighted selection, caches for at least one day, rejects non-public targets, and falls back to the BlueyVatar origin. It needs Node (`node:dns`), so it is a separate subpath. Setup and API: `docs/avatar-srv-discovery-v1.md`.

### React

```jsx
import { Avatar } from '@blueyvatar/avatar/react'

<Avatar hash={hash} size={48} alt="Ada" publishableKey="pk_..." />
```

The component renders an `img` with `referrerPolicy="no-referrer"` and `loading="lazy"` by default. Override either with props. React 18 or newer is an optional peer dependency. The key prop is `publishableKey`, because React reserves `key`.

### Moving from Gravatar

```js
import { avatarUrl, fromGravatarUrl } from '@blueyvatar/avatar'

const { options, notes } = fromGravatarUrl('https://gravatar.com/avatar/<hash>?s=200&d=mm&r=pg')
const url = avatarUrl(options) // notes lists the differences
```

`s`, `d`, `r`, and `f` are mapped (`d=mm` becomes `mp`). `d=color` is dropped. Ratings differ: Gravatar rates images by its own rules, and BlueyVatar derives the rating from atproto self-labels, so the same image can rate differently. See docs/api/gravatar-differences-v1.md.

## Size and tiers

The package is a few kilobytes with no runtime dependencies. Server tiers still apply to the URLs it builds: some formats, sizes, and custom `default` URLs depend on your plan (see https://blueyvatar.com/pricing), and a publishable key is needed for plan features. The server clamps or ignores values and reports them in `x-adjusted-params`.

## Versioning policy

Semantic versioning. Before 1.0, a minor bump can change the API and a patch bump never does. The URL scheme follows the delivery API v1 (docs/api): new optional parameters arrive in a minor release, and a removed or renamed parameter needs a major release.
