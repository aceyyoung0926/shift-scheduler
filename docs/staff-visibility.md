# Staff visibility cutoffs

Colleagues (anyone who is not the 店長 or the 主管) must not see data dated before two cutoffs kept in the Rules tab.
The 店長 and the 主管 see everything, as before. The rule is enforced in the Apps Script API (`src/app/visibility.ts`),
not in the PWA.

| Rules row | Default | Meaning |
|---|---|---|
| 員工可見班表起日 | 2027-01-11 | Roster days: week roster, period grid (and its stats, print), year stats, 預存時數 lines |
| 員工可見請假起日 | 2027-01-11 | 休假登記, 請假單, 出勤異常, and leave / 不排 markers shown in the roster |

`setupSheets` adds both rows with the default (existing rows are kept). A blank or unreadable value falls back to
`2027-01-11`; `2027/01/11` is accepted. The two are independent. For forms and the ledger that name both a day and
the shift worked that day (出勤異常 lookups, 預存時數) the **later** of the two applies.

## What a colleague gets

- **Week roster**: days before the roster cutoff come back with `hidden: true` and nobody listed (the PWA shows
  "這天的班表不開放查看"); `me.shifts` follows.
- **Period grid / stats / print**: a period wholly before the roster cutoff is not listed and asking for it by id is
  `NOT_FOUND`; a period that straddles it starts at the cutoff (its `startDate` is trimmed). Stats are computed from the
  visible days only.
- **主管不在**: neither roster nor leave data, so the cutoffs do not apply: the week roster tells the date and the time of
  every entry, also on `hidden` days. Never the note (`docs/owner-away.md`).
- **Leave in the roster**: when the roster cutoff is lower than the leave cutoff (e.g. 2027-01-01 and 2027-01-11) the
  days in between show who works. A person on leave (or 不排 a shift) those days is simply **not on shift**: no 休 /
  特 / 年 / × marker, no leave kind. Once the leave cutoff allows it the markers appear as they always did.
- **休假登記 / 加班報名**: day lookups before the leave cutoff are `INVALID_DATE`; the calendar leaves those days out.
- **請假單 / 出勤異常**: own lists, day lookups, submit, resubmit, withdraw and the proof photos (get / add / remove)
  only for forms dated from the later cutoff on. A form before it, asked by id, is `NOT_FOUND`; a date before it is
  `INVALID_DATE`. The home banner does not count returned old forms.
- **年度統計**: only visible roster days, leave days and forms are counted; years before the cutoff are not listed.
- **預存時數**: the balance is still the whole ledger, the listed lines start at the later cutoff.
- **Email**: no publish / open / reminder notice for a period wholly before its cutoff, and no form notice to a
  colleague about a form dated before the later cutoff (the 店長 and 主管 are still mailed).

- **Notices of what the 店長 / the 主管 changed** (home page, since 2026-12-25): only the person's own rows, only for days
  from the matching cutoff on, and shifts only while the period is published. Nothing about a draft is ever written.

## Tests

`tests/staffVisibility.test.ts` covers each staff-facing action, including asking for old dates, forms and photos by id.
The in-memory test repository defaults both rows to `2000-01-01` (no cutoff) so older tests keep their meaning.

## Changing the cutoffs later

Lower 員工可見班表起日 to `2027-01-01` to let colleagues see those ten roster days; keep 員工可見請假起日 at
`2027-01-11` so the earlier test leave stays hidden. Phones that already downloaded older data keep it in the
offline cache until they refresh (see PROGRESS).

## Periods whose roster is not published (2026-12-24)

With `upcoming=1` (sent by the PWA since 2026-12-24) `periodGrid` and `weekRoster` also answer colleagues for
unpublished periods: the calendar, special days, registered leave with its kind and 不排 marks. Without the
parameter the answer is the old one, so an old cached app keeps working. The 店長 / 主管 get the old answer either way.

The roster of such a period is never read (`src/app/upcoming.ts`): `counts` and `stats` are empty, people are listed from
the Staff tab only, `status` comes from the timetable, and 年假 placed by 補排年假 (`auto`) is left out because its days are
chosen from the draft. `tests/upcoming.test.ts` compares whole answers with and without a draft. Both cutoffs still apply.

Since 2026-12-25 each such day from the leave cutoff on also says whether the 藥師 and the 助理 leave places are taken
(`full`: yes / no per role). Leave waiting for approval counts, so a day can be full with nobody shown; the count, the
people and the kind are not sent with it. 年假 placed by 補排年假 is not counted.

## Kinds of leave (2026-12-25)

Colleagues see the kind of everybody's leave, 請假單 kinds included. The one place that decides is
`HIDDEN_FROM_COLLEAGUES` in `src/app/shownLeave.ts` (empty now): a kind listed there is sent as `null` = 「休」 only.

- `periodGrid` with `forms=1`: whole shifts off by a 請假單 that already changed the published roster are leave cells with
  that kind. Without the parameter (an app from before 2026-12-25) the cell stays empty as before.
- `weekRoster` with `upcoming=1`: published days carry `away` (leave + 休早班 / 休晚班).
- `dayRegistrations` / `registration`: the kind of each entry, and who chose 休早班 / 休晚班. 年假 placed by 補排年假 is not
  listed to others before the roster is out.
- Never sent: reason, note, proof, pay, reviewer, form id or state. Forms on unpublished days are not read at all.
  `tests/shownLeave.test.ts` compares whole answers.
- 額滿協調: the asked colleagues read the applicant's kind too, in the app and in the mail, by the same rule (`null` = no kind line).
