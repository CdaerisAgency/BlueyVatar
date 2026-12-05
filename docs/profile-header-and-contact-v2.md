# Profile header image and contact info (v2)

Issues #289 and #290. Both add optional fields to `com.blueyvatar.profile`, edited on `/account/profile` and shown on `/p/{handle}` and in the profile JSON.

## Lexicon changes
Optional fields only, so older readers and records keep working. Defined in `lexicons/com/blueyvatar/profile.json`.

- `headerImage`: `{ image (PNG or JPEG blob, at most 1,000,000 bytes), alt (required, up to 300 characters), labels (optional self-labels), textColor (optional) }`.
- `contact`: `{ phone, phoneShown, email, emailShown, contactFormUrl, contactFormShown, calendarUrl, calendarShown }`. Every `...Shown` flag defaults to false.

The published copy of the lexicon changes only when `pnpm lexicons:publish` runs (see `docs/deploy/lexicons-v1.md`). That step is not part of this change, so an owner must run it. Whether a given home server accepts a record whose lexicon is not yet published is up to that server. Unknown.

No database column or migration is needed. Delivery reads the profile record from the owner's home server on each profile request, the same as the other profile fields.

## Header image (#289)
- **Plan.** Same gate as the gallery: Plus (a Plus subscription or a `PLUS_DIDS` grant). Other accounts see one upsell line in the editor and no header in the JSON or on the page. Removing a header stays possible on any plan.
- **Does not count** toward the image limit. The image is part of the profile record, not a `com.blueyvatar.image` record.
- **Shape.** 3:1, at most 1500 by 500 pixels, at most 1,000,000 bytes, never enlarged. The upload must be a PNG or JPEG of at least 600 by 200 pixels. Taller images keep the top, middle, or bottom, as the owner picks; wider images crop at the center.
- **Processing** (`apps/web/lib/header-image.ts`). The EXIF orientation is applied and all metadata except the color profile is removed, as for avatars. The image is re-encoded under 1 MB (PNG when the upload was a PNG and it fits, else JPEG). The result goes through the same upload screening as avatars (`screenUpload`) before the blob is written.
- **Rating.** The owner picks G, PG, R, or X, written as self-labels like an avatar. Delivery applies the avatar default (G only), the blocked-image list, and removal labels.
- **Alt text** is required, up to 300 characters.
- **Contrast.** The lower 40 percent of the saved image is split into 64 areas. Near-black (`#1a1a1a`) or white text qualifies when at least 90 percent of the areas reach 4.5 to 1 (WCAG AA) against it. A qualifying color is saved as `textColor` and the page draws the display name over the image in that color. If neither qualifies, `textColor` is absent and the page draws the name below the image. The editor tells the owner which happened.
- **Delivery.** The profile JSON has `header: { url, width: 1500, height: 500, alt, textColor }` or `null`. `url` is a signed path, `/img/{did}/{cid}/{sig}/h1500.webp`. The file name `h500`, `h1000`, or `h1500` (optionally `-q60`) selects the width; the height is a third of it. The signature covers the file name, like square images. Exports do not include the header.

## Contact info (#290)
- **Fields.** `phone` (E.164, such as `+15551234567`; the editor strips spaces, dashes, and brackets), `email`, `contactFormUrl` (https), `calendarUrl` (https).
- **Hidden by default.** Each field has its own "Show on my public profile" switch. A field with the switch off, or a value that fails validation, is never output anywhere. A switch on an empty field is refused when saving.
- **Where each field goes.**

  | Field | HTML page | Profile JSON | JSON and Markdown download | XML download | vCard download |
  | --- | --- | --- | --- | --- | --- |
  | Email | yes | no | no | no | `EMAIL` |
  | Phone | yes | no | no | no | `TEL;VALUE=uri:tel:+...` |
  | Contact form | link | `contact.contactFormUrl` | yes | `<contactFormUrl>` in `<contact>` | `CONTACT-URI` (RFC 8605) |
  | Calendar | link | `contact.calendarUrl` | yes | `<calendarUrl>` in `<contact>` | `CALURI` |

- **How the page gets email and phone.** The delivery JSON has no email or phone, so the page reads the profile record from the owner's home server (`apps/web/lib/public-contact.ts`) and keeps only the fields that are switched on. A failed read shows no contact line.
- **No relay form.** The contact form field is a link to the owner's own form. BlueyVatar does not pass messages on.
- **Public repository.** An atproto repository is readable by any app. A value saved with its switch off is hidden by BlueyVatar only. The editor and the privacy page say so and suggest leaving a field empty to keep it out of the repository.
- **XML.** The XML export (issue #296) carries the same contact fields as the JSON: `<contact>` with `<contactFormUrl>` and `<calendarUrl>` when shown, and no `<contact>` element when neither is. Email and phone are never in it. See [api/exports-and-qr-v5.md](api/exports-and-qr-v5.md).

## Source
`packages/core/src/profile-contact.ts`, `packages/core/src/profile-header.ts`, `packages/core/src/profile-export.ts`, `apps/delivery/src/routes/profile.ts`, `apps/delivery/src/routes/img.ts`, `apps/web/app/account/profile/`, `apps/web/app/p/[handle]/page.tsx`.
