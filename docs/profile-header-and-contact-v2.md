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
- **Shape.** 3:1, at most 1500 by 500 pixels, at most 1,000,000 bytes, never enlarged. The upload must be a PNG or JPEG of at least 600 by 200 pixels.
- **Cropping** (`apps/web/app/account/profile/HeaderCropper.tsx`, math in `apps/web/lib/header-crop.ts`). After the owner picks a file, a fixed 3:1 frame shows exactly what the header will show. The owner drags the picture, or focuses the frame and uses the arrow keys (Shift moves four times as far), plus and minus to zoom, and Home to go back to the middle. A zoom slider and Move left, right, up, and down buttons do the same. Zoom 1 is the largest 3:1 part of the picture; zoom stops when the part is 600 pixels wide, so the header is never enlarged. A status line reads out the zoom and position for screen readers. Nothing animates.
  - The region is sent with the upload as three form fields, `cropX`, `cropY`, and `cropWidth`, integers in 1/10000 of the picture (the same units as the avatar crop): left edge of the width, top edge of the height, width of the width. The height is always a third of the width. Values are measured on the picture as displayed, with the EXIF orientation applied. The server checks and re-clamps them (3:1, inside the picture, at least 600 pixels wide) and falls back when they are missing or invalid.
  - A frame left at the middle sends no fields, and the server keeps the middle. The older `focus` field (`top`, `center`, or `bottom`) from the first editor is still accepted when no crop fields arrive, and gives the same picture as before.
  - **The crop is applied at upload.** The server cuts out the region and saves only that part, as a 3:1 image. This differs from avatars, where the record keeps the whole original and a `crop` field. For the header: the published `headerImage` definition promises a 3:1 image, so other apps that read it show it as is; its 1,000,000 byte limit is fixed, so a kept original would be a recompressed copy; and the `/img` header address carries no crop. To change the framing later, the owner uploads the picture again. No lexicon change, no new field.
- **Processing** (`apps/web/lib/header-image.ts`). The EXIF orientation is applied and all metadata except the color profile is removed, as for avatars. The image is re-encoded under 1 MB (PNG when the upload was a PNG and it fits, else JPEG). The result goes through the same upload screening as avatars (`screenUpload`) before the blob is written.
- **Rating.** The owner picks G, PG, R, or X, written as self-labels like an avatar. Delivery applies the avatar default (G only), the blocked-image list, and removal labels.
- **Alt text** is required, up to 300 characters.
- **Contrast.** The lower 40 percent of the saved (cropped) image is split into 64 areas. Near-black (`#1a1a1a`) or white text qualifies when at least 90 percent of the areas reach 4.5 to 1 (WCAG AA) against it. A qualifying color is saved as `textColor` and the page draws the display name over the image in that color. If neither qualifies, `textColor` is absent and the page draws the name below the image. The editor tells the owner which happened.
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
