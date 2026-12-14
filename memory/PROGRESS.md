# Progress

## Current status (updated 2026-11-29) — read this first
- Closed: T0 #2, T1 #3, T2 #4, T3 #5, T8 #10, T9 #11, T4 #6, T5 #7, T6 #8. Live at the Pages URL (see .env) with Google login.
- Private Sheet holds the real staff list (12) and the imported 2026-11-30 period. Rules tab holds business rules (seeded by setupSheets).
- **T7 #9 closed** (offline cache, phone-verified). **T12a #14 closed** (per-period stats, matches the manager's Excel). Period 2026-11-30 is published again with the manual roster.
- **T11 #13 deployed** (GAS @12, PR #18 merged, Pages deployed, Requirements tab created by setupSheets). #13 reopened until the real-device run (auto-schedule → publish on a phone, period 2027-01-11). Then T10 #12 special days, T7 offline, T12–T14.
- v2: V3 #30 + V4 #31 live (PRs #46, #47 merged, GAS @22, setupSheets run 2026-12-09). Next: payroll-calculator#9 reads LeavePayroll; V5 #32 / V6 #33 / V7 #34 / V8 #35.
- **V6–V9 live** (2026-12-10): PRs #49–#52 merged to main, GAS @27, Pages deployed, setupSheets run (created OwnerAway; added Rules 主管摘要時間, 主管姓名). Waiting on the user: fill Rules 主管姓名; real print preview (#35); check 主管不在 page as 主管 (#36); then close #33–#36. Next tickets: #45 / #42 triage, 主管不在 roster display (not yet written).
- **V9 #36 built** (2026-12-10, branch `v9-owner-away`, PR based on `v8-form-print` / #51): 主管不在 page + OwnerAway tab; see dated entry. Next: the 主管不在 display on the roster (separate ticket, not yet written), #42 / #45 triage.
- **V8 #35 built** (2026-12-10, branch `v8-form-print`, PR based on `v7-form-stats` / #50): single + batch print of 請假單 / 出勤異常; see dated entry. Next: V9 #36. Needs a real browser print preview by the user after deploy.
- **V7 #34 built** (2026-12-10, branch `v7-form-stats`, PR based on `v6-form-notices` / #49): month switch + 請假 / 出勤異常 tabs on the year stats page; see dated entry. Next: V8 #35 / V9 #36.
- **V6 #33 built** (2026-12-10, branch `v6-form-notices`): form emails + 主管每日摘要; see dated entry. Next after it: V7 #34 / V8 #35.
- **V5 #32 closed** (2026-12-10): proof photos live (GAS @26). Real-device upload and 店長 approval verified. Drive needed the Drive advanced service in appsscript.json (default GCP project). Next: V6 #33 通知 / V7 #34 / V8 #35; payroll-calculator#9 reads LeavePayroll.
- Email: runSchedule trigger installed (every 10 min); Rules 寄送 Email 通知 = 否 (dry run). Before real registration: revert the temporary test settings, fill staff emails, then set it to 是. Deadline for leave registration live: 2027-01-18 12:00. After that: T11 #13 (preview/adjust/publish, by 2027-02-08), T10 #12 special days, T7 offline, T12–T14.
- **TEMPORARY test settings still on** (user asked to keep them for now): Rules 登記開放（期別第幾天）= -2 (normal 7), 每日休假上限：助理平日 = 1 (normal 2), Staff s07 email = a second test account (normally blank; since 2026-12-09 that account belongs to s10, so s07 must be blank). Test leave rows exist for period 2027-01-11 (statuses vary). Revert + clean up when the user says so, before real registration opens.
- Not yet covered by the scheduler: special days (T10), Requirements tab (headcounts still plan constants in tests/scheduler/fixtures.ts).
- Deploy: `npm run deploy:gas` (keeps the /exec URL); Pages deploys on push to main. Adding an oauthScope needs the owner to re-authorize in the Apps Script editor.

## 2026-12-14 (one leave palette)
- Branch `leave-palette` (PR open, web only, not deployed): `web/src/leavePalette.ts` = the single palette (指定休假 mid-grey, 特休 yellow, 年假 green, hidden kind pink; 不排此班 very light + vertical lines, dark twin). Used by 預排休 (both grids, legend, menu), 排班 + six-week grids, leave-registration calendar + chips, manager leave page (calendar, tally headers, 代登記 colour), print and exported images, all legends. Cause of the grey: colleagues' leave kind is hidden → `unknown` was `#c3c8ce`. `npm run check` green (518 tests). To go live: Pages deploy only.
## 2026-12-14 (roster cells unified; print = roster only; two-image export)
- Branch `aceyyoung0926/roster-print-image-export` (PR open, web only, not deployed): `web/src/rosterCell.ts` is the one cell vocabulary for the six-week grid, manager 排班 grid, print and exported images: working = the 單字代稱 (Staff sheet) else first char of name; leave = NO text, background = 預排休's --pick-* colours + hatch (指定休假 solid blue, 特休 yellow diagonal, 年假 green cross; unknown kind grey); 不排此班 = light grey, no ×; 補班 = purple ring (everywhere), 手動調整 = red ring (manager grid only). Legend with swatches derived from the grid. Print = roster only, rows stretched to fill A4/A3 landscape; image download = 2 files `班表-<班別>-<start>_<end>.png` + `統計-…png` (one share sheet on phones, sequential downloads 500 ms apart elsewhere). Week cards (phone list of names) and the leave calendar were left unchanged. `npm run check` green (510 tests).
## 2026-12-14 (模擬中不寄任何通知)
- Branch `aceyyoung0926/impersonation-block-actions-followup` (PR open, not deployed): while acting, `actingDeps` (src/app/impersonation.ts) swaps the Mailer, MailOutbox and `appendNotices` so nothing goes out: mails (direct or queued) are dropped, each one written to AuditLog as 「通知已抑制（模擬中）」 (target = recipient, actor = real 模擬 target); notice keys are not recorded so the real event later still mails; flushOutbox has nothing to send. Only email exists as an outward channel today (no LINE / Telegram code); any new channel must be added to `actingDeps`. Banner says 「模擬中不會寄出通知」. Tests: tests/impersonationNotices.test.ts. To go live: Pages deploy + `npm run deploy:gas`.

## 2026-12-14 (模擬使用者 / view-as)
- Branch `owner-impersonation` (PR open, not deployed): the 主管 can act as the 店長 or any active colleague. Server: per-request `actAs` param, honoured only when the REAL session (HMAC token, allowlist re-checked) is the 主管; handler then sees only the target's Viewer (`src/app/impersonation.ts`, hooked in `handleRequest`). AuditLog actor = "<real email> 模擬 <target email>" for every write (repo proxy + outbox audit); `startActingAs` / `endActingAs` write start/end lines. Refused while acting: phone binding / 手機核准 actions, nesting, targeting the 主管 / ended staff / Staff on Rules 「禁止模擬（Staff id，逗號分隔）」. Web: footer button 模擬使用者 (主管 only) → picker by Staff id; red fixed bar 「正在以 X 身分操作 / 返回我的身分」 on every screen; state in sessionStorage (per tab), cleared on logout. Mail side effects are the normal ones of the action (reviewers / applicant get what they would get). Tests: tests/impersonation.test.ts. Not looked at in a real browser. To go live: Pages deploy + `npm run deploy:gas` (no new scope / tab).
## 2026-12-14 (roster grids fit one screen)
- Branch `aceyyoung0926/large-roster-grid-layout` (PR open, web only): `web/src/fitGrid.ts` (shared, pure parts tested in tests/fitGrid.test.ts) sizes the six-week grid (wide main view) and the manager 排班 page grid to the window via CSS vars `--fit-row/--fit-font/--fit-hfont/--fit-col` on `.grid-wrap.fit`. Tier 1: whole grid fits from where it starts at scroll 0; tier 2: fits under the sticky title bar (scroll-margin set); else natural size + scroll (phones, small windows). Rows 19–30 px, text ≥ 11 px (date headers down to 10 px), touch screens min row 24. Re-fits on resize and when content above the grid changes (ResizeObserver on #app).
- Manager 排班 page: grid now sits right under the status panel; 缺口 / 違規 / 列印 / 統計 moved below it.
- Measured in headless Chrome (demo): 1536x864 main (as 主管 with 2 banners) bottom 849, manager page bottom 827, no sideways scroll; 1920x1080 natural 26–29 px rows; 1280x720 / 1024x600 fall back to scroll; phone portrait (week cards) and landscape phone unchanged. 預排休 untouched. Stats / year-stats / list tables are not roster grids and were not changed.
## 2026-12-14 (主管 also gets the manager-addressed mails)
- Branch `owner-gets-manager-mails` (PR open, not deployed): pending-leave digest + registration-closed notice go to one To `店長,主管` (Rules `店長 email` + `主管 email`; blank skipped, same address once); 請假單 / 出勤異常 待審核 mails go to both, one mail each. 試寄 stays 店長-only. 寄送 Email 通知 ≠ 是 still sends nothing (tests). 469 tests, `npm run check` green. To go live: `npm run deploy:gas` only; fill Rules `主管 email`.

## 2026-12-14 (role matrix: 主管 schedules + publishes, 店長 does not)
- Branch `role-permissions-update` (PR open, not deployed): auto-schedule / re-run / publish = 主管 only; manual edit, import, leave, 預排休, 預存時數, 出勤異常代填 = 店長 and 主管. Roster page: 店長 sees no 自動排班 / 發佈 buttons (a hint line instead), 主管 sees both and can edit cells; 主管 leave page / 預存時數 no longer read-only. Matrix in plan doc §權限矩陣. `npm run check` green. To go live: Pages deploy + `npm run deploy:gas` (no new scope / tab).

## 2026-12-14 (主管 may auto-schedule)
- Branch `owner-auto-schedule` (PR open, not deployed): `adminAutoSchedule` moved to `schedulerActions` (`requireScheduler` = 店長 or 主管). 主管 still refused: publish, manual roster edit, leave approve/register. Roster page shows 自動排班 to the 主管, hides 發佈. `npm run check` green (461 tests). To go live: Pages deploy + `npm run deploy:gas`.

## 2026-12-14 (預排休 header highlight)
- Follow-up (branch `highlight-clear-outside`): any use of a cell (tap, double tap, long press, menu, keyboard, click on a locked cell) OUTSIDE the lit row/column clears the highlight, in addition to the cell's own action; inside keeps it; blank page click outside the grid also clears. `highlightAfterCellUse` in preLeaveFace.ts. Not looked at in a real browser.
- Tapping a name (row header) or a date (column header) on 預排休 highlights that row / column in BOTH grids (amber tint + outline on the headers); tap again clears, another header replaces; one highlight at a time, kept across redraws, cleared on period change. Header taps never reach the cell gesture handlers. Helpers `toggleHighlight` / `rowLit` / `colLit` in preLeaveFace.ts; not looked at in a real browser.

## 2026-12-14 (staff self-service overtime: both shifts)
- Branch `staff-self-service-overtime` (PR open, not deployed): colleagues may sign up for 早班, 晚班 or both on 加班日, ignoring 可上班別; each cancelled separately; calendar cell shows own shifts. Staff quota still refuses when full (unchanged). Visibility cutoff now enforced in `signupOvertime`. 456 tests, `npm run check` green; not looked at in a real browser. To go live: merge, Pages deploy + `npm run deploy:gas`.

## 2026-12-14 (預排休: 加班 without shift limits)
- Branch `overtime-no-shift-limit` (PR open, not deployed): 加班 on 加班日 has no early/late restriction in 預排休: any person, 早班 grid, 晚班 grid or both the same day, ignoring 可上班別 and earlyOnly/lateOnly marks; each grid shows and removes its own (tap on 加 = remove that grid's overtime; menu item toggles; 清除加班 / 清除標記 buttons). Still refused: whole-day leave the same day (both ways), 除夕 late shift, non-overtime day, quota 0; quota only warns. Auto-schedule now places such sign-ups (state.ts). Data model + before/after in DECISIONS.md. `npm run check` green (453 tests), build ok; not looked at in a real browser.
- Same PR: pressing 早班 / 晚班 / 全部 scrolls so the grid's top (week + date header) sits directly under the sticky title bar (`alignGrid` in preLeavePage.ts; help text and summaries scroll away, not collapsed). Measured in the demo at 1280x543: grid top = header bottom for all three buttons; 1536x864 / 1920 not measured (same code path, fit() unchanged).
- Same PR: header label of an overtime day = 說明 without a leading 春節 when it ends in 初一…初十 (春節初一 → 初一, no 加班 suffix), else 加班日 (`specialLabel`, preLeaveFace.ts); 除夕 unchanged.
- To go live: merge, Pages deploy + `npm run deploy:gas` (server rule changed).

## 2026-12-14 (預排休: special days)
- Branch `special-days-pre-leave`: already existed before: day header colour + tooltip, 加班 menu item (any grid, overtime days only), quota warning. Added: 除夕 (earlyOnly) → every 晚班-grid cell for that date is locked (greyed 🔒, tooltip 除夕只開早班, taps / double tap / long press / menu / keyboard do nothing; a whole-day leave already there stays visible); `adminSetPreLeave` refuses `lateOnly` and `overtimeLate` on an earlyOnly day (FORBIDDEN, `src/app/preLeave.ts`), whole-day leave and earlyOnly stay allowed. Header row with a vertical label (除夕 / 加班日 / 國定假日), a 特殊日期 summary line (date, note, rule, quota) above the grids, a 加班報名 n/quota footer row per grid on overtime days, and the menu item reads 加班 n/quota. Helpers `closedReason` / `specialLabel` / `overtimeTaken` in `web/src/preLeaveFace.ts`. Auto-schedule unchanged (overtime days only get the sign-ups; test already in preLeave.test.ts). 448 tests, build ok; not looked at in a real browser.
- To go live: merge + Pages deploy + `npm run deploy:gas` (server rejection is in GAS).

## 2026-12-14 (預排休 班別切換)
- Branch `pre-leave-shift-filter`: title-bar buttons 早班 / 晚班 / 全部 (default 全部 = stacked). 早班 or 晚班 shows only that grid, stretched to the window's bottom (`fit()` in `web/src/preLeavePage.ts` sets the table height; rows share it, so cells grow; never below natural height). Choice kept in `localStorage` key `preLeave.gridMode` (`parseGridMode` in `preLeaveFace.ts`). Editing, counts, whole-day leave unchanged. Web only; not measured at 1536x864 / 1920 in a real browser yet.

## 2026-12-14 (預排休 two stacked grids, no scrollbars)
- Branch `rework-manager-pre-leave`: owner decisions 2026-12-14. 預排休 page = two stacked grids (早班 above, 晚班 below), same people and dates, each fully operable. 休/特休/年假 are whole-day: one underlying leave, shown in both grids. Menu 晚班 = only late (stored 不排 early): × in the early grid, 晚 in the late grid; 早班 mirrors. 加班 is stored for the shift of the grid it is chosen in (overtime day + person can work it), shown only there. Same gestures; counts of people off per role under each grid (red over cap); per-person totals by the name. Pure helpers in `web/src/preLeaveFace.ts` (tests/preLeaveFace.test.ts).
- Layout: `table-layout: fixed; width: 100%` with `<colgroup>`, cells sized to the viewport; no max-height, no inner vertical scroll; only the ordinary page scroll. One `.pl-scroll` (around BOTH grids) scrolls sideways only when the window is narrower than name column + 42 × 1.35rem (≈ <1015 px; phones 2.3rem columns). Measured in the demo at 1280 / 1366 / 1440 / 1536x864 / 1920 / 1100: no scrollbar except the page's; 390 px: the single `.pl-scroll`.
- To go live: merge + Pages deploy (web only; no GAS change).

## 2026-12-14 (預排休: 主管 edits too)
- Branch `pre-leave-owner-edit`: `adminSetPreLeave` moved from the 店長-only map to the admin map (店長 and 主管 both; audit actor = signed-in email), every other 主管 restriction unchanged. Roles: 店長 = Rules 店長 email, 主管 = Rules 主管 email (`resolveViewer`, both `isAdmin`; `isOwner` only marks the 主管). 預排休 button on the home screen (week + wide grid) for both roles, and on the 排班 and 休假管理 pages. 431 tests.
- To go live: merge, `npm run deploy:gas` + Pages deploy (no new tab or scope).

## 2026-12-14 (預排休 entry page)
- Branch `pre-leave-entry`: 店長-only 預排休 grid (`src/app/preLeave.ts`, `web/src/preLeavePage.ts`, footer button 預排休, API `adminPreLeave` (店長 + 主管 read) / `adminSetPreLeave` (店長 only)). One cell = one mark: 休/特休/年假 (LeaveRequests via LeaveTx.register byManager: approved, past full days and the 6-day cap, audit 店長代登記), 早班/晚班 only (Unavailable: the other shift), 加班 (OvertimeSignups, only SpecialDays 加班日). Works before registration opens (period picker; byManager bypasses the window). Published period = read only. Warnings (daily cap, 6-day cap = 指定休假 + 特休, 年假 uncounted, overtime places) are red on the page, never refused. Tap = 休 / clear, double tap / long press / right click / Shift+Enter = menu. 409 tests; checked in the demo.
- To go live: merge, `npm run deploy:gas` (no new tab, no new scope), Pages deploys on push. Unverified: touch gestures on a real phone, GAS latency per tap (optimistic UI, queued writes).

## 2026-12-14 (staff visibility cutoffs)
- Branch `staff-visibility-cutoff`: Rules 員工可見班表起日 / 員工可見請假起日 (default 2027-01-11), `src/app/visibility.ts`, enforced server-side for non-admin viewers in week roster, period grid + stats, year stats, 休假登記, overtime day list, 請假單, 出勤異常, proofs, 預存時數 lines, banners and mails. Docs: docs/staff-visibility.md + plan §7. 406 tests. In-memory test repo defaults both to 2000-01-01.
- To go live: merge, `npm run deploy:gas`, run setupSheets (adds the two Rules rows). Phones keep old data in the offline cache until they refresh; not verified on real devices.

## 2026-12-14 (手機核准 for punch-clock#40)
- Branch `phone-approval`: manager-side 手機核准 page (`web/src/bindingApprovalPage.ts`, `src/app/bindingApproval.ts`), tabs BindingRequests (IMPORTRANGE, read only) / BindingDecisions (append only), Rules 手機核准人 + 主管打卡 id, `Viewer.approverId`, pinned banner kind `approval`. Contract in `docs/binding-approval.md`. 387 tests; demo seed has 4 requests (demo accounts: 店長 and 主管 see different buttons).
- To go live: merge, `npm run deploy:gas`, setupSheets (creates both tabs + 2 Rules rows), fill the two Rules, put the two IMPORTRANGE formulas (A2 of each side) and click Allow access. Not run against a real Sheet or the real host: unverified end to end (IMPORTRANGE latency, host applying the rows).
- The older codes flow (#42, PhoneBindings) is retired by punch-clock#35; removing it here is a separate cleanup.

## 2026-12-12 (#42: 打卡手機 binding codes and approvals)
- Branch `phone-binding`: `src/app/phoneBinding.ts` (issueBindingCode, getPhoneBindings, decidePhoneBinding), new tabs BindingCodes / PhoneBindings (contract in `docs/phone-binding.md`), Rules 綁定碼有效（分鐘） = 60. PWA: 管理功能 button 打卡手機 (店長 and 主管) → `web/src/phoneBindingPage.ts`; demo seed has 3 requests. 368 tests with #62; demo checked as 店長 (issue, approve).
- To go live: merge, `npm run deploy:gas`, run setupSheets (creates the two tabs + Rules row). No new OAuth scope. punch-clock's sync ticket must follow docs/phone-binding.md (host marks a code used itself).
- Stacked on PR #63 (#62, statutory leave kinds): merge #63 first.

## 2026-12-12 (#62: statutory leave types)
- Branch `statutory-leave-kinds`: 請假單 kinds 家庭照顧假 (familyCare) / 生理假 (menstrual) / 公傷病假 (occupational) / 產檢假 (prenatal) / 陪產檢及陪產假 (paternity) / 安胎休養 (pregnancyRest), Rules defaults per the issue, stats columns, print boxes. `NO_DEDUCT_KINDS` (domain/types.ts): 全勤 always 不扣 (default forced, server refuses 扣, 扣 chip disabled). docs/leave-payroll.md updated. Day limits (7 / 1 per month / 14) not enforced.
- To go live: deploy GAS + Pages, then run setupSheets (adds the six Rules rows). Owner's call.

## 2026-12-11 (#54: form mail through an outbox)
- Branch `mail-outbox`: form notices (formNotices.ts `send`) are queued in a MailOutbox port instead of sent in the request; `PropertiesOutbox` keeps one Script Property per mail (`outbox:<id>`, atomic, no lock). `flushOutbox` (new trigger, every minute; also at the start of runSchedule) sends them under the lock via deliver; a mail stays queued when sending throws or the daily quota is used up (found by a test: quota-deferred mails were dropped at first); Notifications keys prevent doubles. Dry run: the flush writes the 通知（試跑） AuditLog lines. No outbox (tests, demo) or a refused push → sent at once as before. Roster publish mail unchanged.
- Live: PR #61 merged, GAS @34; installTriggers run 2026-12-11 (runSchedule every 10 min + flushOutbox every minute). Next: user submits a form, compare submitLeaveForm/submitAttendance in showPerfLog with the ~5 s before.

## 2026-12-11 (#54 results after the shared cache, GAS @32)
- showPerfLog (34 requests on @32) vs before: weekRoster 1575 → 565 ms, myAttendance → 352, attendanceDay → 273, registration 2540 → 1098, myLeaveForms 1484 → 1335, banners 2780 → 2162, submitLeaveForm 4334 → 5065 (writes + mail, reads under the lock go to the Sheet). A cached tab costs ~40–60 ms.
- banners still read Punches every time (never cached, ~0.7–1 s): now only for people with 預存時數 and the 店長. Live: PR #60, GAS @33. showPerfLog rewritten compact (only lines with `shared`, per tab sheet/cache counts, last 25 lines), since the editor log cuts long output; already pushed to HEAD (editor), not yet in a deployment.
- Still slow: submits (~5 s: lock-held Sheet reads + writes + mail in the request). Next candidates: send form mail outside the request; cache Punches with a short TTL.

## 2026-12-11 (phone font +2 px)
- User: every phone screen 2 px bigger, tidy the layout. `@media screen and (max-width: 600px)`: html 18px (all screen sizes are rem; print in pt untouched); footer buttons two per row; 年度統計 month chips a 7-column grid; panels a little narrower margins. Checked at 390 px in the demo (roster, 休假登記, 請假單, 出勤異常, 審核, 統計, 年度統計): nothing overflows except the stats table, which scrolls sideways as before.
- User changed their mind on the sign-in scroll: arriving on this week (open, sign-in, 回到本週, back from a sub-page) always pins today's card; other weeks open at the top. `firstRender` removed. Live 2026-12-11: PR #59 merged, Pages deployed.

## 2026-12-11 (#54 B: tab values shared between requests)
- User chose B (no scope change). `src/gas/tabCache.ts`: tab values in the script cache under `tab:<name>:<gen>` (chunked at 30k chars, TTL 10 min); every repository write and every hand edit (new simple trigger `onEdit`) sets a new generation, so stale entries are never read; reads under runExclusive always go to the Sheet (and refresh the cache). Punches never shared (IMPORTRANGE). setupSheets forgets all tabs. Edits without an onEdit event (row delete, sort) show within 10 min.
- perf lines now carry `shared` / `sharedMs`; showPerfLog prints them. Branch `shared-tab-cache`, 352 tests.
- Live 2026-12-11: PR #58 merged, GAS @32. Next: user tests again, Claude runs showPerfLog (compare shared vs reads).

## 2026-12-11 (perf numbers; 店長 own forms; big success line)
- showPerfLog after the user's test (40 requests): almost all server time is Sheet reads, ~150–600 ms per tab (Rules first read ~450–950 ms incl. opening the file). weekRoster 1.6 s (4 reads), banners 2.8 s (10 reads, 7 cache hits), periodGrid 2.7 s, registration 2.5 s, submitLeaveForm 4.3 s (2.4 s reads + ~1.9 s writes / mail). Next speed step candidates: one Sheets API batchGet for all tabs (needs the spreadsheets scope instead of currentonly → re-auth), or CacheService for Rules / Staff / Shifts / Periods.
- 店長 account now carries the Rules 店長本人 Staff row as staffId (auth.ts), so the 店長 files their own 休假登記 / 請假單 / 出勤異常 (forms go to the 主管 as before). 主管 still has none.
- Footer: two groups, 我的申請 (green) and 管理功能 (purple); titles only when both show. Success lines (`.panel.result > p.ok`) are a full-width orange 1.5rem bar; the page jumps to the top when one newly appears. Submit message / hint say 主管 for the 店長's own forms.
- Live 2026-12-11: PR #57 merged, GAS @31, Pages deployed.

## 2026-12-11 (#54 speed: read each tab once per request)
- User found page switches and form submits slow. Measured: Apps Script round trip with no Sheet read = 1.2–2.3 s (fixed). Per request the app read 7–19 tabs, about half repeats (banners as 店長: 19 reads, Rules ×5, Periods ×4; myLeaveForms 12, Staff ×5).
- Branch `perf-sheet-reads`: SheetRepository keeps each tab's rows for the execution; a write (appendRows / updateById / replaceWhere) drops that tab; runExclusive drops all on taking the lock. doPost logs one JSON line per request (`perf`: action, ms, reads, readMs, hits, per tab). Saved time ≈ hits × (readMs / reads). Test with a fake Spreadsheet: tests/sheetRepositoryCache.test.ts. 343 tests.
- Live 2026-12-11: PR #55 merged, GAS @29. First real test: executions list shows 1.7–8.7 s server time per request (mostly 3–5 s), but console output of web-app requests by others is hidden there.
- PR #56 live (GAS @30, Pages deployed): timings also kept in the script cache (last 150, 6 h); run `showPerfLog` in the editor to read per-action averages. Sign-out / sign-in screens and the first roster after Google sign-in open at the top. Next: user tests again, Claude runs showPerfLog, picks the next speed step.
- Next speed steps (not yet tickets): send form emails outside the request; show cached data first on 請假單 / 出勤異常 / review pages and cache banners briefly in the PWA; maybe CacheService for Staff / Rules / Shifts (needs clearing on hand edits).

## 2026-12-11 (names instead of 店長 / 主管 on screen)
- User asked that people see the names instead of the titles. Names stay out of the public repo: Rules 主管姓名 and new Rules 店長姓名 (blank = Staff name of 店長本人). Code, Sheet columns, stored status values, Rules keys and AuditLog keep the titles.
- `src/app/titleNames.ts`: titleNames(repo), personalize(text, names) (a name already in the text is kept, so it is idempotent even for a name containing a title, e.g. demo 示範主管), namedMailer (gas/main wraps GasMailer: every mail subject/body).
- Viewer carries `titles`; the PWA (`web/src/titleNames.ts`) rewrites text nodes and shown attributes as they land (MutationObserver; textarea / contenteditable skipped), and formPrint applies it before window.print. Print sign box shows the full Staff name alone when it contains the short shown name.
- Checked in the demo as 主管 and as a colleague (footer, review pages, help text, print sign-off). 339 tests.
- Live 2026-12-11: PR #53 merged, GAS @28, Pages deployed. Rules 主管姓名 / 店長姓名 filled in the Sheet by hand (setupSheets: nothing to do, so the two rows carry no cell notes). User to check on a phone.

## 2026-12-10 (V9 #36: 主管不在)
- Built on branch `v9-owner-away` (from `v8-form-print`). `src/app/ownerAway.ts`: getOwnerAway (upcoming from today, past most recent first, max 20), saveOwnerAway (add or change by id; whole day = both times blank; overlaps on the same day refused, touching spans allowed), deleteOwnerAway (row removed). AuditLog lines 主管不在新增 / 修改 / 刪除.
- API: new `ownerActions` map guarded by `requireOwner` (主管 only; the 店長 and colleagues get FORBIDDEN): ownerAway, saveOwnerAway, deleteOwnerAway.
- Sheet: new tab `OwnerAway` (id, 日期, 開始, 結束, 備註, 更新時間), rewritten whole on each change; setupSheets creates it. Column doc for other apps: `docs/owner-away.md`.
- PWA: 主管 footer button 主管不在 → `web/src/ownerAwayPage.ts` (list, add / change form, two-step delete). Demo seed has three entries. 333 tests (7 new); checked in the demo as 主管 (add, overlap error, edit, delete).
- To go live: merge #49, #50, #51, then this PR; `npm run deploy:gas`; run setupSheets (creates OwnerAway). No new OAuth scope. Then the user checks the page as 主管 and closes #36.

## 2026-12-10 (V8 #35: 表單列印)
- Built on branch `v8-form-print` (from `v7-form-stats`). Server: `src/app/formPrint.ts` builds the 電子簽核紀錄 from form fields (no AuditLog read): applicant 送出申請 / 由店長代填; 店長 box = managerApprovedBy/At (核准 or 代填・核准; the 主管 standing in signs this box as 主管), or 本人申請，直送主管 for the 店長本人; 主管 box = ownerApprovedBy/At; then returned / rejected / voided (取消請假, 拆單) / withdrawn with reason. 出勤異常: the one decision, in the 主管 box when the 主管 made it. Views carry it: LeaveFormView.print { trail, from, to } (自…至… in the person's 時段組), AttendanceView.trail.
- New Rules 主管姓名 (blank = role only), since the 主管 account is not a Staff row. 店長 name = Staff row of Rules 店長本人.
- Web: `web/src/formPrint.ts` renders A4 portrait HTML like the paper forms (假別 boxes incl. 休假 never ticked; 工資給付 / 全勤 ticked only in the 主管's view; 出勤異常 rows 遲到 / 早退 / 預計補時, 員工編號 = Staff id, no 人資 box). Photos on the next page (max 3, fetched 4 at a time); not final forms print their status. 列印 link on every form line (own pages and review pages); 主管 only: 批次列印本月已核准 on both review pages (請假單: any day in the month, so a cross-month form appears in both months; 出勤異常: dated in the month), one form per page.
- Checked in the demo with window.print stubbed (screen simulation of the print root): both layouts, batch, photo page. Demo seed: 主管姓名 示範主管; demo 出勤異常 rows now have real times. 326 tests.
- To go live: merge #49, #50, then this PR; `npm run deploy:gas`; run setupSheets (adds Rules 主管姓名) and fill it; Pages deploys on merge. Then the user checks a real print preview (A4, one form per page) and closes #35.

## 2026-12-10 (V7 #34: 月度／年度請假與出勤異常統計)
- Built on branch `v7-form-stats` (from `v6-form-notices`): `src/app/formStats.ts` (pure totals) used by `getYearStats`, which now takes `month` (1–12, blank = whole year) and returns `leave`, `attendance`, `month`, `owner`. Work stats (上班) are cut to the month too.
- 請假: per person per kind, whole days and partial hours kept apart; 休假登記 in effect (published periods) + 請假單 with status approved (主管 final), split by date. 特休 shared by both. 補休 also as hours used (days × Rules 請假一天（小時） + hours). 病假 in its own table: range amount + whole-year days + under-10 mark (judged on the year even in a month view). Pay (折半 / 不給 days) and 扣全勤 days: `pay` is null unless the viewer is the 主管 (server side); 病假 counts toward them.
- 出勤異常: approved forms only; 遲到 / 早退 on the form's date, 補時數 on makeupDate; net = max(0, late + early − makeup); counts never offset.
- Who: colleague own rows only; 店長 everyone, pay null; 主管 everything + leave / attendance CSVs (`leaveStatsCsv`, `attendanceStatsCsv`). The old work CSV stays for both admins. The work table no longer shows the three 休假登記 columns (now on the 請假 tab); the work CSV keeps them.
- PWA: month chips (全年 / 1–12月) and tab chips 上班 / 請假 / 出勤異常; offline cache key per year+month. Demo seed has a few approved hourly 請假單 and 出勤異常 so the tabs show data. 313 tests; demo checked as 主管 and as a colleague.
- To go live: merge #49 then this PR, `npm run deploy:gas`. No setupSheets change, no new OAuth scope.

## 2026-12-10 (V6 #33: 表單通知)
- Built on branch `v6-form-notices`: `src/app/formNotices.ts`. The API layer calls notify* after each form action succeeds (submit / resubmit / 代填 / review / 取消請假); mail goes out at once via `deliver`, keyed `form:<id>:<event>-<status>:<updatedAt>:<recipient>` in Notifications. Sender (viewer) is never mailed; staff without an email are skipped. A failed send is logged (console.error) and never undoes the action.
- Who: new or fixed form waiting for the 店長 → 店長. 請假單 店長 approval (or 代填) → applicant + 職務代理人 (one mail per substitute, listing days/shifts). 主管 approval → applicant (+ substitutes when it is the 店長本人's form, whose roster changes now). Return / reject → applicant with reason. 取消請假 → applicant + substitutes of the days taken off (拆單 says which days stay). 出勤異常 decisions / 代填 → applicant. 店長本人's own forms waiting for the 主管: no mail, digest only. Withdraw / 主管修改 / 作廢: no mail (not in spec).
- 主管每日摘要 in runSchedule: from Rules 主管摘要時間 (default 08:00), once a day (key ownerDigest:<date>), only when something to say: 請假單 ownerPending, 出勤異常 ownerPending (店長本人), 出勤異常 approved the day before (Taipei). Goes to Rules 主管 email.
- Dry run (寄送 Email 通知 ≠ 是): nothing sent or recorded; each would-be mail writes an AuditLog line 通知（試跑） 「給 <name>：<subject>」 so it can be checked in the Sheet.
- Banners were already there (V2/V3): 店長 / 主管 待審核 → adminLeaveForms / adminAttendance; covered by a test. 297 tests.
- To go live: merge PR, `npm run deploy:gas`, run setupSheets (adds Rules 主管摘要時間). No new OAuth scope (MailApp already authorized).

## 2026-12-09 (V4 #31: 請假單 主管核准＋LeavePayroll)
- 2026-12-09 live: PR #46 then #47 merged (main), GAS @22 deployed, setupSheets run: created LeaveForms (V3 had not been set up yet, so it was created with the V4 columns), created LeavePayroll, added Rules 請假一天（小時） + 10 請假預設 rows. No new OAuth scope.
- Built on branch `v4-leave-final` (from `v3-leave-forms`, PR based on it). LeaveForm gained pay (發給/折半/不給), deductAttendance, ownerApprovedBy, ownerApprovedAt (主管最後核准時間); LeaveForms tab columns 工資給付 / 全勤 / 主管核准人 / 主管最後核准時間. Rules 請假預設：<假別> ×10 (事假 不給・扣, 病假 折半・扣, others 發給・不扣, 其他 blank = 主管 chooses).
- 主管 level (主管 only): reviewLeaveForm approve with kind / pay / deduct (blank = Rules default), or return; no reject. 店長本人's own form changes the roster at the 主管's approval. Returned after the 店長 approved → resubmit keeps days/substitutes (only kind, reason, proof), goes straight to the 主管; no withdraw once the 店長 approved. changeLeaveForm: 主管 edits an approved form, ownerApprovedAt moves. Pay/全勤 hidden from 店長 and colleagues. 主管 banner counts 待主管核准. 取消請假 also works on 主管-approved forms.
- New tab LeavePayroll, rewritten on every change of an approved form: one row per form per month (docs/leave-payroll.md). 271 tests; demo checked (主管 panel, kind change refills defaults, 其他 needs a choice, edit).
- To go live: merge #46 then this PR, user runs `npm run deploy:gas`, run setupSheets (LeavePayroll tab, 4 LeaveForms columns, 10 Rules rows). No new OAuth scope. Then payroll-calculator#9 can read LeavePayroll.

## 2026-12-09 (V3 #30: 請假單 申請＋店長核准)
- Built on branch `v3-leave-forms`: `src/app/leaveForms.ts`. Types 公差/公假/事假/病假/喪假/婚假/產假/補休/特休/其他. Whole shifts on one or more days, or whole hours inside one day's shift (not 特休); only days with a published regular shift; one live form per person per day. dayCount = days, or hours ÷ Rules 請假一天（小時） (8). 職務代理人 per day, optional: only same role, can work the shift, employed, not working / on leave / on another form that day; hard-rule breaks shown as warnings.
- 店長 approve → roster changed at once (substitute gets the slot as manual with originalStaffId = applicant, or slot removed = gap), status 待主管核准 (label 店長已核准・待主管核准), rosterChanges stored for undo. Partial hours never change the roster. Reject / return as V2. 店長本人's own → 待主管核准 with no roster change (主管 decision = V4; deciding it now is refused). 店長代填 = approved by the 店長 (roster changed). Withdraw only before the 店長 approves. 取消請假 (店長, before the first shift starts): voided, slots put back unless changed by hand since (warned). New tab LeaveForms (setupSheets), Rules 請假一天（小時）. API: leaveFormDay, myLeaveForms, submit/resubmit/withdrawLeaveForm, adminLeaveForms, adminLeaveFormDay, reviewLeaveForm, adminFileLeaveForm, adminCancelLeaveForm. Banners. PWA pages 請假單 / 請假單審核. 262 tests; demo page checked (candidate list).
- User follow-up (plan §10 points 40–41): 取消請假 takes off chosen days not yet started; some days = 拆單 (form keeps the other days, a new voided form with 拆自 holds the cancelled ones, their slots put back). The 主管 may do everything the 店長 does on 請假單 (first-level decide, 代填, cancel); the 主管's own final level stays V4. 264 tests.
- To go live: merge PR, user runs `npm run deploy:gas`, run setupSheets (adds LeaveForms tab + Rules 請假一天（小時）). No new OAuth scope. Emails to applicant / substitute come with V6.

## 2026-12-09 (V11 #40: 預存時數)
- Built on branch `v11-time-bank`: `src/app/timeBank.ts` (ledger derived on every read from Punches + published roster; 補班 deposit = max(in, group start) → out, rest 30 if > 4 h; regular day deduct = group end − out; missing punches listed, not guessed; out after midnight read as next day; adjustments stored in TimeBankAdjustments + AuditLog). 補班 = Roster 來源「補班」(source `makeup`): shown (grid 補, week card 補), never counted (headcount, stats, year stats, checker, scheduler history, attendance dayShift); auto-schedule keeps them and keeps that person off regular shifts that day. Staff column 預存時數 (是); Rules 預存時數起算日 (2027-01-01), 預存時數提醒（分鐘） (60). API: myTimeBank, adminTimeBank (店長+主管), adminAdjustTimeBank (店長). Banners for the person and the 店長. PWA page 預存時數; roster page 排補班 button. Demo checked. 245 tests.
- 2026-12-09 live: PR #44 merged, GAS @21 deployed, setupSheets run (Staff 預存時數 column, Punches + TimeBankAdjustments tabs, Rules 預存時數起算日 / 預存時數提醒（分鐘）). Enabled: s11 (Staff 預存時數 = 是, group B). Still to do: IMPORTRANGE in Punches!A2 (source = punch-clock#25, not built yet), opening balance (user: enter just before go-live). Simulation plan when the hardware arrives is in the #40 comment. Then close #40.
- To go live: merge PR, user runs `npm run deploy:gas`, run setupSheets (adds Punches, TimeBankAdjustments tabs, Staff 預存時數 column, two Rules rows). Then: enable people (Staff 預存時數 = 是), put IMPORTRANGE in Punches!A2 (data rows only, columns 人員/日期/上班打卡/下班打卡), enter opening balances as adjustments dated 2027-01-01. No new OAuth scope.

## 2026-12-09 (V10 #39: 時段組)
- Built on branch `v10-time-groups`: Shifts tab column 時段組 (blank = default group), Staff column 時段組 (blank = default). `shiftTimesFor` (src/app/attendance.ts): group row → default-group row → built-in 07:30–16:00 / 15:00–23:00, per shift; unknown group = default. 出勤異常 scheduled times and late/early minutes use the person's own group (attendance page already shows the server's times). Rules 休息（分鐘）=30, 扣休息門檻（小時）=4 added (used by #40, attendance math unchanged). setupSheets now appends missing header columns to existing tabs (data untouched). 225 tests.
- 2026-12-09 live: PR #41 merged, GAS @19 deployed, setupSheets run (added 時段組 to Staff + Shifts, Rules 休息（分鐘）/ 扣休息門檻（小時）). Existing rows untouched; all groups blank = default. #39 closed. Remaining for the 店長: add Shifts rows per group and fill Staff 時段組.
- 2026-12-09: Groups filled by Claude (user's list): B = early 08:00–16:30 / late 15:00–23:00; D = 08:00–16:30 / 14:00–22:00 (all pharmacists); E = late only 14:30–23:00 (early falls back to default); one early-only assistant in B, one late-only assistant in E; everyone else blank = default 07:30–16:00 / 15:00–23:00.
- Grid / print titles now list the time groups on each table (branch `grid-time-titles`): periodGrid `ShiftGrid.times` (distinct ranges of the people on that table, default first); web `shiftTitle` joins them with ／, falls back to the default times for grids cached before. 228 tests. Live: GAS @20, PR #43 merged, Pages deployed, titles checked on the live grid.
- To go live: merge PR, user runs `npm run deploy:gas`, run setupSheets once in the editor (adds 時段組 columns to Shifts + Staff and the two Rules rows), then the 店長 fills groups (Shifts rows per group, Staff 時段組). No new OAuth scope.

## 2026-12-09 (after #29: grilling on fixed early leave)
- PR #38 merged (#29 closed). Live: GAS @18; setupSheets run (created AttendanceForms, added Rules 申請時限（小時）, 店長本人（Staff id）). Rules 店長本人（Staff id） filled (the 店長's own Staff row).
- Fixed: early shift is 07:30–16:00 (code default, grid/print titles, plan; live Shifts tab D2 changed via connector). Late 15:00–23:00 confirmed.
- Grilling (plan §10 points 31–39): one colleague's agreed daily early leave → time bank, not 出勤異常. New tickets: #39 V10 時段組 (next) → #40 V11 預存時數 (blocked by #39; ledger starts 2027-01-01 when the punch system switches; Punches tab via IMPORTRANGE, rows by Staff id).
- Note: two scheduler speed tests (5 s limit) fail on this machine when the whole suite runs while it is under load (also without any change); they pass alone.

## 2026-12-09 (V2 #29: 出勤異常申請)
- Built on branch `v2-attendance`: shared form workflow `src/app/forms.ts` (statuses 待店長核准/待主管核准/退回修改/已核准/已駁回/已撤回/已作廢, reviewer routing) + `src/app/attendance.ts` (submit, resubmit, withdraw, review approve/return/reject, 代填, edit/void approved). New tab AttendanceForms; Repository gained listShiftTimes (Shifts tab, defaults 07:30–16:30 / 15:00–23:00) and list/add/updateAttendance. Rules: 申請時限（小時）=24, 店長本人（Staff id）(user chose a Rules row). API: staff actions, adminAttendance(+Day) views, reviewActions (店長 or 主管, per-form check), adminFileAttendance. Banners: waiting count (店長 / 主管), returned count (colleague). PWA pages 出勤異常申請 / 出勤異常審核. 221 tests; demo run checked (submit, 代填, 店長本人 → 主管, void).
- To go live: merge PR, user runs `npm run deploy:gas`, run setupSheets once in the editor (adds AttendanceForms tab + the two Rules rows), fill 店長本人（Staff id）. No new OAuth scope.
- Out of scope here (later tickets): emails (V6), photos (V5), stats (V7), print (V8).

## 2026-12-09 (V1 #28: 店長 rename + 主管 account)
- User chose to start #28 before #13 (blocked-by #13 edge removed; #13 still waits for the real 1/11 leave).
- Built: Viewer.isOwner; Rules 「店長 email」 (店長) + 「主管 email」 (主管). While no 「店長 email」 row exists, 「主管 email」 still means the 店長 (accountEmails). API: adminViewActions (adminListStaff / adminLeaveOverview / adminDraft) open to both; every other admin action needs requireManager; staff writes already need a staffId. 主管 gets no pending-approval banner, no import link; admin leave / roster pages take readOnly (no checkboxes, proxy, approve, auto, publish, cell edits; print/PNG kept). UI, mails, AuditLog actions (店長代登記 / 店長代取消) say 店長. PWA re-reads `me` at start so a stored session picks up the new name. setupSheets seeds 店長 email + blank 主管 email on a fresh sheet; adds 主管 email only once 店長 email exists. Demo: ?me=owner. 199 tests.
- 2026-12-09 live: GAS @17, PR #37 merged. Rules: 「店長 email」 = the store's ltd account (was the user's account), 「主管 email」 = the user's own account (now read-only 主管). Staff s10 email set to the account that was s07's test email (user's choice). User cleared s07's email by hand (Claude's write was blocked), so that account now logs in as s10.
- To go live: deploy GAS (user runs `npm run deploy:gas`), merge PR (Pages). Then in the Rules tab rename 「主管 email」 → 「店長 email」 and add 「主管 email」 = the owner's Google account (or run setupSheets to add a blank row). Order does not matter for the 店長: the old row keeps working until renamed.

## 2026-12-09 (v1 wrap-up: #13, #15, #17)
- #15 closed: live 2026 yearly stats match an independent count from Roster/LeaveRequests (spot check of 3 people). SpecialDays now has 2026-12-25 (行憲紀念日) and 2027-01-01 (元旦) as 國定假日; the holiday column counts them (8 people worked 12/25). 2027 holidays (228, 清明, Lunar New Year …) still to be filled by the manager.
- #17 closed as not planned (user): no trial on raw 1/11 leave; T9's 11/30 comparison stands as the calibration.
- #13 still open, waiting on the user: they will hand over the colleagues' handwritten pre-requested leave for period 2027-01-11 (paper + Excel). Next: enter that leave into period 2027-01-11 (replace the test leave rows), auto-schedule + publish on a phone, then close #13. This changes the earlier plan (1/11 was to be hand-scheduled and imported). Before that: revert the TEMPORARY test settings (opening day -2 → 7, assistant weekday cap 1 → 2, clear Staff s07 test email) and clean the 1/11 test leave rows — confirm with the user.
- Note: Roster already holds an old auto draft for 2027-01-11 (source 自動); a new auto run replaces it.
- v2 (#28) now waits only on #13.

## 2026-12-08/09 (v2 grilling)
- /grill-with-docs for v2: 請假單 + 出勤異常申請 (+ 主管不在). 30 decisions in `docs/排班軟體-規劃.md` §10; GLOSSARY.md created (休假登記, 指定休假, 特休/年假, 請假單, 出勤異常申請, 主管不在, 店長, 主管).
- v2 starts only after v1 (#13, #15, #17) is closed. Ticket order: V1 rename+主管 account → V2 出勤異常 → V3–V4 請假單 → V5 photos → V6 notices → V7 stats → V8 print → V9 主管不在. Plus a payroll-calculator ticket.
- Published: spec #27; V1 #28 (blocked by #13 #15 #17) → V2 #29 → V3 #30 → V4 #31 → V5 #32 / V6 #33 / V7 #34 / V8 #35; V9 #36 (after #28). payroll-calculator#9 blocked by #31 (cross-repo native edge).

## 2026-11-28
- Done: grilling session (36 decisions) → `docs/排班軟體-規劃.md`; repo bootstrapped; spec issue published.
- Done: 16 tickets published (#2–#17, sub-issues of #1, native blocked-by edges). Frontier: #2 (T0, human) and #10 (T8 scheduling core, no blockers).
- Milestones: leave registration live by 2027-01-18 12:00; auto-scheduler by 2027-02-01; preview/adjust/publish by 2027-02-08.

## 2026-11-28 (T0 setup, continued)
- Done via browser: Apps Script API ON; Cloud project **HuminPharmacy** (`GCP_PROJECT_ID` in `.env`); OAuth consent screen (External, app name 藥局排班) **published to production**; OAuth web client `shift-scheduler-web` (origins: GitHub Pages origin + `http://localhost:5173`); GitHub Pages enabled (source: Actions).
- Where values live: `.env` (local, gitignored) holds SHEET_ID, SCRIPT_ID, GCP_PROJECT_ID, GOOGLE_CLIENT_ID, PAGES_URL. GitHub repo variable `GOOGLE_CLIENT_ID` set. Client secret not stored (not needed).
- Done: ADMIN_EMAIL set in `.env`. T0 (#2) complete.
- Follow-up for T1: branding page links to `<PAGES_URL>privacy.html`, so T1 must ship a privacy page at that path.

## 2026-11-28 (T1 tracer bullet, #3)
- Built: domain dates/types, Repository+Clock ports, `getWeekRoster` service + `handleRequest` dispatcher, InMemoryRepository, SheetRepository, GAS entry (`doGet`/`doPost`/`setupSheets`), PWA (week view, swipe/◀▶, today-to-top, me highlight, manifest, SW, privacy.html), Pages workflow.
- Sheet seeded with fictional demo data via `setupSheets` (Staff/Shifts/Periods/Roster). Web app deployed (`GAS_DEPLOYMENT_ID`/`GAS_URL` in `.env`; repo variable `GAS_URL`). Verified browser → GAS → Sheet end to end.
- Next: confirm Pages deploy on phone + add to home screen, then close #3. Frontier after: T2 (Google login) and #10 (scheduling core).

## 2026-11-28 (T2 Google login, #4)
- Done: T1 closed after phone check. T2 built: `login`/`authenticate`/`requireAdmin` (allowlist re-checked every call, 30-day HMAC session), GoogleIdentityVerifier (tokeninfo + aud check), HmacTokenService (secret in Script Properties), Rules tab with 主管 email (seeded by setupSheets from .env ADMIN_EMAIL), PWA login screen + redirect flow, all API calls via POST.
- Done: OAuth client redirect URIs added (Pages + localhost:5173 /shift-scheduler/). Apps Script re-authorized with `script.external_request`. API probes OK (no token → UNAUTHENTICATED; GET no longer serves data).
- Next: real-device login test (Android, iOS incl. home-screen), then close #4. Until then: no real staff data in the Sheet.

## 2026-11-28 (T3 import + grid, #5)
- T2 closed after Android + iOS checks.
- Done: period grid (wide screens), importPeriod service, in-browser xlsx reader + roster workbook parser, manager import page. Deployed.
- Private Sheet: demo data cleared; real staff list (12) entered by Claude via Sheets connector (names/aliases/roles/allowed shifts inferred from the workbook; emails blank except the test account). Period 2026-11-30..2027-01-10 imported from the manager's workbook (see re-import below).
- Resolved: a mark on one shift's table while working the other shift that day = "not this shift" (user answer A). Re-imported: 337 shifts, 66 leave days, 8 not-this-shift marks, no warnings.
- Next: manager compares grid with paper (T3 acceptance), then scheduling core T8/T9 and a comparison run on this period.

## 2026-11-28 (T8 scheduling core, #10)
- T3 closed (manager verified grid against paper).
- Done: `src/scheduler/` — RosterState (hard-rule state shared by scheduler and checker), checkRoster (independent hard-rule checker, reusable for manual-edit warnings), schedule (constructive day-by-day, scarcest slot first, cost = week days/streak/totals/late-then-early; repair pass with substitution), seeded PRNG.
- Trial on the real 2026-11-30 period (local only): 0 violations, 1 unavoidable gap (12/6 pharmacist, manual roster also short that day), 2 late-then-early flags, 66 ms. Manual roster passes the checker with 0 violations.
- Next: T9 soft rules (fill to ideal, 5 days/week, weekend fairness, early/late balance, local search), then side-by-side comparison with the manual roster.

## 2026-11-28 (T9 soft rules, #11)
- Done: lexicographic Score (missing > lateThenEarly > weekDeviation > idealShortfall > weekendSpread > shiftBalance), scoring context precomputed, local search (`improve.ts`) with add/remove/replace/flip, count-preserving trades (same-day early/late swap, weekend↔weekday, day trade), targeted fill (below ideal + under week target) and targeted weekend balancing. Flags: lateThenEarly, weekDays.
- Perf: 12×42 run ~1.5–2.5 s locally (60k iterations); timeLimitMs guards Apps Script.
- Comparison on the real 2026-11-30 period (local only): auto vs manual — same gap (12/6 pharmacist), late-then-early 1 vs 2, week deviation 4 vs 7, ideal shortfall 18 vs 15, weekend spread 410 vs 1756, early/late balance 48 vs 556. Weekly day counts nearly identical (driven by leave).
- Next by deadline: T4 leave registration (live by 2027-01-18), T5, T6; then T11 preview/adjust/publish.

## 2026-11-29 (T4 leave registration, #6)
- Done: rules module (Rules tab with defaults, seeded by setupSheets), registration window from the period cycle (anchor = earliest period; opens day 7 12:00, closes day 21 12:00 Taipei), registerLeave/cancelLeave under the write lock with daily caps by role (weekend cap for assistants), 7th designated day pending, day list in time order, AuditLog tab. PWA leave page (calendar, remaining slots, full cells, day queue, register/cancel). 91 tests.
- Real window for the 2027-01-11 period opens 2026-12-07 12:00. For the two-phone race test before then, the opening day rule must be moved temporarily (ask the user).
- Race test done on two phones (2026-11-29): one success, one refused as full. Temporary settings reverted (opening day 7, assistant weekday cap 2, test email removed). One cancelled test leave row (period 2027-01-11) and its two AuditLog lines were kept on purpose.
- Simulation (local only, real staff, period 2027-01-11, leave entered through registerLeave): normal → 0 gaps; New-Year rush → 114 refusals, 1 gap caused by paid leave inserted around the daily cap (T5 will enforce it); one pharmacist off 3 weeks → 6 unavoidable pharmacist gaps (2 per week, 2 pharmacists × 6 days < 14 shifts). 0 hard-rule violations in all runs, ~1.5 s each.
- Not yet covered: special days (T10, e.g. Lunar New Year 2027-02-05/06), paid leave request/approval (T5), Requirements tab (headcounts still from plan constants).
- TEMPORARY again (2026-11-29, cancel-then-register retest) — revert after: Rules 登記開放（期別第幾天） -2 (back to 7); 每日休假上限：助理平日 1 (back to 2); Staff s07 email = second test account (clear it).

## 2026-11-29 (T5 paid leave + manager leave page, #7)
- Done: leave types on registration (特休/年假 always pending, not in the 6-day allowance, count toward daily caps); LeaveTx shared by colleague and manager (one read, batched writes); manager overview (per-day usage by role, full days, pending list oldest first, per-person totals, not registered), approve/reject, register on behalf (past full, approved, any time), cancel on behalf (any status). managedWindow keeps the manager on the just-closed period until the next window opens. PWA: type chips for colleagues; manager 休假管理 page. 108 tests.
- UI tweaks this session: pull-to-refresh, sub-pages open at top, multi-day register/cancel, over-quota picks red, full days solid #4b4b4b (manager's choice).
- Race-test settings still TEMPORARY (user asked to keep them for now): opening day -2, assistant weekday cap 1, Staff s07 test email.

## 2026-11-29 (T6 timetable automation + email, #8)
- Done: `src/app/notify.ts` runSchedule (status registering at opening / scheduling at deadline, forward only, never touches published; notices: opening → all active staff with email, 2 days before deadline → not registered yet, deadline → manager summary with not-registered + full days (skipped if >1 day late), pending digest → manager per new request). Notifications tab records one key per notice × recipient, so re-runs never resend; daily quota checked before each send (deferred otherwise). sendTestNotice (manager only, not recorded). `src/app/banners.ts` + `banners` action; PWA shows banners above the week view and grid (tap opens the leave page). Mailer port + GasMailer + RecordingMailer. 121 tests.
- Rule 寄送 Email 通知 (default 否 = dry run: statuses move, mails only logged). Must be set to 是 by the manager to send for real.
- GAS: new entry points runSchedule (trigger, every 10 min), installTriggers (runs setupSheets, then recreates the trigger), sendTestEmail. New scopes script.send_mail + script.scriptapp → owner must re-authorize (running installTriggers in the editor does it). APP_URL comes from PAGES_URL at build.
- Volume: a full 42-day cycle with 12 staff = 25 mails, ≤12 per day (consumer quota 100 recipients/day).
- Accepted 2026-11-29: deployed (GAS @11), installTriggers run, owner authorized send_mail/scriptapp, manager received the test email. #8 closed.

## 2026-11-29 (T11 preview / adjust / publish, #13)
- Built: `src/app/rosterAdmin.ts` (buildSchedulerInput from the Sheet incl. 14 days of history; autoSchedule → draft = Roster rows of an unpublished period, fresh seed per run, refused once published, search runs outside the write lock, 60 s budget; getDraft = grid + gaps + flags + hard-rule violations + pending-leave count; editRoster add/remove/replace with warnings-but-save, slot marked manual with time + original person, AuditLog; publishRoster → status published + 發佈時間, mail to everyone via shared `deliver` (dry run unless 寄送 Email 通知 = 是, keys `publish:<period>:<staff>`)). `src/scheduler/review.ts` (review any roster). Requirements tab (日別/班別/職務/最少/理想, defaults = plan §3.3, seeded by setupSheets). Week view shows "X 起的班表確認中，預計 … 公佈" for unpublished weeks; manager banner opens the roster page.
- PWA: manager 排班 page (auto / re-run with two-tap confirm, gaps, violations, soft flags, editable six-week grid, tap a cell → 排上 / 移除 / 換人, publish with two-tap confirm). Verified in the local demo (auto-schedule, replace with warning, publish dry run). 138 tests.
- Remaining for acceptance: `npm run deploy:gas`, merge to main (Pages), optionally run setupSheets to create the Requirements tab (code falls back to defaults), then the real-device run to publish. Publishing on the real Sheet makes that period visible to colleagues — agree with the user which period/data to use.
- 2026-11-29: Deployed GAS @12, merged PR #18, ran setupSheets in the editor (created + seeded Requirements). #13 stays open for the phone run.
- 2026-11-29: Phone run for T11 uses period 2026-11-30 (has the imported real leave). Backed up its Roster as tab `Roster備份_1130手排` (337 rows, identical copy of Roster), set Periods 2026-11-30 status 已發佈 → 排班中 so autoSchedule is allowed. To restore the manual roster: copy the backup's 2026-11-30 rows back into Roster (or re-import the workbook) and set status 已發佈.
- 2026-11-29: Phone run on 2026-11-30: auto-schedule took ~15 s on Apps Script. User asked: every new screen opens at the top on all devices. Done via `toTop()` (web/src/ui.ts): sub-pages, grid view (only the grid slides sideways to today), leave-page results, roster page (period switch / auto / publish). Cell edits on the roster page keep the page and grid scroll; their result shows in the bottom bar. Week view still pins today's card to the top on first load (plan §5).

## 2026-11-29 (T10 special days + overtime sign-up, #12)
- Built: SpecialDays tab (日期 / 類型 國定假日・只開早班・加班日 / 說明 / 加班每班名額, blank = 3, any role) and OvertimeSignups tab, both created by setupSheets (empty: the manager fills SpecialDays). Scheduler: `src/scheduler/days.ts` needOn (holiday = min of its day type and no more; early-only = early at min, late closed; overtime = no requirement, only sign-ups placed first and kept fixed, never a gap), weekend fairness skips holidays/overtime days, week target ignores overtime days but week limit counts them. Checker warns shiftClosed / notSignedUp. `src/app/overtime.ts` signupOvertime / cancelOvertime / getDayOvertime (same window as leave, allowed shift, total places per shift, one shift per day, not on leave, under the lock, AuditLog). Colleagues cannot register leave on an overtime day. PWA: calendar tags holidays/early-only, dashed purple overtime days with sign-up/cancel per shift; grid header tags (假/早/加); grid minimums use special days. 159 tests. Verified in the local demo.
- 2026-11-29: PR #19 merged, GAS @13 deployed, setupSheets run in the editor (SpecialDays + OvertimeSignups tabs created, empty). #12 stays open until: SpecialDays rows filled (ask which days, e.g. 2027 Lunar New Year, 228) and a phone check of the calendar.
- Known: weeks with special days show more weekDays flags (e.g. early-only day caps headcount, so not everyone can reach 5); informational only.
- 2026-11-29: PR #21 merged, GAS @14 deployed: overtime quota is a total per shift (加班每班名額, default 3), no minimum / role rule on overtime days. Live SpecialDays header updated (empty tab). #12 still open: fill SpecialDays rows + phone check.
- 2026-11-29: PR #22 merged (week swipe ignored on sub-pages; the manager roster page jumped home on a sideways grid scroll). Pages only, no GAS change. User proposed: finish all remaining tickets first, then one full phone acceptance run (automated Vitest stays per ticket) — not yet confirmed as the plan.

## 2026-11-29 (T7 offline cache, #9)
- Built: `web/src/offline.ts` (RosterCache over localStorage, keyed per signed-in email, newest 30 entries, cleared on logout; week keyed by Monday, grid by period id + "current"; freshenWeek moves the today mark; lastUpdatedText "最後更新：MM/DD HH:mm" Taipei; isWriteAction). Week view and grid show the cached copy at once, refresh in the background (re-render only if changed, scroll kept), show "離線中 · 最後更新…" on network failure, keep the shown week/period with a note when the requested one was never cached. Write actions are refused in `call` while offline (ApiError OFFLINE); leave/roster/import buttons show an offline note instead of opening; sub-pages show an offline bar (CSS). `online` event refreshes. SW shell-v2: precaches the page + every asset it references at install, assets/ cache-first, the rest network-first with a 4 s fallback. 171 tests (11 new).
- Verified in a local preview against the real API (API blocked in-page to simulate offline): cached grid + week shown offline with the timestamp, uncached week/period keeps the screen with a note, write pages blocked, back online refreshes.
- 2026-11-29: PR #23 merged, Pages deployed (sw shell-v2 live). First phone try failed only because the PR was not merged yet. Remaining: on a phone: open once online, airplane mode, reopen the app.
- 2026-11-29: Phone acceptance passed (airplane mode shows cached weeks + 離線中 · 最後更新, leave blocked). #9 closed. Next: T12a #14 per-period stats.
- 2026-11-29: User asked to make the manual roster the live current period (real data for testing; next period 2027-01-11 is the one to be auto-scheduled and published). Done via the Sheets connector: auto draft kept as tab `Roster備份_1130自動`, Roster rows replaced with the 337 rows of `Roster備份_1130手排` (values only), Periods 2026-11-30 → 已發佈 (發佈時間 left blank as after the original import; no publish mail sent).

## 2026-11-29 (T12a per-period stats, #14)
- Built: `src/app/periodStats.ts` computePeriodStats (per person: days per Mon–Sun week with target and red/orange mark, total days, early shifts, weekend days, holiday days, overtime days), attached to `getPeriodGrid` as `stats`. PWA: `web/src/stats.ts` table under the grid on wide screens and on the manager roster page; portrait phones get a 統計 footer button → `web/src/statsPage.ts` (period ◀▶, offline falls back to the cached grid). 179 tests (8 new). Verified in the local demo (wide + 390 px iframe).
- 2026-11-29: GAS @15 deployed, PR #24 merged, Pages deployed. Excel check: the manager's workbook (Drive, 活頁簿1.xlsm, sheet 循環班表, columns A–I = weeks 1–6 / 總數 / 早班 / 周末) vs computePeriodStats on the live Roster of 2026-11-30: all 12 people × 9 columns identical. Excel has no holiday / overtime columns. #14 closed. Next: T12b #15 yearly stats.

## 2026-11-29 (T12b yearly stats, #15)
- Built: `src/app/yearStats.ts` getYearStats (calendar year, published periods only, a New Year period split by date; per person holiday days, overtime days, weekend days, total days; colleagues get only their own row, the manager everyone ranked by holiday → overtime → total days; `years` = years with a published roster + this year; `through` = last published date in the year) and yearStatsCsv (BOM, ranked, quoted). Action `yearStats` (staff action; the service limits rows). PWA: footer 年度統計 button for everyone → `web/src/yearStatsPage.ts` (year ◀▶, colleague: four tiles, manager: ranking table + 下載 CSV; offline falls back to a cached copy). 186 tests (7 new). Verified in the local demo (colleague + manager, CSV content and file name).
- User request: colleagues also see their leave totals for the year. Added specialLeave / annualLeave / otherLeave (指定休假) per row: leave in effect (active / approved) in published periods only; shown as a 休假 tile row for colleagues, three extra columns in the manager table and CSV. 187 tests.
- 2026-11-29: GAS @16 deployed (user ran it: the auto-mode classifier blocks `npm run deploy:gas` from Claude), PR #25 merged, Pages deployed. #15 reopened until a check on the real Sheet (2026 numbers for the published 11/30 period; holidays only count once SpecialDays rows exist).

## 2026-11-30 (T13 print A4/A3 + PNG, #16)
- Built: `web/src/printSheet.ts` buildPrintSheet (pure layout: early table on top, late below, each person's one-character alias on work days, any leave = 休 even for the manager, "not this shift" blank, head-count row, per-period stats underneath, 草稿 in the title when unpublished, print time in the corner), drawSheet (canvas), printSheet (same picture on one landscape page, `@page` A4/A3 + image sized in mm by fitOnPage), downloadPng (phones: share sheet to save to Photos / send to LINE; desktop: file download `班表_<start>.png`). Manager roster page: panel 列印與分享 with 列印 A4 / 列印 A3 / 下載班表圖片（PNG）. 193 tests (6 new).
- Verified in the local demo (manager): picture correct; A4 image 278×193 mm, A3 403×280 mm; headless Chrome print-to-PDF of the same CSS + sizes = exactly 1 landscape page for both; PNG 2640×1832, 446 KB.
- 2026-11-30: PR #26 merged, Pages deployed; real browser A4/A3 print preview and phone PNG share/download accepted. #16 closed.

## 2026-12-14 (顏色與格線設定)
- Built: 主管-only page 「顏色與格線設定」 (footer 管理功能 → 主管 group): per-kind colour + presets + hatch + dark colour (auto or own) for 指定休假 / 特休 / 年假 / 看不到假別 / 不排此班, grid lines (colour, thickness, direction, week-start line, cell gap), live preview (legend, 預排休 both shifts, roster) in light or dark, restore defaults, contrast note (ink auto black / white). Saved to Rules row `顏色與格線設定` via `saveAppearance`; everyone reads it with `appearance`. New default 指定休假 `#d6dade`. Tests: tests/appearance.test.ts (ink picker, validation, role refusal, overlay). Verified with headless Chrome screenshots (light / dark / forced dark preview / real 預排休 page after save).
- Deploy: GAS needs `npm run deploy:gas` (new actions `appearance`, `saveAppearance`; Rules row is created on the first save, no setupSheets needed) + merge for Pages. Not merged / deployed by the worker.
