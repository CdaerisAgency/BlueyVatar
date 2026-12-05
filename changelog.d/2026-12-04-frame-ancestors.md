### Fixed
- Other sites can no longer frame BlueyVatar pages (clickjacking protection). Every web page and route, including sign-in, account, admin, and oEmbed, now sends `Content-Security-Policy: frame-ancestors 'self'` and `X-Frame-Options: SAMEORIGIN`. The profile card (`/p/{handle}/card` and `/p/{handle}.card`) stays embeddable on any site.

### Added
- The profile card and oEmbed guide is on the docs site at `/docs/profile-card-embed`, listed under Integration guides.
