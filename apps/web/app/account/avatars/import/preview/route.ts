import { currentDid } from '../../../../../lib/auth'
import { RepoError } from '../../../../../lib/repo'
import { loadImport, parseSourceParam } from '../../../../../lib/import-load'
import { limited } from '../../../../../lib/rate-guard'

/** The image of an import the signed-in user is previewing. Served from the copy `loadImport` keeps, so the form page HTML stays small. */
export async function GET(req: Request) {
  const did = await currentDid()
  const source = new URL(req.url).searchParams.get('source') ?? ''
  if (!did || !parseSourceParam(source)) return new Response('Not found', { status: 404, headers: { 'cache-control': 'private, no-store' } })
  if (await limited(['import.did', 'import.ip'], did)) return new Response('Too many requests', { status: 429, headers: { 'cache-control': 'private, no-store' } })
  try {
    const img = await loadImport(did, source)
    return new Response(img.bytes as BodyInit, { headers: { 'content-type': img.mime, 'cache-control': 'private, no-store' } })
  } catch (err) {
    if (err instanceof RepoError) return new Response(err.message, { status: 404, headers: { 'cache-control': 'private, no-store' } })
    throw err
  }
}
