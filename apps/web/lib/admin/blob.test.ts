import { describe, expect, it } from 'vitest'
import { fetchReviewBlob } from './blob'

const MIB = 1024 * 1024

// A streamed image body without content-length. `pulled.n` counts the bytes the reader took from it.
function streamingImage(chunks: number, pulled: { n: number }): Response {
  let sent = 0
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent === chunks) return controller.close()
      sent++
      pulled.n += MIB
      controller.enqueue(new Uint8Array(MIB))
    },
  })
  return new Response(body, { headers: { 'content-type': 'image/png' } })
}

describe('fetchReviewBlob', () => {
  it('stops reading once the body passes the cap when content-length is absent', async () => {
    const pulled = { n: 0 }
    const doFetch = (async (url: string | URL) =>
      String(url).startsWith('https://plc.directory/')
        ? Response.json({ service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example.com' }] })
        : streamingImage(20, pulled)) as typeof fetch
    expect(await fetchReviewBlob('did:plc:abc', 'bafyblob', doFetch)).toBeNull()
    // The stream reads one chunk ahead of the reader, so allow two chunks of slack past the 12 MiB cap.
    expect(pulled.n).toBeLessThanOrEqual(16 * MIB)
  })

  it('follows the PDS redirect to its blob store, and never one to a private address', async () => {
    const seen: string[] = []
    const at = (location: string) => (async (url: string | URL) => {
      seen.push(new URL(String(url)).host)
      if (String(url).startsWith('https://plc.directory/')) return Response.json({ service: [{ id: '#atproto_pds', serviceEndpoint: 'https://pds.example.com' }] })
      if (new URL(String(url)).host === 'pds.example.com') return new Response(null, { status: 307, headers: { location } })
      return new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } })
    }) as typeof fetch
    expect(await fetchReviewBlob('did:plc:abc', 'bafyblob', at('https://blobs.example.net/blocks/x'))).toEqual({ bytes: new Uint8Array([1, 2, 3]), type: 'image/jpeg' })
    expect(seen).toEqual(['plc.directory', 'pds.example.com', 'blobs.example.net'])
    seen.length = 0
    expect(await fetchReviewBlob('did:plc:abc', 'bafyblob', at('http://169.254.169.254/latest/meta-data/'))).toBeNull()
    expect(seen).toEqual(['plc.directory', 'pds.example.com'])
  })
})
