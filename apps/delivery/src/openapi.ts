/**
 * OpenAPI 3.1 description of the delivery API (issue #142). Served at /openapi.json.
 * The route and error-code tests in openapi.test.ts keep this file in step with app.ts,
 * errors.ts, and docs/api/errors-v3.md.
 */
import { DEFAULT_STYLES } from '@blueyvatar/core'
import { PLATFORMS } from '@blueyvatar/core/verification'
import { ERROR_CODES } from './errors.js'

type Json = Record<string, unknown>

const ref = (name: string) => ({ $ref: `#/components/${name}` })
const hdr = (name: string) => ref(`headers/${name}`)
const errRef = (description: string) => ({ description, content: { 'application/json': { schema: ref('schemas/Error') } } })

const rateHeaders = { 'x-rate-limit-limit': hdr('RateLimitLimit'), 'x-rate-limit-remaining': hdr('RateLimitRemaining'), 'x-rate-limit-reset': hdr('RateLimitReset') }
const okHeaders = { ...rateHeaders, 'x-tier': hdr('Tier'), 'x-usage-cost': hdr('UsageCost'), 'x-adjusted-params': hdr('AdjustedParams'), 'cache-control': hdr('CacheControlPrivate') }

const q = (name: string) => ref(`parameters/${name}`)
const avatarQuery = ['s', 'd', 'robohash', 'f', 'r', 'fmt', 'q', 'ttl', 'json'].map(q)

const errors = {
  '400': errRef('Malformed identifier or parameter. Codes: invalid_identifier, invalid_size, invalid_default, default_url_not_allowed, invalid_rating, invalid_format, invalid_quality, invalid_ttl, invalid_platform.'),
  '401': errRef('invalid_key or key_expired (a key with a set lifetime past its expiration time; Forever keys never expire).'),
  '402': errRef('license_inactive'),
  '403': errRef('origin_not_allowed, tier_required, origin_forbidden, access_denied, or secret_key_required.'),
  '429': { description: 'rate_limited. Wait retry-after seconds.', headers: { ...rateHeaders, 'retry-after': hdr('RetryAfter') }, content: { 'application/json': { schema: ref('schemas/Error') } } },
  '500': errRef('internal'),
} as const
const keyErrors = { '401': errors['401'], '402': errors['402'], '403': errors['403'], '429': errors['429'], '500': errors['500'] }
const overloadedRes = { ...errRef('overloaded: the resize queue is full. Retry after the delay in the retry-after header.'), headers: { 'retry-after': { schema: { type: 'integer' } } } }

const avatarOp = (summary: string, idParam: string, extra: Json[] = []): Json => ({
  summary,
  description: 'Redirects (302) to a signed, immutable /img URL, or to the default image when nothing is visible. With json=true it answers 200 JSON instead and never redirects. Plan limits on s, d, fmt, q, and ttl are applied silently and reported in x-adjusted-params. When the request is over its limit and not json=true, it answers 302 to /default/over-limit/{size}.{format} with x-over-limit: 1 and retry-after instead of a 429. The exception is d=404: that request gets a plain 404 (same body as an ordinary d=404 miss, plus x-over-limit and retry-after), so a client that stores the first answer forever never keeps the over-limit picture.',
  tags: ['Avatars'],
  security: [{}, { apiKeyHeader: [] }, { apiKeyQuery: [] }],
  parameters: [ref(`parameters/${idParam}`), ...avatarQuery, ...extra],
  responses: {
    '200': { description: 'JSON mode (json=true).', headers: okHeaders, content: { 'application/json': { schema: ref('schemas/AvatarJson') } } },
    '302': { description: 'Redirect to the image or default. When the request is over its limit, the redirect goes to /default/over-limit/{size}.{format} and carries x-over-limit and retry-after.', headers: { location: { schema: { type: 'string' } }, ...okHeaders, 'x-over-limit': hdr('OverLimit'), 'retry-after': hdr('RetryAfter') } },
    '400': errors['400'], '401': errors['401'], '402': errors['402'], '403': errors['403'], '404': errRef('not_found, only with d=404 and no avatar.'), '429': errors['429'], '500': errors['500'],
  },
})

export const openApiDocument = {
  openapi: '3.1.0',
  info: {
    title: 'BlueyVatar delivery API',
    version: '1.0.0',
    description: 'Avatars and profile JSON served from atproto repositories. The API never accepts a raw email address: send the SHA-256 (or legacy MD5) hash. Human docs: https://blueyvatar.com/docs.',
    license: { name: 'AGPL-3.0-only', identifier: 'AGPL-3.0-only' },
  },
  servers: [{ url: 'https://img.blueyvatar.com', description: 'Delivery host. Use a configurable base URL.' }],
  tags: [
    { name: 'Avatars', description: 'Avatar delivery (spec section 7).' },
    { name: 'Profile', description: 'Profile JSON, QR codes, and platform redirects.' },
    { name: 'Usage', description: 'Metered usage for server keys.' },
    { name: 'Verified accounts', description: 'The services a verified account can be on, and lookup of a profile by verified account.' },
    { name: 'Images', description: 'Signed, immutable image objects behind the redirects.' },
    { name: 'Service', description: 'Health and description.' },
  ],
  paths: {
    '/healthz': { get: { summary: 'Health check', tags: ['Service'], responses: { '200': { description: 'ok', content: { 'text/plain': { schema: { type: 'string', const: 'ok' } } } } } } },
    '/readyz': { get: { summary: 'Readiness check', description: 'Runs a dependency check (Postgres) within a time budget.', tags: ['Service'], responses: { '200': { description: 'Ready.', content: { 'application/json': { schema: { type: 'object' } } } }, '503': errRef('not_ready: a dependency check failed or timed out.') } } },
    '/metrics': { get: { summary: 'Prometheus metrics', description: 'Needs a bearer token (METRICS_TOKEN). Answers not_found when no token is configured or the token is wrong.', tags: ['Service'], responses: { '200': { description: 'Prometheus text format.', content: { 'text/plain': { schema: { type: 'string' } } } }, '404': errRef('not_found') } } },
    '/openapi.json': { get: { summary: 'This document', tags: ['Service'], responses: { '200': { description: 'OpenAPI 3.1 JSON.', content: { 'application/json': { schema: { type: 'object' } } } } } } },
    '/usage': {
      get: {
        summary: 'Usage for a server key',
        description: 'Metered usage of the license behind a server key: current period, per-meter counts, and history by tier. Server keys only, in the x-api-key header. Counts toward the rate limit but is not metered. Never cached, and sends no CORS headers.',
        tags: ['Usage'],
        security: [{ apiKeyHeader: [] }],
        responses: {
          '200': { description: 'Usage document.', headers: { ...rateHeaders, 'x-tier': hdr('Tier') }, content: { 'application/json': { schema: ref('schemas/Usage') } } },
          '401': errRef('invalid_key or key_expired, including a missing key or a key sent only as the token query parameter.'),
          '402': errors['402'],
          '403': errRef('secret_key_required: a website key was used.'),
          '429': errors['429'],
          '500': errors['500'],
        },
      },
    },
    '/avatar/{hash}': { get: avatarOp('Avatar by email hash (Gravatar compatible)', 'Hash', [q('name')]) },
    '/u/{id}': { get: avatarOp('Avatar by handle or DID', 'Id') },
    '/profile/{id}': {
      get: {
        summary: 'Profile JSON, or a JSON, Markdown, vCard, or XML export',
        description: 'Cross-origin browser callers (hovercards) need a key on a plan that allows cross-origin profile access. Any origin may read the response, and the rate-limit and tier headers are exposed to scripts. Hidden profiles answer not_found, the same as unknown ones. Add .json, .md, .vcf, or .xml to the id (or send format=json, md, vcf, or xml) to download the public fields as a file with a Content-Disposition filename. The export routes share the caching, rate limit, rating, and hidden-profile rules of the profile JSON. A handle that itself ends in .md is read as that handle first; use format=md for the Markdown export of a handle that ends in .json, .md, .vcf, or .xml. Exports list only wallets the owner chose to show, marked not verified. Available on every plan.',
        tags: ['Profile'],
        security: [{}, { apiKeyHeader: [] }, { apiKeyQuery: [] }],
        parameters: [ref('parameters/ProfileId'), q('Format')],
        responses: {
          '200': { description: 'Profile document.', headers: { ...okHeaders, 'access-control-allow-origin': { schema: { type: 'string', const: '*' } } }, content: { 'application/json': { schema: ref('schemas/Profile') }, 'text/markdown': { schema: { type: 'string' } }, 'text/vcard': { schema: { type: 'string' } }, 'application/xml': { schema: { type: 'string' } } } },
          '400': errors['400'], ...keyErrors, '404': errRef('not_found'),
        },
      },
    },
    '/qr/{file}': {
      get: {
        summary: 'Profile QR code',
        description: 'Available on every plan. The file is {id}.svg or {id}.png. Default size is 256, capped by the tier like avatars. With to=github the QR points at /go/{handle}/github. center=logo or center=avatar puts an image on a white plate in the middle and switches to error correction level H; the plate covers at most 15 percent of the symbol (10 percent with style=dots). The PNG edge is a whole number of pixels per module (at least 4), so it can be smaller than s; style=dots (or the Gravatar alias version=3) draws round dots, keeping the finder and alignment patterns square; style=square (or version=1) is the default. The x-qr-style, x-qr-version, x-qr-modules, and x-qr-pixels headers report the result. With center=avatar the image follows the avatar rules (rating g, blocked images skipped, default avatar fallback).',
        tags: ['Profile'],
        security: [{}, { apiKeyHeader: [] }, { apiKeyQuery: [] }],
        parameters: [ref('parameters/QrFile'), q('s'), ref('parameters/To'), q('Center'), q('Quiet'), q('QrStyle'), q('QrVersion'), q('ttl')],
        responses: {
          '200': { description: 'QR image.', headers: { ...okHeaders, 'x-qr-style': { schema: { type: 'string', enum: ['square', 'dots'] } }, 'x-qr-version': { schema: { type: 'integer' } }, 'x-qr-modules': { schema: { type: 'integer' } }, 'x-qr-pixels': { schema: { type: 'integer' } } }, content: { 'image/svg+xml': { schema: { type: 'string' } }, 'image/png': { schema: { type: 'string', format: 'binary' } } } },
          '400': errRef('invalid_qr_option: center is not none, logo, or avatar, quiet is outside 4 to 16, style is not square or dots, version is not 1 or 3, style and version disagree, or the text does not fit in a QR code. The other 400 codes are as for avatars.'), ...keyErrors, '404': errRef('not_found'), '502': errRef('upstream_error'),
          '503': overloadedRes,
        },
      },
    },
    '/verified-accounts/services': {
      get: {
        summary: 'Services a verified account can be on',
        description: 'The ids that appear as platform in the verifiedAccounts of the profile JSON, with display labels. Works with or without a key and counts toward the rate limit.',
        tags: ['Verified accounts'],
        security: [{}, { apiKeyHeader: [] }, { apiKeyQuery: [] }],
        responses: {
          '200': { description: 'Service list.', headers: okHeaders, content: { 'application/json': { schema: ref('schemas/VerifiedAccountServices') } } },
          ...keyErrors,
        },
      },
    },
    '/profiles/search/by-verified-account': {
      get: {
        summary: 'Find a profile by verified account',
        description: 'Needs an API key (any plan) in the x-api-key header; a key in the query string is refused. Matches the full account name exactly (a bare name, an @name, or a profile URL), never a prefix or part of one. With service the name is read for that service only; without it every service the name could belong to is tried. Only claims the service has attested, the owner has not hidden, and the profile JSON would show this caller are returned: hidden profiles, repos that are not active, owners who hid the verifiedAccounts section, and profiles whose visibility rules exclude the caller leave no result. Results come ten at a time, page 1 to 100. A page can have fewer than ten results when some are left out. Each key may search 30 times per 60 seconds, counted on every call. The response is never cached and sends no CORS headers. Experimental.',
        tags: ['Verified accounts'],
        security: [{ apiKeyHeader: [] }],
        parameters: [q('VaUsername'), q('VaService'), q('VaPage')],
        responses: {
          '200': { description: 'Matches for this page.', headers: okHeaders, content: { 'application/json': { schema: ref('schemas/VerifiedAccountSearch') } } },
          '400': errRef('invalid_query: username is missing, longer than 200 characters, or has control characters, or page is not a whole number from 1 to 100. invalid_platform: service is not an id from GET /verified-accounts/services.'),
          '401': errors['401'],
          '402': errors['402'],
          '403': errors['403'],
          '429': { description: 'rate_limited: the key searched more than 30 times in 60 seconds, or the plan limit was reached. Wait retry-after seconds.', headers: { ...rateHeaders, 'retry-after': hdr('RetryAfter') }, content: { 'application/json': { schema: ref('schemas/Error') } } },
          '500': errors['500'],
        },
      },
    },
    '/go/{handle}/{platform}': {
      get: {
        summary: 'QR redirect to a verified platform',
        description: 'Redirects (302) to the user\'s linked account on the platform, to bsky.app for bluesky, or to the profile page when the platform is missing, hidden, or not https.',
        tags: ['Profile'],
        security: [{}, { apiKeyHeader: [] }, { apiKeyQuery: [] }],
        parameters: [ref('parameters/Handle'), ref('parameters/Platform')],
        responses: { '302': { description: 'Redirect.', headers: { location: { schema: { type: 'string' } }, 'cache-control': hdr('CacheControlPrivate') } }, ...keyErrors, '404': errRef('not_found') },
      },
    },
    '/img/{did}/{cid}/{sig}/{file}': {
      get: {
        summary: 'Signed resized image',
        description: 'Needs no key. Paths are issued by the avatar routes and signed; an edited path fails with invalid_signature. A non-canonical but signed path redirects (302) to the canonical one. The file is {size}[-q{quality}].{png|jpeg|webp}.',
        tags: ['Images'],
        parameters: [ref('parameters/Did'), ref('parameters/Cid'), ref('parameters/Sig'), ref('parameters/ImgFile')],
        responses: {
          '200': { description: 'Image bytes. Cache-Control public, max-age=31536000, immutable. A scoped path (a restricted avatar) answers private, max-age=300 instead.', content: { 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } }, 'image/webp': { schema: { type: 'string', format: 'binary' } } } },
          '302': { description: 'Redirect to the canonical signed path.', headers: { location: { schema: { type: 'string' } } } },
          '403': errRef('invalid_signature, signature_expired, or access_denied.'),
          '400': errRef('invalid_size (size outside 1 to 2048) or invalid_quality (quality outside 1 to 100).'),
          '404': errRef('not_found'),
          '502': errRef('upstream_error'),
          '503': overloadedRes,
          '500': errors['500'],
        },
      },
    },
    '/img/{path}': {
      get: {
        summary: 'Unsigned image path',
        description: 'Any other /img shape, such as a path with the signature stripped, is refused.',
        tags: ['Images'],
        parameters: [{ name: 'path', in: 'path', required: true, schema: { type: 'string' } }],
        responses: { '403': errRef('invalid_signature') },
      },
    },
    '/default/over-limit/{file}': {
      get: {
        summary: 'Over-limit avatar image',
        description: 'Unsigned and public. Image requests that go over their limit answer 302 to this route (with x-over-limit: 1 and a retry-after header) instead of a 429, so the page shows the site over-limit avatar, or a neutral silhouette when none is uploaded. The redirect ignores d, uses the requested size within the smallest plan maximum, and uses the requested format when that plan allows it, else PNG. The redirect adds ?v=<first 8 hex chars of the asset sha256> when an uploaded avatar exists, so a new upload gets a new URL and a new edge cache entry; v is not used for lookup and the route always serves the current avatar. Requests with json=true keep the 429. The file is {size}.{png|jpeg|webp}.',
        tags: ['Images'],
        parameters: [
          { name: 'file', in: 'path', required: true, schema: { type: 'string', pattern: '^\\d{1,4}(-q\\d{1,3})?\\.(png|jpeg|webp)$' } },
        ],
        responses: {
          '200': { description: 'Image bytes. Cache-Control public, max-age=86400.', content: { 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } }, 'image/webp': { schema: { type: 'string', format: 'binary' } } } },
          '400': errRef('invalid_format'),
          '503': overloadedRes,
        },
      },
    },
    '/default/{style}/{file}': {
      get: {
        summary: 'Default avatar image',
        description: 'Unsigned and public. Target of the default redirect. The file is {size}.{png|jpeg|webp}.',
        tags: ['Images'],
        parameters: [
          { name: 'style', in: 'path', required: true, schema: { type: 'string', enum: DEFAULT_STYLES.filter((s) => s !== '404') } },
          { name: 'file', in: 'path', required: true, schema: { type: 'string', pattern: '^\\d{1,4}\\.(png|jpeg|webp)$' } },
          { name: 'seed', in: 'query', schema: { type: 'string' } },
          { name: 'initials', in: 'query', schema: { type: 'string' } },
          { name: 'set', in: 'query', description: 'Robohash drawing: set2 or set3. Only read when style is robohash; anything else draws set1.', schema: { type: 'string', enum: ['set1', 'set2', 'set3'] } },
        ],
        responses: {
          '200': { description: 'Image bytes. Cache-Control public, max-age=86400.', content: { 'image/png': { schema: { type: 'string', format: 'binary' } }, 'image/jpeg': { schema: { type: 'string', format: 'binary' } }, 'image/webp': { schema: { type: 'string', format: 'binary' } } } },
          '404': errRef('not_found'),
          '302': { description: 'Over the anonymous daily limit: redirects to /default/over-limit/{size}.{format} (Cache-Control private, max-age=300).', headers: { location: { schema: { type: 'string' } } } },
          '400': errRef('invalid_size (size below 1; sizes above 2048 are clamped to 2048) or invalid_default (seed longer than 200 characters).'),
          '503': overloadedRes,
        },
      },
    },
  },
  components: {
    securitySchemes: {
      apiKeyHeader: { type: 'apiKey', in: 'header', name: 'x-api-key', description: 'Website key (read only, safe to put in a web page) or server key (read only, keeps usage and stays private). Server keys (sk_) are accepted only here. A key made with the Forever lifetime never expires; any other key is rejected with key_expired after its expiration time.' },
      apiKeyQuery: { type: 'apiKey', in: 'query', name: 'token', description: 'Website key (read only, safe to put in a web page; pk_) for browser use. Checked against the key\'s domain list using Origin or Referer.' },
    },
    parameters: {
      Hash: { name: 'hash', in: 'path', required: true, description: 'SHA-256 (64 hex) or MD5 (32 hex) of the trimmed, lowercased email. An optional .png, .jpg, .jpeg, or .webp suffix is ignored.', schema: { type: 'string', pattern: '^[0-9a-fA-F]{32}([0-9a-fA-F]{32})?(\\.(png|jpe?g|webp))?$' } },
      Id: { name: 'id', in: 'path', required: true, description: 'Handle or DID.', schema: { type: 'string' } },
      ProfileId: { name: 'id', in: 'path', required: true, description: 'SHA-256 hash, handle, or DID.', schema: { type: 'string' } },
      QrFile: { name: 'file', in: 'path', required: true, description: '{id}.svg or {id}.png, where id is a SHA-256 hash, handle, or DID.', schema: { type: 'string' } },
      Handle: { name: 'handle', in: 'path', required: true, schema: { type: 'string' } },
      Platform: { name: 'platform', in: 'path', required: true, description: 'Lowercase platform slug such as github or bluesky.', schema: { type: 'string', pattern: '^[a-z0-9-]+$' } },
      Did: { name: 'did', in: 'path', required: true, schema: { type: 'string' } },
      Cid: { name: 'cid', in: 'path', required: true, schema: { type: 'string', pattern: '^[a-z0-9]{10,100}$' } },
      Sig: { name: 'sig', in: 'path', required: true, schema: { type: 'string' } },
      ImgFile: { name: 'file', in: 'path', required: true, schema: { type: 'string', pattern: '^\\d{1,4}(-q\\d{1,3})?\\.(png|jpeg|webp)$' } },
      s: { name: 's', in: 'query', description: 'Square size in pixels, at least 1. Also accepted as size. Values above the maximum for the plan are clamped and reported in x-adjusted-params.', schema: { type: 'integer', minimum: 1 } },
      d: { name: 'd', in: 'query', description: 'Fallback when no avatar is visible: a style, or an HTTPS URL on the service allowlist (only on plans that allow it; other plans get the style default). Also accepted as default. Ignored when json=true, and ignored when the request is over its limit, except d=404, which stays a 404.', schema: { oneOf: [{ type: 'string', enum: [...DEFAULT_STYLES] }, { type: 'string', format: 'uri' }] } },
      robohash: { name: 'robohash', in: 'query', description: 'Drawing for d=robohash: set1 (the default), set2, or set3. Ignored with any other d and for any other value.', schema: { type: 'string', enum: ['set1', 'set2', 'set3'] } },
      f: { name: 'f', in: 'query', description: 'y forces the default image. Also accepted as forcedefault.', schema: { type: 'string', enum: ['y'] } },
      r: { name: 'r', in: 'query', description: 'Maximum content rating. Also accepted as rating.', schema: { type: 'string', enum: ['g', 'pg', 'r', 'x'], default: 'g' } },
      fmt: { name: 'fmt', in: 'query', description: 'Output format. Formats the plan does not allow fall back to PNG and are reported in x-adjusted-params.', schema: { type: 'string', enum: ['png', 'jpeg', 'webp'], default: 'png' } },
      q: { name: 'q', in: 'query', description: 'Lossy quality. No effect on PNG. Plans without lossy formats ignore it. Snaps to the cached qualities 60 and 85.', schema: { type: 'integer', minimum: 1, maximum: 100, default: 85 } },
      ttl: { name: 'ttl', in: 'query', description: 'Browser cache lifetime, 1h to 28d. Only on plans that allow it; other plans get 24h.', schema: { type: 'string', pattern: '^[0-9]+[hd]$', default: '24h' } },
      json: { name: 'json', in: 'query', description: 'The exact value true returns JSON metadata instead of a redirect.', schema: { type: 'string', enum: ['true'] } },
      name: { name: 'name', in: 'query', description: 'With d=initials on /avatar/{hash}, the name to draw initials from.', schema: { type: 'string', maxLength: 100 } },
      Format: { name: 'format', in: 'query', description: 'json, md, vcf, or xml: the same file as the suffix. Any other value is ignored.', schema: { type: 'string', enum: ['json', 'md', 'vcf', 'xml'] } },
      Center: { name: 'center', in: 'query', description: 'Image in the middle of the code. Default none.', schema: { type: 'string', enum: ['none', 'logo', 'avatar'] } },
      Quiet: { name: 'quiet', in: 'query', description: 'Quiet zone in modules, 4 to 16. Default 4.', schema: { type: 'integer', minimum: 4, maximum: 16 } },
      VaUsername: { name: 'username', in: 'query', required: true, description: 'The account name: a bare name, @name, or a profile URL. Mastodon accounts are @name@instance.social. Matched exactly.', schema: { type: 'string', minLength: 1, maxLength: 200 } },
      VaService: { name: 'service', in: 'query', description: 'A service id from GET /verified-accounts/services.', schema: { type: 'string', enum: PLATFORMS } },
      VaPage: { name: 'page', in: 'query', description: 'Page number, 1 to 100. Ten results per page. Default 1.', schema: { type: 'integer', minimum: 1, maximum: 100, default: 1 } },
      QrStyle: { name: 'style', in: 'query', description: 'Module shape. Default square. dots draws round dots with square finder and alignment patterns.', schema: { type: 'string', enum: ['square', 'dots'] } },
      QrVersion: { name: 'version', in: 'query', description: 'Gravatar alias for style: 1 is square, 3 is dots. Send only one of style and version.', schema: { type: 'string', enum: ['1', '3'] } },
      To: { name: 'to', in: 'query', description: 'Platform slug. The QR then points at /go/{handle}/{to}.', schema: { type: 'string', pattern: '^[a-z0-9-]+$' } },
    },
    headers: {
      RateLimitLimit: { description: 'Requests allowed in the current window. Omitted for Enterprise.', schema: { type: 'integer' } },
      RateLimitRemaining: { description: 'Requests left. Never below 0.', schema: { type: 'integer', minimum: 0 } },
      RateLimitReset: { description: 'Unix time in seconds when the window resets.', schema: { type: 'integer' } },
      OverLimit: { description: 'Present with value 1 when the request went over its limit and the redirect points at the over-limit avatar.', schema: { type: 'string', const: '1' } },
      RetryAfter: { description: 'Whole seconds (at least 1) until the window resets.', schema: { type: 'integer', minimum: 1 } },
      Tier: { description: 'Tier that served the request.', schema: { type: 'string', enum: ['free', 'plus', 'business', 'enterprise'] } },
      UsageCost: { description: 'Metered units for a keyed request. Absent for anonymous requests.', schema: { type: 'string', const: '1' } },
      AdjustedParams: { description: 'Comma-separated names of parameters the tier clamped or ignored: s, d, fmt, q, ttl.', schema: { type: 'string' } },
      CacheControlPrivate: { description: 'private, max-age=<ttl>', schema: { type: 'string' } },
    },
    schemas: {
      Error: {
        type: 'object',
        required: ['error'],
        properties: {
          error: {
            type: 'object',
            required: ['code', 'message', 'docs'],
            properties: {
              code: { type: 'string', enum: [...ERROR_CODES], description: 'Stable. Branch on this and the HTTP status.' },
              message: { type: 'string', description: 'For people. May change.' },
              docs: { type: 'string', format: 'uri', description: 'Link to https://blueyvatar.com/docs/errors#<code>.' },
            },
          },
        },
      },
      VerifiedAccountServices: {
        type: 'object',
        required: ['services'],
        properties: { services: { type: 'array', items: { type: 'object', required: ['id', 'label'], properties: { id: { type: 'string', enum: PLATFORMS }, label: { type: 'string' } } } } },
      },
      VerifiedAccountSearch: {
        type: 'object',
        required: ['page', 'pageSize', 'hasMore', 'results'],
        properties: {
          page: { type: 'integer' },
          pageSize: { type: 'integer', const: 10 },
          hasMore: { type: 'boolean', description: 'True when another page may have results.' },
          results: {
            type: 'array',
            items: {
              type: 'object',
              required: ['handle', 'profileUrl', 'service', 'label', 'url'],
              properties: {
                handle: { type: 'string' },
                profileUrl: { type: 'string', description: 'The profile page, such as https://blueyvatar.com/p/alice.test.' },
                service: { type: 'string', enum: PLATFORMS },
                label: { type: 'string', description: 'Display label of the account.' },
                url: { type: 'string', description: 'The account address from the verified claim.' },
              },
            },
          },
        },
      },
      Usage: {
        type: 'object',
        required: ['tier', 'period', 'included', 'total', 'meters', 'history'],
        properties: {
          tier: { type: 'string', enum: ['free', 'plus', 'business', 'enterprise'] },
          period: { type: 'object', required: ['start', 'end'], properties: { start: { type: 'string', format: 'date' }, end: { type: 'string', format: 'date' } } },
          included: { type: 'object', required: ['volume', 'per'], properties: { volume: { type: ['integer', 'null'] }, per: { type: ['string', 'null'], enum: ['month', 'day', null] } } },
          total: { type: 'integer', minimum: 0, description: 'Origin resolutions this period.' },
          meters: { type: 'object', required: ['origin_resolution', 'profile_json', 'transform'], properties: { origin_resolution: { type: 'integer' }, profile_json: { type: 'integer' }, transform: { type: 'integer' } } },
          history: {
            type: 'object',
            required: ['months', 'days'],
            properties: {
              months: { type: 'array', items: { type: 'object' } },
              days: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
      AvatarJson: {
        type: 'object',
        required: ['did', 'handle', 'found', 'source', 'rating', 'url', 'updatedDate'],
        properties: {
          did: { type: ['string', 'null'] },
          handle: { type: ['string', 'null'] },
          found: { type: 'boolean' },
          source: { type: 'string', description: 'blueyvatar, adapter:<name>, blueyvatar-default, or default when found is false.' },
          rating: { type: ['string', 'null'], enum: ['g', 'pg', 'r', 'x', null] },
          url: { type: ['string', 'null'], description: 'Signed /img path relative to the base URL.' },
          updatedDate: { type: ['string', 'null'], format: 'date-time' },
        },
      },
      Profile: {
        type: 'object',
        description: 'Sections the owner hid (links, socialLinks, languages, wallets, interests, gallery, verifiedAccounts) are omitted from the object, not sent as empty lists. Treat a missing key as not shown.',
        required: ['did', 'handle', 'displayName', 'description', 'avatar', 'profileUrl'],
        properties: {
          did: { type: 'string' },
          handle: { type: ['string', 'null'] },
          displayName: { type: ['string', 'null'] },
          description: { type: ['string', 'null'] },
          links: { type: 'array', items: { type: 'object' } },
          avatar: { type: ['object', 'null'], properties: { url: { type: 'string', description: 'Signed /img path, 256 pixel PNG.' }, source: { type: 'string' }, variants: { type: 'array', description: 'Signed /img paths for responsive pages: WebP at 256 and 512, PNG at 512. Clients that do not know the field can ignore it.', items: { type: 'object', required: ['size', 'format', 'url'], properties: { size: { type: 'integer' }, format: { type: 'string', enum: ['webp', 'png'] }, url: { type: 'string' } } } } } },
          jobTitle: { type: ['string', 'null'] },
          company: { type: ['string', 'null'] },
          location: { type: ['string', 'null'] },
          pronouns: { type: ['string', 'null'] },
          pronunciation: { type: ['string', 'null'] },
          timezone: { type: ['string', 'null'] },
          interests: { type: 'array', items: { type: 'string' } },
          languages: { type: 'array', maxItems: 10, description: 'BCP 47 tags in display order. At most one has primary true.', items: { type: 'object', required: ['tag', 'primary'], properties: { tag: { type: 'string' }, primary: { type: 'boolean' } } } },
          socialLinks: { type: 'array', maxItems: 10, description: 'https links the owner lists, in display order. Self-declared.', items: { type: 'object', required: ['label', 'url'], properties: { label: { type: 'string' }, url: { type: 'string' } } } },
          wallets: { type: 'array', maxItems: 10, description: 'Only wallets the owner chose to show. Self-declared, never verified.', items: { type: 'object', required: ['chain', 'address', 'label', 'verified'], properties: { chain: { type: 'string' }, address: { type: 'string' }, label: { type: ['string', 'null'] }, verified: { type: 'boolean', enum: [false] } } } },
          gallery: { type: 'array', maxItems: 12, description: 'Empty unless the owner plan includes galleries.', items: { type: 'object', required: ['url', 'caption'], properties: { url: { type: 'string' }, caption: { type: ['string', 'null'] } } } },
          header: { type: ['object', 'null'], description: 'Header image, 3:1. Null unless the owner plan includes galleries and the owner set one.', properties: { url: { type: 'string', description: 'Signed /img path, 1500 by 500 WebP. The same path with h500 or h1000 in place of h1500 returns a smaller copy.' }, width: { type: 'integer' }, height: { type: 'integer' }, alt: { type: 'string' }, textColor: { type: ['string', 'null'], description: 'Overlay text color that passed the contrast check, or null.' } } },
          contact: { type: ['object', 'null'], description: 'Contact form and calendar links the owner chose to show. Email and phone are never in JSON. They appear only on the profile page and in the vCard.', properties: { contactFormUrl: { type: 'string' }, calendarUrl: { type: 'string' } } },
          verifiedAccounts: { type: 'array', description: 'The number shown depends on the plan.', items: { type: 'object' } },
          profileUrl: { type: ['string', 'null'] },
        },
      },
    },
  },
} as const
