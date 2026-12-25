# OwnerAway tab (主管不在)

The scheduling Sheet's `OwnerAway` tab lists the times the 主管 is out of the
pharmacy. Only the 主管's page in the scheduling app writes it (add, change,
delete; no approval). It has nothing to do with leave, stats or payroll.

Other apps (e.g. the planned 業務拜訪預約 app) read it cross-sheet, read-only,
the same way `payroll-calculator` reads `LeavePayroll`. The app rewrites the
whole tab on every change, sorted by date and time; do not edit it by hand and
do not rely on a row's position.

## Who sees it in the scheduling app

Since 2026-12-25 everybody (店長 and colleagues) sees the days and times on the home rosters: `weekRoster`
(`days[].ownerAway`) and `periodGrid` (`dates[].ownerAway`, `ownerAwayToday`), each a list of `{ from, to }`, both null =
the whole day. id, 備註 and 更新時間 are sent to the 主管's own page only (`awaySpansByDate` in `src/app/ownerAway.ts` is the
one way out). Not on the printed sheet, the downloaded image or the 排班 page.

A deleted entry is removed from the tab (no "deleted" status): a reader sees
only entries in effect now.

## One row per entry

| Column | Meaning |
|---|---|
| id | `away-<日期>-<n>`, stable while the entry exists (changing the date keeps the id). |
| 日期 | `YYYY-MM-DD` (Asia/Taipei). One entry never spans days: several days = several rows. |
| 開始, 結束 | `HH:MM` (Asia/Taipei), 開始 < 結束. **Both blank = the whole day.** |
| 備註 | Free text, may be blank (e.g. 拜訪廠商). |
| 更新時間 | ISO 8601 UTC (`2027-01-12T03:04:05Z`) of when the entry was added or last changed. |

Entries on the same day never overlap: a whole day is the only entry that day;
time spans may touch (09:00–12:00 and 12:00–15:00) but not cross.
