# 手機核准: deciding punch-clock phone requests here

The punch-clock host (punch-clock PR #40, `docs/approval-sync.md` there) writes each phone-binding
request to a `BindingRequests` tab and reads decisions back from a `BindingDecisions` tab. This app
shows the requests on the 手機核准 page and appends the decisions. The older codes-and-PhoneBindings
flow is described in `phone-binding.md`; this one is separate and does not touch those tabs.

The Sheet carries **no photo and no PIN**. The approver asks the person to read out the 4-digit
核對碼 and compares it with the one on the page; the photo stays on the host (`/approve`).

## Two spreadsheets, no new OAuth scope

The host's tabs live in the punch-clock spreadsheet. This app keeps `spreadsheets.currentonly`
and never opens another file, so both directions go through `IMPORTRANGE`, as `Punches` already does:

| Direction | Where it is written | How the other side sees it |
|---|---|---|
| requests: host → this app | host rewrites `BindingRequests` in the punch-clock spreadsheet | this app's own `BindingRequests` tab, `A2` = `=IMPORTRANGE("<punch-clock sheet url>", "BindingRequests!A2:J")` |
| decisions: this app → host | this app appends to its own `BindingDecisions` tab | the host's `BindingDecisions` tab, `A2` = `=IMPORTRANGE("<scheduler sheet url>", "BindingDecisions!A2:E")` |

Each `IMPORTRANGE` needs **Allow access** once. Imports refresh within a few minutes, so a decision
reaches the host a little after it is made. Until the host rewrites `BindingRequests`, the page
shows the request as 已送出 (a decision with the same `id` + `requestedAt` already exists), so it
cannot be decided twice from this side.

Columns (the host's contract, English headers):

* `BindingRequests` (read only here): `id, staffId, staffName, requestedAt, kind (first | change), device, checkCode, status (pending | approved | rejected | replaced), decidedBy, decidedAt`.
* `BindingDecisions` (append only, written as text): `id, requestedAt, decision (approved | rejected), decidedBy, decidedAt`.
  `requestedAt` is copied back **exactly** as the host wrote it (milliseconds included); the host
  ignores a row whose `requestedAt` differs, a request that is no longer pending, and a second
  decision (the first wins). `decidedBy` is the approver id below, never typed by the user.

## Who may decide

No new login: the same Google accounts as the rest of the app (Rules `店長 email` / `主管 email`).

* Rules `手機核准人（Staff id，逗號分隔）` lists the approver ids as the host knows them (for example the
  店長's Staff id and the 主管's id). Empty = nobody can decide, and the page and banner stay hidden.
* The 店長's approver id is their `店長本人（Staff id）`; the 主管 is not a Staff row, so Rules `主管打卡 id`
  holds the id the 主管 signs with. Both must be on the list to count.
* A **first phone**: any listed approver, except for their own phone.
* A **change of phone**: the 主管 only (the host allows only its owner id for this; the page does not
  offer the buttons to the 店長 and the server refuses).
* Everyone else, and listed people on someone else's request they may not decide, get FORBIDDEN.
  The host checks its own lists again, so a wrong id can only ever be one of its approvers.

Every decision is written to AuditLog (`手機核准` / `手機退回`).

## Page and banner

* Footer button 手機核准 (only for listed approvers): pending requests oldest first with name,
  first-or-change, request time, device summary and 核對碼, and 核准 / 退回 with a confirm tap;
  below it the recently decided ones.
* A banner 「有 N 筆打卡手機待核准」 is pinned (sticky) at the top of the home page while N > 0, where
  N counts the requests that approver can decide now. Tapping the whole banner opens the 手機核准 page (a real button: keyboard and screen-reader accessible, ≥44px tall).

## To go live (owner)

1. Merge, then `npm run deploy:gas` (no new OAuth scope, no re-authorisation) and Pages deploys on merge.
2. Run `setupSheets`: creates the `BindingRequests` (headers only) and `BindingDecisions` tabs and adds
   the two Rules rows. Fill the two rules.
3. In this spreadsheet put the `IMPORTRANGE` formula in `BindingRequests!A2`; in the punch-clock
   spreadsheet put the other one in `BindingDecisions!A2` (the host creates that tab with a header
   if it is missing; keep row 1). Click Allow access on both.
4. Try it with one test request before relying on it.
