import { HEADER_ALT_MAX, HEADER_MAX_HEIGHT, HEADER_MAX_WIDTH } from '@blueyvatar/core/profile-header'
import { Button } from '../../../components/Button'
import { Notices, Section } from '../../../components/Page'
import { HEADER_PLUS_MESSAGE, isPlus } from '../../../lib/header'
import { blobUrl, pdsUrl, repoSession, type ProfileRecord } from '../../../lib/repo'
import RatingFields from '../avatars/RatingFields'
import { removeHeaderImage, uploadHeaderImage } from './headerActions'

/** Header image section of /account/profile (issue #289). Not a Plus user: one upsell line, like the gallery. */
export default async function HeaderSection({ did, header, error, done }: { did: string; header: ProfileRecord['headerImage'] | undefined; error?: string; done?: string }) {
  if (!(await isPlus(did))) {
    return (
      <Section title="Header image" id="header">
        <p>{HEADER_PLUS_MESSAGE} Upgrade to Plus to show a wide image at the top of your profile. It does not count toward your image limit.</p>
      </Section>
    )
  }
  let preview: string | null = null
  if (header?.image?.ref?.$link) {
    try {
      preview = blobUrl(await pdsUrl(await repoSession(did)), did, header.image.ref.$link)
    } catch {
      preview = null
    }
  }
  return (
    <Section title="Header image" id="header">
      <p>
        A header is a wide picture at the top of your public profile. Upload any PNG or JPEG at least 600 by 200 pixels. We crop it to a 3 to 1 shape, shrink it to at most {HEADER_MAX_WIDTH} by {HEADER_MAX_HEIGHT} pixels, remove photo metadata, and keep it under 1 MB. It is saved in your repository and is public there. Uploading a new one replaces the old one.
      </p>
      <Notices error={error} done={done} />
      {header && (
        <div>
          {preview && (
            // The blob is served by your home server, so next/image optimization does not apply.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt={header.alt} width={600} height={200} className="aspect-[3/1] w-full max-w-xl rounded-bv-card border border-bv-line object-cover" referrerPolicy="no-referrer" />
          )}
          <p>Alt text: {header.alt}</p>
          <form action={removeHeaderImage}>
            <Button type="submit" variant="danger">Remove header image</Button>
          </form>
        </div>
      )}
      <h3>{header ? 'Replace the header image' : 'Add a header image'}</h3>
      <form action={uploadHeaderImage} encType="multipart/form-data">
        <label>
          Image file (PNG or JPEG) <input type="file" name="file" accept="image/png,image/jpeg" required />
        </label>
        <label>
          If the image is taller than 3 to 1, keep the
          <select name="focus" defaultValue="center">
            <option value="top">top</option>
            <option value="center">middle</option>
            <option value="bottom">bottom</option>
          </select>
        </label>
        <label>
          Alt text (required, up to {HEADER_ALT_MAX} characters) <textarea name="alt" maxLength={3000} rows={2} required />
        </label>
        <RatingFields idPrefix="header" />
        <p>
          We check how readable text is over the lower part of the image. If it passes, your name shows over the image. If it does not, your name shows below it.
        </p>
        <Button type="submit" variant="primary">{header ? 'Replace header image' : 'Upload header image'}</Button>
      </form>
    </Section>
  )
}
