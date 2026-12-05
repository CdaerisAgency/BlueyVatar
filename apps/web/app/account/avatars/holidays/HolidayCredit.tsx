/**
 * The credit and license line the holiday data requires (issue #220). The data in the date-holidays library is
 * CC BY-SA 4.0 (its LICENSE) and relies on Wikipedia articles, which its country files credit one by one.
 * Keep this text in step with docs/holidays-v2.md.
 */
export function HolidayCredit() {
  return (
    <p id="holiday-credit">
      Holiday dates come from the <a href="https://github.com/commenthol/date-holidays">date-holidays</a> library by commenthol (code under the ISC license). Its holiday data is available under{' '}
      <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a> because it relies on Wikipedia articles, and its{' '}
      <a href="https://github.com/commenthol/date-holidays/blob/master/LICENSE">LICENSE</a> and country files credit each source. BlueyVatar shows the data unchanged. Any holiday data we change stays under the same license. Dates for Lunar New Year, Diwali and the two Eids come from our own table, checked against the{' '}
      <a href="https://www.hko.gov.hk/en/gts/time/conversion1_text.htm">Hong Kong Observatory</a>, Drik Panchang and timeanddate.com.
    </p>
  )
}
