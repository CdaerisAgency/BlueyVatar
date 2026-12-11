# Holiday avatars (v3)

Issue #220, extended in #218 slice 4 (v2 added Australia checks and the cultural and religious observances; v3 moves the holiday data into `packages/core` so the indexer can read it). Page: `/account/avatars/holidays` ("Holiday avatars", linked from the avatar calendar page). Plus plan, like the calendar. Built on the calendar in `docs/calendar-v2.md`.

## How it works
- **One country, optional region.** The user picks a country (and a state or province where the library lists any). Changing the country removes the picks for country holidays and keeps observance picks; changing the region keeps them all. Choosing no country turns holidays off and removes every pick.
- **Only picked holidays are active.** For each holiday the user chooses one original image and how many days before and after it shows (0 to 14 each). A holiday spans its own days (a few are longer than one day) plus those margins.
- **A default avatar must exist** before a pick saves. It is the avatar shown on every day no holiday, date entry, or weekly entry applies (the calendar restores the user's own default).
- **Settings live in our database**, in the calendar row: column `holidays` on `avatar_schedule` (migration 0045): `{ country, region, picks: [{ id, image, daysBefore, daysAfter }] }`. Validated by `parseHolidaySettings` (`packages/core/src/holidays.ts`) on every read and write. Private, in the account export (`avatarCalendar.holidays`), deleted with the account, and listed on the Danger zone page. Deleting an image removes it from the picks.
- **The calendar applies them.** `packages/core/src/schedule.ts` already took an optional `holiday` hook. `holidayLookup` fills it, so the precedence is date entry, then holiday, then weekly entry, and `tickSchedule` and `nextChange` need nothing else.
- **Time zone.** A holiday is a calendar date. The owner's zone (from the calendar settings) decides when that date starts, never the country's zone. The library's own zone is ignored; only the printed date is read.

## Which holidays are listed
`date-holidays` types each holiday. Types `public` and `bank` are listed by default. `observance` and `optional` days (Halloween, Mother's Day, Christmas Eve) are labelled "popular" and shown when the user ticks "Also show popular days". School days are never listed. A "substitute day" (a day off moved to a weekday) is not listed: the holiday's own date is used. The id of a holiday is its English name in lowercase with hyphens (`thanksgiving-day`), so a rename in a later library version turns a pick into "no longer on the country list" (the page offers Remove). Lunar and religious dates inside a country list are whatever the library computes; they can differ by a day from local announcements.

## Cultural and religious observances
Lunar New Year, Diwali, Eid al-Fitr and Eid al-Adha follow lunar or lunisolar calendars, so no simple rule gives them. They are an opt-in group ("Also show cultural and religious observances" on the page, query `observances=1`), the same for every country, because the people who mark them live everywhere. The group fits the existing model with no schema change: a pick is still `{ id, image, daysBefore, daysAfter }` in the same `holidays` column, and `occurrenceSource` (packages/core/src/holiday-data.ts) answers observance ids from the tables, so the resolver, `nextOccurrence`, the scheduler tick and pick validation all see them. A country is still required, because `parseHolidaySettings` keeps picks only with a country.

- **Data:** `packages/core/src/observances.ts`, imported by subpath (`@blueyvatar/core/observances`), not through the barrel. One table per observance with its convention, the source URLs and the date they were read. Ids start with `obs-` so they never match a library id (library ids come from English names).
- **Only checked dates.** A year goes in only when its sources give it. A year outside a table returns nothing, so a pick then does nothing and the page lists it under picks with no date ahead.

| Observance | Convention | Years | Sources |
| --- | --- | --- | --- |
| Lunar New Year | First day of the first Chinese month, Hong Kong Observatory (Beijing time) | 2026 to 2035 | [HKO conversion tables](https://www.hko.gov.hk/en/gts/time/conversion1_text.htm) (one file per year) |
| Diwali | Lakshmi Puja day, New Delhi | 2026 to 2031 | [Drik Panchang](https://www.drikpanchang.com/diwali/diwali-puja-calendar.html?year=2026&geoname-id=1261481) and [timeanddate](https://www.timeanddate.com/holidays/india/diwali) agree |
| Eid al-Fitr | 1 Shawwal as observed in Saudi Arabia | 2026 only | [timeanddate](https://www.timeanddate.com/holidays/saudi-arabia/eid-al-fitr) and the Umm al-Qura calendar (Node `Intl`, ICU 78.2) agree |
| Eid al-Adha | 10 Dhu al-Hijjah, Saudi Arabia | 2026 to 2031 | [timeanddate](https://www.timeanddate.com/holidays/saudi-arabia/eid-al-adha) and the Umm al-Qura calendar (Node `Intl`, ICU 78.2) agree |

Left out, and why: Diwali 2032 to 2035 (no source serves those years); Eid al-Fitr 2027 to 2031 (timeanddate's tentative Saudi dates are one day after the Umm al-Qura calendar every year); Eid al-Fitr and Eid al-Adha 2032 to 2035 (only the calculated calendar). Node `Intl` gives Lunar New Year 2027-02-07 and 2030-02-02; the Observatory says 2027-02-06 and 2030-02-03, and the Observatory is used.

Some countries list these festivals themselves (Singapore and Malaysia have Chinese New Year, Deepavali and both Eids under their own names). Their entries and the observance entries can both show, sometimes a day apart (Singapore's Deepavali 2027 is 2027-10-28, the New Delhi date is 2027-10-29).

Yearly update: when a source publishes a new year, read it, add the date, update `checked`, and move the boundary tests in `observances.test.ts`. Owner: open each source once before relying on the tables (the plan on #218 asks a person to confirm each source).

The tables are dates we looked up, not copied from the date-holidays data, so the CC BY-SA terms below do not cover them.

## Australia
Australia comes from date-holidays like every other country, with all eight states and territories as regions. `packages/core/src/holiday-data.test.ts` pins it against the official [data.gov.au 2025 list](https://data.gov.au/data/dataset/b1bc6077-dadd-4f61-9f8c-002ab2cdff10) for every jurisdiction and against the 2026 lists of [NSW](https://www.nsw.gov.au/about-nsw/public-holidays) and [Queensland](https://www.qld.gov.au/recreation/travel/holidays/public). Every statewide day matches. Known differences, left as the library has them:
- Local days are missing: Northern Territory show days and the Brisbane-only Royal Queensland Show.
- With no region chosen, the library lists Easter Saturday and Easter Sunday as national, but they are not public holidays in every state (Tasmania has neither, Western Australia has only Easter Sunday). Pick a state for exact days.
- Tasmania's Easter Tuesday (public service only) is typed optional, so it shows as popular.
- Victoria's AFL Grand Final Friday is set each year by the government; the library computes it (2026-09-25). Not checked: the Victorian page refused scripted reads.
- Tasmania 2026: the library puts Boxing Day on Monday 2026-12-28 and lists nothing on Saturday 2026-12-26. Not checked: the Tasmanian page refused scripted reads.

## Overlap rules
When more than one pick applies on a local date: a holiday whose own span contains the date wins, then the closest span, then an upcoming holiday over one just past, then the pick that comes first in the list. Occurrences are read for the year before, the year of, and the year after, so a window can cross New Year. Code: `resolveHoliday`.

## Data source, license and attribution
Holiday data comes from the [`date-holidays`](https://github.com/commenthol/date-holidays) npm package, pinned to exactly 3.39.2 in `packages/core/package.json`. npm lists its license as `(ISC AND CC-BY-SA-4.0)`. From its LICENSE file (read at that version):

- The data in `holidays.yaml` "is available under CC BY-SA 4.0 ... as the data obtained relies on wikipedia articles. The required attribution can be found inside the file."
- All other code is Copyright (c) 2015 commenthol under ISC. The ISC notice must stay with copies of the code, which it does as the package ships its LICENSE.
- The LICENSE ends with a "CC BY-SA 3.0 Attributions" list of the Wikipedia pages used, and the README says the data in `holidays.json` and `data/countries/*.yaml` is CC BY-SA 3.0. The package therefore states 4.0 in LICENSE and package metadata and 3.0 in its README. We follow the LICENSE and the npm metadata (4.0), credit the source, and link both the LICENSE and the license text. Owner: if you want this settled, ask the library's author which version applies.

What we do about it:
- A visible credit and license line on the holidays page (`HolidayCredit.tsx`): library, author, ISC code, CC BY-SA 4.0 data, Wikipedia basis, and links to the library, its LICENSE (which carries the attribution list) and the license text.
- We show the library data unchanged and do not copy it into the repository, so no derivative data exists today. The observance tables are separate (see above). Any holiday data we change or add stays under the same CC BY-SA license, with a note in this file and an attribution next to it.
- Upgrading the library: bump the exact version, read its LICENSE again, and update this section and the credit line if the terms moved.

## Known gaps
- Region lists use the library's codes and English names.
- Holidays with no English name in the library show in the country's own language, and their id follows that name.
- No axe or 390 px page check yet, like the calendar page.
