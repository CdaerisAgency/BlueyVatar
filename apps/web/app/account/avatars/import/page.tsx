import { BackLink, Notices, PageHeader, PageMain } from '../../../../components/Page'
import { requireDid } from '../../../../lib/auth'
import { loadImport, parseSourceParam } from '../../../../lib/import-load'
import { sourceLabel } from '../../../../lib/import'
import { RepoError, listImages, repoSession } from '../../../../lib/repo'
import { canAddImage, limitMessage } from '../../../../lib/records'
import { resolvePlan } from '../../../../lib/plan'
import { limited } from '../../../../lib/rate-guard'
import { ImportForm } from './ImportForm'
import { SignedInAs } from '../../../../components/SignedInAs'

export const metadata = { title: 'Import an avatar' }



export default async function ImportPage({ searchParams }: { searchParams: Promise<{ source?: string; error?: string }> }) {
  const did = await requireDid('/account/avatars/import')
  const { source = '', error } = await searchParams
  const parsed = parseSourceParam(source)
  let problem: string | null = parsed ? null : 'Unknown import source.'
  let preview: { src: string; suggested: string | null; label: string } | null = null
  const wait = parsed ? await limited(['import.did', 'import.ip'], did) : null
  if (wait) problem = wait
  if (parsed && !wait) {
    try {
      const plan = await resolvePlan(did)
      if (!canAddImage((await listImages(await repoSession(did))).length, plan)) throw new RepoError(limitMessage(plan))
      const img = await loadImport(did, source)
      preview = { src: `/account/avatars/import/preview?source=${encodeURIComponent(source)}`, suggested: img.suggested, label: sourceLabel(img.source) }
    } catch (err) {
      problem = err instanceof RepoError ? err.message : 'Could not fetch that image.'
    }
  }

  return (
    <PageMain>
      <BackLink href="/account/avatars">Back to avatars</BackLink>
      <PageHeader title="Import an avatar" intro="Check the image below, then copy it into your own repository." />
      <SignedInAs did={did} />
      <Notices error={error} />
      {problem && <p role="alert">{problem}</p>}
      {preview && (
        <ImportForm source={source} previewSrc={preview.src} label={preview.label} suggested={preview.suggested} />
      )}
    </PageMain>
  )
}
