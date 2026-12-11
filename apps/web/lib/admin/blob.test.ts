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
})
