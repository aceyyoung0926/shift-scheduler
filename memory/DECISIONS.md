# Decisions & Lessons

- 2026-11-28: Repo is public so GitHub Pages is free; therefore no personal data in repo or issues.
- 2026-11-28: Two test seams only: (A) application service layer with in-memory Repository + fake Clock + fake IdentityVerifier; (B) pure scheduling core.
- 2026-11-28: Cloud project is named HuminPharmacy (repo stays `shift-scheduler`). The account has a Vertex "express mode" project that hijacks Cloud Console navigation; workaround is to open console URLs with `?project=<GCP_PROJECT_ID>` instead of the project picker.
- 2026-11-28: "Publish app" stays disabled until Branding has home page, privacy-policy URL and authorized domain (`aceyyoung0926.github.io`). Privacy URL = `<PAGES_URL>privacy.html`.
- 2026-11-28: GAS build = esbuild IIFE bundle (`globalName: __app`) + appended top-level wrappers for doGet/doPost/setupSheets (Apps Script only sees top-level function declarations). `.clasp.json` is generated from `.env` and gitignored.
- 2026-11-28: Script is container-bound to the Sheet and uses scope `spreadsheets.currentonly` (least privilege), so no Sheet ID in code or script properties.
- 2026-11-28: Redeploy with `clasp update-deployment <GAS_DEPLOYMENT_ID>` (npm run deploy:gas) so the /exec URL baked into the PWA never changes. A new `create-deployment` would change the URL.
- 2026-11-28: Sheet headers are Chinese (manager edits the Sheet); code reads columns by header name and maps labels<->codes in `src/gas/schema.ts`. Data cells formatted as plain text so dates stay `YYYY-MM-DD`.
- 2026-11-28: Without `VITE_GAS_URL` the PWA runs the same app service in-browser over fictional demo data (useful for local dev).
- 2026-11-28: Don't `pkill -f` with a pattern that also appears in the same bash command line: it kills the tool's own shell (exit 144).
- 2026-11-28: Login uses OIDC implicit flow (`response_type=id_token`, scope `openid email`, full-page redirect, state+nonce checked client-side) on every platform instead of the GIS popup/button: one code path, works in iOS home-screen mode. Redirect URI = origin + BASE_URL, registered in the OAuth client.
- 2026-11-28: Sessions are stateless HMAC tokens; the allowlist (Rules 主管 email / Staff email + 離職日) is re-checked on every call, so removing someone revokes access immediately without a session store.
- 2026-11-28: All data actions go through doPost with a text/plain JSON body (simple CORS request, token never in a URL). doGet is a health check only.
- 2026-11-28: Adding an oauthScope to appsscript.json breaks the deployed web app until the owner re-authorizes by running any function in the editor. Plan scope changes with the user.
- 2026-11-28: GOOGLE_CLIENT_ID / ADMIN_EMAIL reach the GAS bundle via esbuild `define` from .env at build time; the PWA gets VITE_* from repo variables in CI (local dev falls back to .env; VITE_DEMO=1 forces demo).
- 2026-11-28: Manager's roster workbook layout: two blocks (early, late), each = date row of Excel serials (42 cols from K), weekday row, one row per person (name in column J), cells hold the one-char alias; block ends at "班別人數". Empty coloured cells = leave: grey (theme 0 darkened) = 指定休假, green (theme 7) = 年假, yellow (theme 8) = 特休 (confirmed by user). Right-hand BB..BP block and rows 43+ (next period's leave sheet) are ignored.
- 2026-11-28: Import runs in the browser (manager page): the workbook never leaves the device except as the parsed payload; server dry run is the preview. Excel files go to the session scratchpad, never into the repo.
- 2026-11-28: Allowed shifts per person were inferred from one period's roster; the manager should correct them in the Staff tab.
- 2026-11-28: A coloured cell on one shift's table while the person works the other shift that day = "not this shift" (ShiftUnavailability, Unavailable tab): hard constraint for that shift only, no leave allowance used (user confirmed). A coloured cell when the person is off all day = leave (assumption for the 6 one-table-only cases; revisit if the manager disagrees).
- 2026-11-28: Scheduler treats leave with status active/approved as blocking (pending does not block; it must be decided before scheduling). ShiftUnavailability blocks only its shift.
- 2026-11-28: Scheduler input carries Requirements (day type × shift × role × min/ideal) and rules as data; the Requirements/Rules tab adapters are still to be wired (plan numbers live only in test fixtures for now).
- 2026-11-28: Soft rules compared lexicographically (Score tuple, SCORE_ORDER), not with weights: a lower rule can never buy a worse higher rule. Weekend fairness = squared deviation from each person's availability-proportional share within the role (leave does not count against anyone).
- 2026-11-28: Week target = targetDaysPerWeek − 特休/年假 days that week, capped by available days and maxDaysPerWeek; 指定休假 does not lower the target. Whole weeks only.
- 2026-11-28: Local search keeps equal-score moves with p=0.5 to cross plateaus; count-preserving trade moves were needed for weekend/shift fairness because single-shift staff make plain moves infeasible. Results are reproducible per seed unless the time limit cuts a run short.
- 2026-11-28: `addDays`/`weekdayIndex` are memoized: date math dominated the inner loop (30 s → ~1.5 s).
- 2026-11-29: Manager confirmed: the early/late skew in the manual roster was not a preference; even early/late split (soft rule 6) is wanted. Also confirmed: 5 days a week (rule 3) outranks filling to the ideal headcount (rule 4); reaching each day's minimum is enough.
- 2026-11-29: Periods form a fixed 42-day cycle anchored at the earliest Periods row; registration targets the period after the current one. Times are Taipei 12:00 (rule 登記開放時間). Leave ids = period-staff-date-epochms; timestamps are UTC ISO to the second (shown in Taipei on screen).
- 2026-11-29: Daily caps count active + pending + approved leave of the same role. Cancelling a pending 7th day does not auto-promote anything.
- 2026-11-29: Leave writes go through one LeaveTx per request (read once, in-memory checks, batched addLeaves/updateLeaves/appendAudits). Per-row reads/writes made a 6-day batch ~20 s on Apps Script.
- 2026-11-29: Manager-registered leave is approved immediately and may exceed the daily cap; the manager may cancel any status at any time. Colleague cancels use the most recently opened window so post-deadline cancels say CLOSED.
- 2026-11-29: Leave calendar palette chosen by the manager (CSS variables in web/src/style.css): picks per type, cancel pick, own leave by type × status (registered / pending / approved). Pending uses the same colour as that type's pick; the label tells them apart. Over-quota picks red, full days #4b4b4b.
- 2026-11-29: Registration open/close is still computed from the clock (exact to the minute); the 10-minute trigger only moves Periods statuses and sends mail, so a late trigger never delays the real deadline.
- 2026-11-29: Notification idempotency = Notifications tab keyed per notice and recipient (`open:<period>:<staffId>`, `remind:…`, `close:<period>:manager`, `pending:<leaveId>`), written under the script lock after each successful send. Emails go one per recipient so addresses are never shared.
- 2026-11-29: Sending is gated by the Rules row 寄送 Email 通知 = 是 (CLAUDE.md "default to dry run"). Dry runs record nothing, so switching it on later sends what is still due (closing summary only within a day of the deadline).
- 2026-11-29: Draft = the Roster rows of a period whose status is not published (no separate draft tab). Colleague reads already filter on published, so publish is just a status change; post-publish edits write the same rows.
- 2026-11-29: Manual edits are per slot (replace / add / remove). originalStaffId keeps the person from before the first manual change; removals leave no row, only an AuditLog line. Warnings = checker violations that the edit added (before/after diff).
- 2026-11-29: autoSchedule runs the search outside LockService (up to 60 s) so leave registration is never blocked; only the write is locked. Re-running replaces manual edits (UI asks twice).
- 2026-11-29: Headcounts come from the Requirements tab merged over plan defaults (`src/app/requirements.ts`); a missing tab is fine.
- 2026-11-29: Publish emails reuse notify `deliver` (Notifications keys, quota, dry run). If the daily quota runs out, deferred publish mails are not retried automatically.
- 2026-11-29: UI rule from the user: every new screen starts scrolled to the top (phone, tablet, desktop). Exceptions by design: in-place edits (roster cell edits keep position, result in a sticky bottom bar) and the home week view pinning today.
- 2026-11-29: UI rules from the user: (1) header = outer buttons at the edges, the signed-in name sits just left of the right-hand button; (2) every pressable button has pure white text — text links became grey pills, chips grey, banners solid colours, leave-colour chips keep their pastel with a dark text shadow. Calendar day cells are data cells, not function buttons, and keep their palette colours. Watch `.panel .small` (note text) — it used to grey out `primary small` buttons; now `:not(button)`.
- 2026-11-29: Scroll rules (user clarified the real problem: on phones/tablets a sub-page opened on blank space at the bottom). Cause: the only scroll-to-top ran at the click, before the async page was drawn, and iOS drops it during momentum scrolling. Now `toTop()` runs after the new content is rendered and again on the next frame. Jump to top: opening a sub-page (after its data arrives), back to home, week/period switch, roster period switch, and when an action finishes and shows its result (auto-schedule, publish, leave register/cancel, approve/reject). Do not move: while an action runs, tapping/editing roster cells, picking days, pull-to-refresh.
- 2026-11-29: Special-day headcounts are computed in one place (`needOn`, src/scheduler/days.ts) and used by scheduler, review, local search and the grid. Each slot also has a cap: holidays and early-only days are capped at their minimum (plan "只排最少人數"), overtime days at 0 (only the pre-placed sign-ups); local search rejects adds above the cap so the week target cannot pad them.
- 2026-11-29: Overtime sign-ups are placed before the constructive pass so regular days are planned around them (they count toward week ≤6 and streak ≤6). Week target = min(target − paid leave, available regular days, week limit − overtime days signed up); overtime days are left out of weekDeviation.
- 2026-11-29: Overtime quota is one total per shift (SpecialDays 加班每班名額, default 3), any role. User: overtime days (初一、初二) have no minimum headcount and no pharmacist+assistant requirement, so they never produce gaps; sign-ups are fixed in the scheduler (local search and repair never remove them). No 只開晚班 kind (user withdrew it). One shift per person per overtime day; colleagues cannot take leave on an overtime day (nothing to take leave from); the manager still can. Manual roster edits on overtime / early-only late shifts are warnings (notSignedUp / shiftClosed), never blocks.
- 2026-11-29: The home week-swipe listener sits on #app, so it also fired on sub-pages: a sideways scroll of the manager's roster grid on a portrait phone replaced the page with the week view. Swipes, arrow keys and late week loads are ignored while a sub-page is open (`importing`).
- 2026-11-29: Offline roster data is cached by the app in localStorage (not by the service worker): API calls are text/plain POSTs to Apps Script, another origin, which the SW leaves alone. Cache entries are per account and cleared on logout (shared devices). Writes are never queued offline; they are refused with a clear message.
- 2026-11-29: Simulating offline in Chrome via the extension: override `window.fetch` to reject for script.google URLs, redefine `navigator.onLine`, dispatch the `offline`/`online` events. A real reload offline (SW shell) can only be checked on a device.
- 2026-11-29: Per-period stats (T12a) ride on the periodGrid answer (`stats` field), so the wide grid, the phone stats page and the manager draft page share one source and the offline cache. Viewer-independent except `isMe`. Week = Mon–Sun; week days include overtime days; red (`low`) = regular (non-overtime) days < target (rule 每週上班目標 − approved/active 特休/年假 that week, pending leave ignored); orange (`high`) = days ≥ 每週上班上限. Weekend = Sat/Sun via `countsAsWeekend` (no holidays, no overtime days); 國定假日 counts only kind `holiday` (not 只開早班). A day on both shifts counts once.
- 2026-11-29: The manager's workbook stats (sheet 循環班表) use COUNTA over the early (rows 4–17) and late (rows 23–36) tables: A–F weeks, G total, H early, I weekend (Sat/Sun columns). Their row 4/5 formulas have shifted week-5/6 ranges, but those rows are unused. Our stats match theirs exactly for 2026-11-30.

## T12b yearly stats
- Yearly stats count published periods only (drafts never), including published days later in the year; the page says "統計到 M/D".
- Killing the dev server with `pkill -f` / `pgrep -f` on a pattern kills the Bash call itself (exit 144): the pattern is in its own command line. List with `ps -eo pid,args | grep "[v]ite"` and kill by pid in a separate call.

## T13 print / PNG
- Print and PNG share one canvas picture (drawSheet over a pure layout model): what is printed is exactly what goes to LINE. Printing = an <img> of the canvas (scale 3 ≈ 300 dpi on A4) sized in mm to fit one landscape page with 1 mm spare, everything else hidden by `@media print`. No html2canvas / foreignObject (iOS taints the canvas).
- Paper follows the manager's workbook: alias characters in cells, leave only 休 (the paper is posted for everyone), no gap / manual marks.
- The PNG blob is built synchronously (toDataURL → Blob) so `navigator.share` still has the tap's user activation on iOS; share sheet only on coarse-pointer devices, desktop gets a plain download.
- Layout is height-limited on landscape paper; rows 18 px, font 13 px, day columns 29 px make the sheet ≈ landscape A4 shape (text ≈ 7.8 pt on A4).

## v2 design (2026-12-08)
- The v1 "manager" account is the 店長 (store manager); the 主管 is the owner (final approval, payroll). v2 renames UI/Rules 主管 → 店長 and adds a 主管 email row; old row name still accepted.
- payroll-calculator pulls from this Sheet (read-only); this app never reads or writes the payroll Sheet. Payroll-month locking and "changed after close" lists live in payroll-calculator; this app only stamps 主管最後核准時間 per form.
- Proof photos: owner's Drive private folder via `drive.file` (web app runs as the deployer, so only the owner re-authorizes); served through the API after auth; deleted after 5 years.
- Sick leave must never feed performance-review numbers (2026 勞工請假規則: ≤10 days/year no adverse treatment); attendance-bonus deduction is proportional (days ÷ 30 × bonus).

## V1 店長 / 主管 accounts (#28)
- `Viewer.isAdmin` = may open the 店長's pages (店長 or 主管); `Viewer.isOwner` = the 主管, read only. Server: read-only admin actions live in `adminViewActions` (requireAdmin); every other admin action requires `requireManager`. A new admin action is a write unless added to `adminViewActions` on purpose.
- Rules key resolution (`accountEmails`): if a 「店長 email」 row exists (even blank) the new scheme applies; otherwise 「主管 email」 is the v1 store-manager row and there is no 主管. So renaming the row is the switch; adding a 主管 before renaming would make that person the 店長.
- Stored PWA sessions hold a copy of the viewer for 30 days; the app re-reads `me` at start so renames / rights show without re-login.
- 2026-12-09: Staff ids stay s01–s12 (user confirmed). Employee numbers live only in payroll-calculator (Employees 「排班人員ID」 maps to the Staff id). Never rename a Staff id by hand: Roster, LeaveRequests (ids embed it), OvertimeSignups, Notifications keys and AuditLog all reference it; a rename needs a migration across every tab.

## V2 出勤異常申請 (#29)
- One reviewer at a time: a form's status says whom it waits for (managerPending / ownerPending). The 店長本人 is named by Rules 「店長本人（Staff id）」 (the 店長 account is not a Staff row); that person's forms go to the 主管, and only the 主管 may edit/void them once approved. Blank row = every form goes to the 店長.
- A returned form remembers who returned it (returnedBy) and goes back to that reviewer when resent; submittedAt keeps the first submission (overdue is judged once, at first submission).
- Overdue start = earliest of: shift start (late), departure (early), make-up start. Marked only, never refused.
- Late/early need a *published* roster shift that day; make-up time is allowed on any day. One live late (and one live early) form per person per day.
- 代填 by the 店長 = approved at once with proxy=true, except for the 店長本人 (goes to the 主管, still proxy).
- reviewActions map: callable by 店長 and 主管 (requireAdmin) because the service checks the per-form reviewer. Don't put a write there unless the service does that check.
- PWA sub-pages that add listeners beyond `click` must remove them on close (AbortController signal); otherwise a later page instance gets stale listeners that re-render the old page.

## V10 時段組 (#39)
- Time groups live as a 時段組 column at the end of Shifts and Staff (not new tabs), so setupSheets can append it to the live tabs. Lookup is per shift: a group that defines only one shift borrows the default group's other shift.
- setupSheets `ensure` now appends any header missing from an existing tab (at the right edge, text format). Code reads by header name, so column order does not matter.
- Shift titles (grid, print, PNG) come from the server (`ShiftGrid.times`), not from web constants, so they follow the Shifts tab. Only groups of people on that table are listed; the old cached grid without `times` shows the built-in default.

## V11 預存時數 (#40)
- The ledger is computed on read, never stored: a corrected punch (IMPORTRANGE) fixes history automatically. Only manual adjustments are rows.
- 補班 is a Roster row with source 補班, not a new tab: it shows on every roster view but `isRegular` filters it out of every count and rule check. New roster readers must decide whether to filter it.
- Punches tab is created without the text number format so IMPORTRANGE dates/times keep their types; the adapter also reads date-time text and day fractions.

## V3 請假單 (#30)
- Separate `LeaveForms` tab and `leaveForms.ts`, reusing `forms.ts` statuses. 店長 approval sets status 待主管核准 plus `managerApprovedAt`; "approved by the 店長" is `managerApprovedAt != null`, not a status. The 店長本人's own form is 待主管核准 with `managerApprovedAt` null (still withdrawable).
- Partial hours = one day only; multi-day = whole shifts only. Substitute is chosen per day.
- Undo for 取消請假: `rosterChanges` (JSON in the 班表變更 column) keeps the applicant's original Roster entry and the change time. A slot counts as hand-changed if any entry there has `modifiedAt` > change time, or the substitute entry is gone; such slots are skipped with a warning.
- Cancel works per day: only days whose first shift has not started. Cancelling some days splits the form (拆單): the original id keeps the remaining days (so V4/payroll keep referring to it), the cancelled days go to a new voided form `<id>-x<ms>` with `splitFrom`.
- The 主管 may act on the 店長's level of 請假單 (decide, 代填, cancel): leave-form 代填/cancel API actions live in reviewActions (requireAdmin), not adminActions. Banner for waiting forms stays 店長-only.
- 2026-12-09: LeavePayroll is a materialized tab rewritten by the app (not a formula) on every change of a 主管-approved 請假單; one row per form per month, columns 整班天數 / 時數 / 天數 so payroll never double-counts partial hours.
- 2026-12-09: Once the 店長 approved a 請假單 (roster changed), a 主管 return lets the applicant change only kind / reason / proof; days and substitutes are locked so the roster never needs re-syncing.

## V5 證明照片 (#32)
- Photos go to the owner's Drive through the Drive REST API (UrlFetchApp + ScriptApp.getOAuthToken), not DriveApp: scope `drive.file` only (DriveApp's documented scopes have historically demanded full `drive`). Folder created on first upload, id in script property PROOF_FOLDER_ID. Never shared; bytes go out only via doPost `proofPhoto` after the role check.
- One row per photo in the ProofPhotos tab; rows stay after deletion (deletedReason removed / expired). `hasProof` on the form is now derived from photos (the 有／無 field is gone, the request param is ignored); it stays true after photos expire.
- Open for photos: not yet approved by the 店長 (leave: managerApprovedAt null), or status returned (decision 42 lets the applicant change proof after a 主管 return). Upload photos *before* resubmitting: a resent form the 店長 already approved is locked again.
- 代填 forms are approved at once, so the 店長 / 主管 may attach photos for 30 minutes after filing (technical upload window in code, not a business rule).
- One photo per request (~1600 px JPEG ≈ 0.3–0.8 MB base64), submitted after the form so photos always belong to an existing form; a failed upload leaves the form saved and says to 補傳.
- Proof ids carry a per-form sequence number: the demo/test clock is fixed, so a timestamp alone collided.
- Retention purge (Rules 證明照片保存（年）, default 5, counted from upload) runs in the 10-minute runSchedule trigger; files are deleted for good (DELETE, not trash).
- 2026-12-10: Calling a Google REST API through UrlFetchApp needs that API enabled in the script's GCP project. The script uses the hidden *default* GCP project (not HuminPharmacy; enabling the API there did nothing), so the Drive advanced service is listed in appsscript.json `dependencies`: that enables the Drive API in the default project; no extra scope. Editor function `testProofStorage` checks save/read/delete in Drive. Unexpected errors are now logged by handleRequest (console.error → Apps Script executions) before the generic message.

## V6 form notices (2026-12-10)
- Form emails are sent at the event, from the API layer (`formNotices.ts` wraps the form actions), not derived later by runSchedule: a form's history (returned → resent → returned) is not recoverable from its current state. The form services stay mail-free.
- Notice keys carry the resulting status as well as updatedAt: with the frozen test clock (and, rarely, two actions in one second) an event keyed only by time collided with the next one.
- Dry run writes 通知（試跑） AuditLog lines (recipient name + subject, no email address) instead of nothing, so the live switch-off period can be checked in the Sheet.
- `formNotices.ts` ↔ `notify.ts` import each other (deliver / ownerDigest); functions only, esbuild bundles it fine.
- 2026-12-10 (V7): Stats count a 請假單 only at status approved (主管 final), not ownerPending. A partial-hours form counts its hours in the month of its single day; whole shifts count one day per date in range. 病假's under-10 mark always uses the whole calendar year. Pay / 全勤 fields are nulled on the server for anyone but the 主管 (not just hidden in the UI).
- 2026-12-10: `pkill -f` / `pgrep -f` with a plain pattern matches the Bash tool's own shell and kills it (exit 144). Use a bracket pattern like `[v]ite`.

## V8 表單列印 (2026-12-10)
- Sign-off record comes from the form's own fields (submittedAt, managerApprovedBy/At, ownerApprovedBy/At, decidedBy/At), not the AuditLog: no new repository read, and the final state is what a printed form must show. Return → resend history is not printed.
- Printing is HTML (not the T13 canvas picture) in #print-root with an A4 portrait @page; `bindFormPrint` adds its own click listener so the page handlers stay unchanged.
- To check print layouts with the Chrome extension, stub `window.print` (the dialog blocks the extension) and show #print-root with a temporary screen style.
- `npx vite` picks up GAS_URL from .env and talks to the live API; run the demo with `VITE_DEMO=1`.

## V9 主管不在 (2026-12-10)
- OwnerAway is rewritten whole on each change (replaceWhere, like LeavePayroll), and a delete removes the row: cross-sheet readers see only entries in effect, no status column to filter. The AuditLog keeps the history.
- One row per day (no multi-day entries); blank 開始 and 結束 = whole day. Overlaps on the same day are refused so a reader never has to merge spans.
- 主管-only actions get their own `ownerActions` map + `requireOwner`; `adminActions` (requireManager) refuse the 主管, and `adminViewActions` let the 店長 in, so neither fits.

## 2026-12-11: display names for 店長 / 主管
- People see names, code keeps titles. Substitution happens at the edges only (mail via namedMailer, pages via a DOM watcher), so server labels, error messages and stored values never change. Real names never go in code, tests or memory notes: they live in Rules 店長姓名 / 主管姓名.
- Pitfall: a name that contains a title (示範主管) made the DOM watcher loop (each rewrite re-triggered it). personalize() now skips existing names, and the watcher remembers what it wrote.
- 2026-12-11: Speed: Apps Script cannot keep memory between requests, so the read cache lives in one SheetRepository instance (one execution). Reads under the script lock must be fresh, so runExclusive clears the cache on entry; cached Row objects are shared and must never be mutated. Retry/backoff and write queues are not needed at this size (no 429s).
- 2026-12-11: The Apps Script executions page hides console output of web-app (doPost) runs made by other users and Cloud logs are off (default GCP project), so request timings go to the script cache and are read with the editor function showPerfLog.
- 2026-12-11: The 店長 account resolves to the Rules 店長本人 Staff row (staffId set, still isAdmin), replacing 'the 店長 uses 代填 for their own'. Their forms keep going straight to the 主管 (authorityFor).
- 2026-12-11: Measured on the live Sheet: one SpreadsheetApp tab read costs ~150–600 ms, so request time ≈ number of distinct tabs read.
- 2026-12-11: Cross-request cache = script cache with a generation per tab (not delete-on-write), because a request that read old values just before another's write would otherwise put them back. Writes and onEdit bump the generation; lock-held reads bypass the cache. Punches is excluded (IMPORTRANGE fires no edit event).
- 2026-12-11: Home week view: whenever this week is shown (not a background refresh), today's card is pinned under the header, also right after sign-in (user reversed the earlier 'sign-in opens at the top'). Sign-in / sign-out screens themselves still open at the top.
- 2026-12-11: Form notices go through an outbox (Script Properties, one key per mail) flushed by an every-minute trigger, so submits do not wait for MailApp. Properties rather than a Sheet tab: no lock and no Sheet write in the request. Trigger runtime ~0.5 s/min is well inside the consumer 90 min/day.

## #62 statutory leave types
- 全勤 protection is by kind (`NO_DEDUCT_KINDS`), not by the Rules row: a Rules default of 扣 on a protected kind is ignored, so a hand edit in the Sheet cannot break the law. Kind labels are exact strings payroll-calculator matches on; never rename them.
- 2026-12-12: Phone binding (#42): binding codes are generated server side from a RandomSource port (Apps Script: SHA-256 of two Utilities.getUuid, since there is no crypto.getRandomValues) with rejection sampling; only the SHA-256 is stored (own pure sha256Hex so Vitest and the demo match Apps Script). PhoneBindings is written cell by cell (狀態 / 處理人 / 處理時間 only) and kept out of the shared tab cache, because the punch-clock host appends to it. A request is named by 裝置編號 + 申請時間 (the contract has no id column). Who may act: authorityFor — 主管 for the 店長本人 only, 店長 for everyone else.

## 手機核准 (2026-12-14, punch-clock#40 contract)
- Two spreadsheets, so both Sheet directions use IMPORTRANGE (no new OAuth scope, the app still never opens another file): this app's `BindingRequests` = IMPORTRANGE of the host's tab (read only, in UNSHARED_TABS), the host's `BindingDecisions` = IMPORTRANGE of this app's own tab (append only, written as text). Alternative not taken: widen the scope to `spreadsheets` and `openById` the punch-clock file (needs owner re-auth).
- `requestedAt` must round-trip byte for byte (the host compares text), so a date-time cell is converted back with `toISOString()` (milliseconds kept), unlike `stamp()` used for PhoneBindings which cuts to seconds.
- Approver ids are Rules, not Staff columns: `手機核准人（Staff id，逗號分隔）` + `主管打卡 id` (the 主管 is not a Staff row). `Viewer.approverId` is set only for listed people and is what `decidedBy` carries. Rules mirror the host: first phone = any approver but not for themself, change = 主管 only. The host enforces again.
- Pinned banner: kind `approval`, rendered outside the banner list as a sticky button (the slot wrapper is `display: contents` so it sticks against #app, not the short list). Home page only, like the other banners.

## 2026-12-14 預排休 grid
- Caps follow the existing 店長 代登記: accepted and approved, never refused; the page shows red warnings (preLeaveWarnings, shared by page and tests). 6-day cap counts 指定休假 + 特休 together (owner decision 2026-12-14, plan §4.2 updated; countsTowardCap in leave.ts); 年假 uncounted, shown as +N. No monthly weekend-off rule exists in Rules/plan, so none is shown.
- 早班 only = Unavailable row for the late shift (and vice versa); refused for people who already work one shift. A cell holds one mark; changing it cancels the old one (audited). Locks are not reentrant on GAS, so preLeave builds LeaveTx itself inside its own runExclusive instead of using inLeaveTx.

## 2026-12-14 staff visibility cutoffs
- Two independent Rules cutoffs; forms and the 預存時數 ledger use the later one. Leave / 不排 markers before the leave cutoff are dropped from the roster (person shown as not on shift), chosen over showing a bare 休 because the owner wants the test leave hidden entirely. Time bank balance stays the whole ledger, only lines are cut. Trimmed period `startDate` for colleagues; staff-requested hidden things answer NOT_FOUND / INVALID_DATE.
- 2026-12-14: 預排休 grid layout: two stacked tables (早班 / 晚班) over the same cells instead of one scrolling grid. Fixed table layout + colgroup so 42 columns share the window width; no sticky header (it would need a scroll container); the only scroll container is `.pl-scroll`, effective only below ~1015 px. Chrome resize_window did not change the viewport in the maximised demo browser: widths were tested with same-origin iframes of the target size.
- 2026-12-14: 預排休 on an earlyOnly day: the late grid is closed in the UI and the server rejects lateOnly / overtimeLate (not a warning: unlike roster edits, nothing can be intended there). Whole-day leave stays allowed on all special days and keeps its existing rules. Overtime quota use is shown as n/quota per shift and may still be exceeded (red warning, as before).

- 2026-12-14: 預排休 加班 is no longer a cell kind. It is its own sign-up per shift (`PreLeavePerson.overtime[i] = {early, late}` ids; marks `overtimeEarly` / `overtimeLate` add, `clearOvertimeEarly` / `clearOvertimeLate` remove), so one person can hold 早班 and 晚班 overtime the same day and keeps their earlyOnly / lateOnly cell. Before: one cell per person/day (setting overtime silently replaced leave / only marks, and a second overtime replaced the first) and `allowedShifts` was checked (FORBIDDEN for a shift the person cannot work). Now refused only: whole-day leave the same day (both directions, nothing is replaced silently; message says to clear the other first), an early-only day's late shift, a non-overtime day, quota 0. Quota use only warns. Scheduler: `RosterState.blockers` skips shiftNotAllowed / shiftUnavailable for a signed-up overtime shift and allows two shifts a day when both were signed up (otherwise the auto-schedule would have dropped such sign-ups). The colleague-side `signupOvertime` (overtime.ts) is unchanged: still one shift per day and allowedShifts.

- 2026-12-14: Colleague-side overtime (`signupOvertime`, leave calendar) now matches 預排休: either shift or both of an overtime day (ALREADY only for the same shift twice), `allowedShifts` ignored (`OvertimeSlot.allowed` removed), each sign-up cancelled by its own id, calendar cell reads 加早 / 加晚 / 加早晚. Deliberately NOT relaxed for staff: a full shift is still refused (FULL; owner did not ask to change quota for staff), quota 0, non-overtime days (so 除夕 late), same-day leave (INVALID_INPUT; colleagues cannot register leave on overtime days anyway). New: `signupOvertime` checks `requireVisibleDate(..., 'leave')` like `dayOvertime`.

- Roster grid sizing is done in JS (`fitRosterGrid`, web/src/fitGrid.ts), not CSS vh/clamp: rows have two-line headers and mixed heights, so the helper binary-searches the row height against the measured table height. It skips work when (viewport, grid top, header height) are unchanged, otherwise the ResizeObserver on #app would loop with its own height change.
- 2026-12-14: Role split changed (owner decision). `requireScheduler` = 主管 only and guards `adminAutoSchedule` + `adminPublishRoster`; `requireManager` now = 店長 or 主管 (same as requireAdmin) and guards manual roster edit, import, leave approve / reject / register / cancel, 預存時數 adjust, 出勤異常 代填. 店長 loses exactly auto-schedule, re-run and publish. The 請假單 / 出勤異常 review levels (authorityFor, reviewerOf) are NOT changed: 主管 reviews the 店長本人's forms, 店長 colleagues'. 主管 may now 代填 出勤異常 (colleague list is no longer empty for the 主管). Banners: pending-leave and low 預存時數 banners go to both. Scheduled triggers (`runSchedule`, `flushOutbox`) never check roles and never schedule or publish, so they are untouched. Mails still go to the 店長 email only (pending-leave digest, registration-closed notice); the 主管 gets just the daily digest. Matrix: plan doc §權限矩陣.

## 模擬使用者 (2026-12-14)
- `actAs` is only a parameter; the security is that every request re-authenticates the real token and `resolveTarget` requires that person to be the 主管. A forged `actAs` from anyone else is FORBIDDEN on every action. Nesting is impossible by construction (the real person is always the token's owner; start/list actions refuse `actAs`).
- Audit: the repo is wrapped in a Proxy while acting so every `appendAudits` (including queued mail audits) gets actor "<real> 模擬 <target>" without touching each service. System-actor rows are left alone.
- Blocked while acting: phoneBindings, issueBindingCode, decidePhoneBinding, bindingApprovals, decideBindingApproval (proof of physical possession). No action in the app changes PINs/credentials.
- Acting is client state in sessionStorage (per tab); the stored sign-in copy is never overwritten with the target's viewer.
## 2026-12-14: manager-addressed mails also go to the 主管
- Recipients come from Rules `店長 email` + `主管 email` via `managerNoticeEmails` (auth.ts): lower-cased, blanks skipped, duplicates once. Batch notices (notify.ts) use one mail with a comma-joined To; form notices (formNotices.ts) send one mail per person, keyed `…:manager` / `…:owner`. The 試寄 test mail stays 店長-only. Publish notices go to staff, unchanged.

- 2026-12-14: Impersonation (模擬使用者) sends NO outward notification (owner decision). Enforced in `actingDeps` by replacing Mailer / MailOutbox / appendNotices, not per call site; new outward channels must be wrapped there too.
- 2026-12-14: Roster cell look lives only in web/src/rosterCell.ts (DOM grid and canvas sheet both read it). Print/export now show the kind of leave by colour (they used to print only 休); print is built per paper with rowHeightForPage so it fills the landscape page. Stats are never part of the print; they are image 2 of the download. File names: 班表|統計 - 班別(早班/晚班 if one shift else 全部) - start_end; document.title is set to the same during print so PDFs get that name.

## 2026-12-14: one leave palette (web/src/leavePalette.ts)
- Cause of "預排休格子變灰": since #84 a colleague's leave has `leaveType = null` (privacy: colleagues see only "休") → `unknown` → fill `#c3c8ce`, a flat grey with no text that looked like 不排此班. The 預排休 page itself was still blue. Fix = no grey for hidden kinds.
- Owner decision (via coordinator, 2026-12-14): 指定休假 (the 預排休 "休") is the MID-GREY `#b3b8bd`; 特休 yellow `#fff176` + diagonal hatch; 年假 green `#a5d6a7` + cross hatch; kind hidden from the viewer = pink `#f48fb1` + horizontal lines. 不排此班 / disabled is NOT leave: `#f4f5f7` + vertical lines (dark theme `#252a2f` + light lines), so it cannot be mistaken for the 指定休假 grey.
- leavePalette.ts is the only file with these hex values (tests/leavePalette.test.ts greps style.css and every web/src/*.ts for them). It exports the constants (canvas print / images) and generates CSS (`--leave-<kind>`, `.grid td.leave.lv-*`, `.hatch-*`, disabled look) installed by paletteBoot.ts as a `<style>` appended after style.css. Stage of an own leave (registered / pending / approved) is the label + a dashed outline, no longer another colour (the old `--mine-* / --approved-*` colours are gone).
- Demo seed now has every leave kind + 不排 markers in the current and next period (for screenshots).

## CI flake: scheduling tests timed out at 5s (2026-12-14)
- `tests/rosterAdmin.test.ts` "auto-schedule roles" calls `adminAutoSchedule` twice through the API, which runs the solver at default effort (the `FAST` options only reach direct `autoSchedule` calls). ~0.3-0.5s locally but >5s on a loaded CI runner, which failed the Pages deploy for #83-#85.
- Fix: `testTimeout: 30_000` in `vitest.config.ts` for the whole suite. Other API-level `adminAutoSchedule` callers (rosterAdmin, preLeave, impersonation, auth) are covered by the same global timeout.
