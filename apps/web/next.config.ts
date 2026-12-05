import type { NextConfig } from 'next'
import { FRAME_PROTECTED_SOURCE, FRAME_PROTECTION_HEADERS, SESSION_ROUTES } from './lib/chrome'

const config: NextConfig = {
  output: 'standalone',
  transpilePackages: ['@blueyvatar/core'],
  // Image uploads are up to 5 MiB (MAX_BLOB_BYTES in lib/records.ts) plus form overhead.
  experimental: { serverActions: { bodySizeLimit: '6mb' } },
  // /p/{handle}.card is an alias of /p/{handle}/card (issue #288). afterFiles rewrites run before dynamic routes, so /p/[handle] never sees it.
  async rewrites() {
    return [{ source: '/p/:handle([^/]+)\\.card', destination: '/p/:handle/card' }]
  },
  async headers() {
    return [
      // Only this site may frame its pages (clickjacking). The profile card is left out and sends frame-ancestors * itself.
      { source: FRAME_PROTECTED_SOURCE, headers: [...FRAME_PROTECTION_HEADERS] },
      { source: '/admin/:path*', headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }, { key: 'Cache-Control', value: 'no-store' }] },
      // Pages that read the session cookie on the server. Cloudflare and browsers never share them between visitors.
      ...SESSION_ROUTES.map((source) => ({ source, headers: [{ key: 'Cache-Control', value: 'private, no-store' }] })),
    ]
  },
}
export default config
