# LeavePayroll tab (for payroll-calculator)

The scheduling Sheet's `LeavePayroll` tab lists every 請假單 the 主管 has approved
(status 已核准). The scheduling app rewrites the whole tab whenever such a form is
approved, changed or cancelled; nobody edits it by hand. `payroll-calculator`
reads it cross-sheet (read-only), the same way it reads the other tabs.

Not included: forms still waiting (待店長核准 / 待主管核准), returned, rejected,
withdrawn or voided (取消請假) forms. 休假登記 (指定休假 / 特休 / 年假) is not here
either; it lives in `LeaveRequests`.

## One row per form per calendar month

A form whose days fall in two months gives two rows, one per month, so each
month's payroll reads only its own rows. Join to `Employees` by 排班人員ID.

| Column | Meaning |
|---|---|
| 請假單id | Form id (`LeaveForms` tab). Same id on both rows of a split month. A form cut by 拆單 keeps its id; the days taken off live in a new voided form and never appear here. |
| 排班人員ID | Staff id (`Staff` tab `id`) = `Employees` 排班人員ID. |
| 月份 | `YYYY-MM` of the days on this row. |
| 假別 | 公差 / 公假 / 事假 / 病假 / 喪假 / 婚假 / 產假 / 補休 / 特休 / 家庭照顧假 / 生理假 / 公傷病假 / 產檢假 / 陪產檢及陪產假 / 安胎休養 / 其他 (as finally set by the 主管; exact strings, payroll-calculator compares them). |
| 開始日, 結束日 | First and last leave day within the month (`YYYY-MM-DD`). Days may not be contiguous (only days with a scheduled shift). |
| 請假開始, 請假結束 | Partial hours only (`HH:MM`); blank for whole shifts. |
| 整班天數 | Whole-shift days in the month (each shift day = 1, early or late alike). 0 for partial hours. |
| 時數 | Partial hours (whole hours). 0 for whole shifts. |
| 天數 | 整班天數 + 時數 ÷ Rules 請假一天（小時） (8), rounded to 3 decimals. Use either 天數 alone, or 整班天數 and 時數 separately: never add 時數 to 天數. |
| 工資給付 | 發給 / 折半 / 不給. |
| 全勤 | 扣 / 不扣. 扣 = deduct the attendance bonus pro rata: bonus × 天數 ÷ 30 (plan §10 point 9). |
| 主管最後核准時間 | ISO 8601 UTC (`2027-01-12T03:04:05Z`) of the 主管's approval or latest change. After a month is settled, rows of that month with a later time were approved or changed since (plan §10 point 20). |

Defaults for 工資給付 / 全勤 come from Rules rows `請假預設：<假別>` (e.g. `不給・扣`);
the 主管 may override them per form. 其他 has no default.

## 假別 that never cost the attendance bonus

By law (勞工請假規則第 9 條, in force 2026-01-01; 性別平等工作法第 21 條) these never
deduct 全勤: 婚假、喪假、公傷病假、公假、公差、特休、補休、家庭照顧假、生理假、產假、
產檢假、陪產檢及陪產假、安胎休養. Their 全勤 is always 不扣: the 主管's 扣 chip is locked
and the server refuses it, and a Rules default that says 扣 is ignored. 工資給付 may still
be changed.

| 假別 | Rules default | Note |
|---|---|---|
| 家庭照顧假 | 不給・不扣 | May be taken by the hour (勞工請假規則第 7 條第 2 項); counts toward 事假's 14 days; at most 7 days a year (性平法第 20 條). |
| 生理假 | 折半・不扣 | 1 day a month (性平法第 14 條). |
| 公傷病假 | 發給・不扣 | |
| 產檢假 | 發給・不扣 | 7 days. |
| 陪產檢及陪產假 | 發給・不扣 | 14 days. |
| 安胎休養 | 折半・不扣 | |

The day limits are not enforced by the app; the 主管 checks them.
