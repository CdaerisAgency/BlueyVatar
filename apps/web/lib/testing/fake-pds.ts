import type { OAuthSession } from '@atproto/oauth-client-node'
import { CLAIM_COLLECTION } from '@blueyvatar/core/verification'
import { IMAGE_COLLECTION, PROFILE_COLLECTION } from '../records'

const PDS = 'https://pds.test'
const BLUESKY_PROFILE = 'app.bsky.actor.profile'

type RecordValue = Record<string, unknown>
type Stored = { cid: string; value: RecordValue }
type Blob = { bytes: Uint8Array; mime: string }
type Write = { $type: string; collection: string; rkey?: string; value?: RecordValue }

export interface FakePds {
  /** The OAuth session the app's code receives. Only `did`, `fetchHandler` and `getTokenInfo` are read by the app. */
  session: OAuthSession
  /** The records in one collection, keyed by rkey. */
  records(collection: string): Map<string, RecordValue>
  /** Writes a record directly, as if it were already in the repo. */
  seed(collection: string, rkey: string, value: RecordValue): { uri: string; cid: string }
  blobs: Map<string, Blob>
}

/**
 * An in-memory PDS for tests: a repo of records per collection, a blob store, and the XRPC calls the account pages and
 * actions make. putRecord and applyWrites honor swapRecord and RecordNotFound as a real PDS does. Never touches the network.
 */
export function fakePds(did: string, opts: { handle?: string } = {}): FakePds {
  const repo = new Map<string, Map<string, Stored>>()
  const blobs = new Map<string, Blob>()
  let version = 0
  let blobCount = 0
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  const col = (collection: string) => {
    let c = repo.get(collection)
    if (!c) repo.set(collection, (c = new Map()))
    return c
  }
  const write = (collection: string, rkey: string, value: RecordValue) => {
    const cid = `cid-${++version}`
    col(collection).set(rkey, { cid, value })
    return { uri: `at://${did}/${collection}/${rkey}`, cid }
  }
  const newRkey = () => `k${++version}`

  const fetchHandler = async (pathname: string, init?: RequestInit): Promise<Response> => {
    const url = new URL(pathname, PDS)
    const nsid = url.pathname.replace('/xrpc/', '')
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : undefined
    const p = url.searchParams
    switch (nsid) {
      case 'com.atproto.repo.listRecords': {
        const collection = p.get('collection') ?? ''
        const records = [...(repo.get(collection)?.entries() ?? [])].map(([rkey, r]) => ({ uri: `at://${did}/${collection}/${rkey}`, cid: r.cid, value: r.value }))
        return json(200, { records })
      }
      case 'com.atproto.repo.getRecord': {
        const collection = p.get('collection') ?? ''
        const rkey = p.get('rkey') ?? ''
        const r = repo.get(collection)?.get(rkey)
        if (!r) return json(400, { error: 'RecordNotFound' })
        return json(200, { uri: `at://${did}/${collection}/${rkey}`, cid: r.cid, value: r.value })
      }
      case 'com.atproto.repo.createRecord': {
        const b = body as { collection: string; rkey?: string; record: RecordValue }
        const rkey = b.rkey ?? newRkey()
        if (col(b.collection).has(rkey)) return json(400, { error: 'RecordAlreadyExists' })
        return json(200, write(b.collection, rkey, b.record))
      }
      case 'com.atproto.repo.putRecord': {
        const b = body as { collection: string; rkey: string; record: RecordValue; swapRecord?: string }
        const cur = col(b.collection).get(b.rkey)
        if (b.swapRecord !== undefined && b.swapRecord !== cur?.cid) return json(400, { error: 'InvalidSwap' })
        return json(200, write(b.collection, b.rkey, b.record))
      }
      case 'com.atproto.repo.deleteRecord': {
        const b = body as { collection: string; rkey: string }
        col(b.collection).delete(b.rkey)
        return json(200, {})
      }
      case 'com.atproto.repo.applyWrites': {
        const b = body as { writes: Write[] }
        for (const w of b.writes) {
          const kind = w.$type.split('#')[1]
          if (kind === 'delete') col(w.collection).delete(w.rkey ?? '')
          else if (kind === 'update' && !col(w.collection).has(w.rkey ?? '')) return json(400, { error: 'RecordNotFound' })
          else write(w.collection, w.rkey ?? newRkey(), w.value ?? {})
        }
        return json(200, {})
      }
      case 'com.atproto.repo.describeRepo':
        return json(200, { did, handle: opts.handle ?? 'alice.test' })
      case 'com.atproto.repo.uploadBlob': {
        const bytes = new Uint8Array(init!.body as Uint8Array)
        const mime = new Headers(init!.headers).get('content-type') ?? 'application/octet-stream'
        const cid = `blob-${++blobCount}`
        blobs.set(cid, { bytes, mime })
        return json(200, { blob: { $type: 'blob', ref: { $link: cid }, mimeType: mime, size: bytes.byteLength } })
      }
      case 'com.atproto.sync.getBlob': {
        const b = blobs.get(p.get('cid') ?? '')
        return b ? new Response(Buffer.from(b.bytes), { status: 200, headers: { 'content-type': b.mime } }) : json(400, { error: 'BlobNotFound' })
      }
      default:
        return json(404, { error: 'MethodNotImplemented' })
    }
  }

  const session = {
    did,
    fetchHandler,
    async getTokenInfo() {
      return {
        aud: PDS,
        scope: [
          'atproto',
          `repo:${BLUESKY_PROFILE}?action=create&action=update`,
          `repo:${IMAGE_COLLECTION}?action=create&action=update&action=delete`,
          `repo:${CLAIM_COLLECTION}?action=create&action=update&action=delete`,
          `repo:${PROFILE_COLLECTION}?action=create&action=update&action=delete`,
          'blob:image/*',
        ].join(' '),
      }
    },
  }

  return {
    session: session as unknown as OAuthSession,
    records: (collection) => new Map([...(repo.get(collection) ?? new Map<string, Stored>()).entries()].map(([rkey, r]) => [rkey, r.value])),
    seed: (collection, rkey, value) => write(collection, rkey, value),
    blobs,
  }
}

export { BLUESKY_PROFILE }
