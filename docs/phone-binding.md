# Phone binding tabs (打卡手機, #42)

punch-clock lets each colleague punch with one approved personal phone. This app
issues the binding codes and records the approvals; the punch-clock host reads
and writes the two tabs below in the scheduling Sheet through the Sheets API.

## Flow

1. The 店長 opens 打卡手機, picks a colleague and taps 產生綁定碼. The code
   (`XXXX-XXXX`, 8 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`, no 0/O/1/I/L)
   is shown once and handed over in person. A new code for the same person
   replaces the old one.
2. The colleague types the code on the phone. The punch-clock host normalizes it
   (drop dashes and spaces, upper case), hashes it with SHA-256 (lower-case hex)
   and looks for a `BindingCodes` row with that 人員 + 綁定碼雜湊 whose 到期時間 is
   still in the future. On a match it appends a `PhoneBindings` row (狀態 待核准 or
   blank). The host must treat a code as used once it has appended a request with
   it (this app never marks codes used).
3. The 店長 approves or rejects the request on the same page. This app writes
   狀態 / 處理人 / 處理時間 into that row; the host polls them.

The 店長本人 (Rules `店長本人（Staff id）`) is the exception: the 主管 issues
their code and decides their phone; the 店長 cannot. Every issue / decision is
written to AuditLog (綁定碼發出, 手機綁定核准, 手機綁定退回). The code itself is
never stored or logged.

## BindingCodes (written by this app only)

| Column | Meaning |
|---|---|
| 人員 | Staff id. |
| 綁定碼雜湊 | SHA-256 (lower-case hex) of the 8 characters, upper case, no dash. |
| 發出者 | Email of the 店長 / 主管 who issued it. |
| 發出時間, 到期時間 | ISO 8601 UTC to the second (`2027-01-12T03:04:05Z`). Valid for Rules `綁定碼有效（分鐘）` (default 60). |

The app rewrites the tab on each issue and drops expired rows then. At most one
row per person.

## PhoneBindings (host appends rows; this app fills the decision)

| Column | Written by | Meaning |
|---|---|---|
| 裝置編號 | host | The host's device id. With 申請時間 it names one request. |
| 人員 | host | Staff id. |
| 狀態 | host, then app | 待核准 (or blank) → 核准 / 退回. |
| 申請時間 | host | Text, ideally ISO 8601 UTC. A date-time cell is read as ISO UTC. |
| 裝置說明 | host | Shown to the approver (e.g. `Android・Pixel 8`). |
| 處理人 | app | Email of who decided. |
| 處理時間 | app | ISO 8601 UTC. |

The app only ever writes those three cells of an existing row, so the host may
append rows at any time. Do not reorder or rename the columns. This tab is never
taken from the app's shared tab cache (the host's appends fire no edit event).
