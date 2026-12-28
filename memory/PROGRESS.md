# Progress

## Current status (updated 2026-11-29) — read this first
- Closed: T0 #2, T1 #3, T2 #4, T3 #5, T8 #10, T9 #11, T4 #6, T5 #7, T6 #8. Live at the Pages URL (see .env) with Google login.
- Private Sheet holds the real staff list (12) and the imported 2026-11-30 period. Rules tab holds business rules (seeded by setupSheets).
- **T7 #9 closed** (offline cache, phone-verified). **T12a #14 closed** (per-period stats, matches the manager's Excel). Period 2026-11-30 is published again with the manual roster.
- **T11 #13 deployed** (GAS @12, PR #18 merged, Pages deployed, Requirements tab created by setupSheets). #13 reopened until the real-device run (auto-schedule → publish on a phone, period 2027-01-11). Then T10 #12 special days, T7 offline, T12–T14.
- **Title-bar toolbar for every page** (2026-12-14, branch aceyyoung0926/palolo): all page-level action buttons moved into the sticky title bar via `pageToolsHtml` (rosterTools.ts); see DECISIONS. Needs a visual check on a phone (wrapping) after Pages deploy.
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

## 2026-12-28 (註釋不列補假，加春節一行)
- Branch `aceyyoung0926/holiday-note-wording`: see DECISIONS. Web only: Pages on merge, no GAS deploy, no Sheet change.

## 2026-12-27 (計薪假日)
- Branch `aceyyoung0926/paid-holiday`, PR open, NOT merged or deployed on purpose: the 1/11 period publishes itself 12/29 13:00, release is planned after that. Order: payroll-calculator first or together, then this repo's backend (`npm run deploy:gas`) and the merge (Pages), and only then the 計薪假日 rows in SpecialDays. No setupSheets, no new column. See DECISIONS.

## 2026-12-27 (未登記的國定假日也寫在註釋)
- Branch `aceyyoung0926/official-holiday-notes`: the note also lists the government calendar's holidays and 補假 that SpecialDays does not have (owner: note only, no effect on rosters); 常見問題 has one line about the note. Web only. Supersedes the "for the owner" line of the entry below. The table in web/src/holidayNote.ts ends 2027-12-31: add 2028 when it is announced (about mid 2027).

## 2026-12-27 (國定假日註釋)
- Branch `aceyyoung0926/holiday-notes`: every calendar that marks 國定假日 lists date + name under it (home week and six-week grid, 休假登記, 預排休, 排班, print / image); see DECISIONS. Web only: Pages on merge, no GAS deploy, no Sheet change. Not tested: real phones, a real Google login. 休假管理's own calendar has no special days in its answer, so it has no note.
- For the owner: SpecialDays has 12/25, 1/1, 2/5, 2/6, 2/7 only. The official 2027 calendar also has 2/4 小年夜, 2/8 初三, 2/9–2/10 補假, 2/28, 3/1 補假 and later days. Not added (it would change rosters and pay).

## 2026-12-25 (出勤異常 駁回 / 作廢 通知當事人)
- Branch `aceyyoung0926/attendance-notices`: two more kinds in PersonalNotices (出勤異常駁回, 出勤異常作廢); the message opens 出勤異常申請. Only actions after the deploy. Both 說明頁 say so.

## 2026-12-25 (補排年假可退回、給當事人的通知; PR 2 of 2 of "five small fixes")
- Live since 2026-12-25 (PR #155, GAS @107); follow-up PR #156 (GAS @108): no notice when a draft's 補排年假 is cancelled or changed before 發佈; both 說明頁 updated to match (`aceyyoung0926/faq-five-fixes`, web only). Branch `aceyyoung0926/undo-fill-and-notices`: 補排年假 is a version 退回 can undo; the person concerned sees on the home page what the 店長 / the 主管 changed. See DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas` (deploy:gas first). New tab PersonalNotices makes itself on the first notice; no setupSheets, no Rules, no new scope. To roll back: point the deployment at the old version AND push the old code (the triggers run HEAD); an old version's 退回 over a 補排年假 would leave the 年假. Not tested: real phones, a real Google login, the real Sheet.

## 2026-12-25 (代填、發佈文字、選單; PR 1 of 2 of "five small fixes")
- Live since 2026-12-25 (PR #154, GAS @106). Branch `aceyyoung0926/five-small-fixes`: 由主管代填 told apart from 由店長代填, 發佈 says whether mail really goes out, the ☰ menu ends above the 變身 bar; see DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas` (either order works). No setupSheets, no Rules, no new scope. PR 2 (undo of 補排年假, notices to the person concerned) follows on its own branch.

## 2026-12-25 (主管不在 on everybody's roster)
- Branch `owner-away-on-roster`: the 店長 and all colleagues see 主管不在 (date + time) on the phone week and the six-week grid; see DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas` (either order works; deploy:gas first). No setupSheets, no Rules, no new scope. Live since 2026-12-25 (PR #152, GAS @105). Both 說明 files describe it since the same day (web only, branch `owner-away-faq`). Not tested: real phones, a real Google login.

## 2026-12-25 (主管審核出勤異常、匯入班表只限主管)
- Branch `owner-reviews-attendance`: the 主管 decides / edits / voids colleagues' 出勤異常 like the 店長; 匯入班表 is the 主管's only. See DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas` (deploy:gas first). Both 說明 files go out with it. No setupSheets, no Rules, no new scope.

## 2026-12-25 (休早班／休晚班擋下自動公佈)
- Branch `half-day-blocks-auto-publish`: someone on the shift they are marked off stops 自動公佈, like whole-day leave; see DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas` (deploy:gas first; the triggers run HEAD, so the push already changes them). No setupSheets, no Rules, no new scope. The new 店長、主管說明 file goes out with it (merge after the backend, so the page never runs ahead of the rule). Check on 12/29 after 13:00.

## 2026-12-25 (協調詢問顯示假別)
- Branch `aceyyoung0926/coordination-kind`: colleagues asked by a 協調需求 see the applicant's kind of leave, in the app and in the mail; see DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas` (either order works). No setupSheets, no Rules, no new scope. Live since 2026-12-25 (PR #147, GAS @102); the FAQ was updated to match right after (web only). Not tested: real phones, a real Google login, the real Sheet, a real mail.

## 2026-12-25 (主管通知收進公告)
- Branch `aceyyoung0926/manager-notices`: the messages at the top of the 排班 page are shown once, can be closed (✕), then live behind 「公告」. Web only: Pages on merge, no GAS deploy, no setupSheets. Owner authorised merge + Pages. See DECISIONS. Not tested: real phones, a real Google login.

## 2026-12-25 (同事看得到假別)
- Branch `aceyyoung0926/show-leave-kinds`: every kind of leave, 請假單 included, is visible to colleagues; see DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas` (either order works). No setupSheets, no Rules, no new scope. Live since 2026-12-25 (PR #144, GAS @101); the FAQ was updated to match right after (web only). Not tested: real phones, a real Google login, the real Sheet.

## 2026-12-25 (額滿協調)
- Branch `aceyyoung0926/leave-coordination`: 協調需求 on full days, see DECISIONS + docs/leave-coordination.md. Owner authorised going live on 2026-12-25, real mail to the asked colleagues included. Order: `npm run deploy:gas`, then merge (Pages). setupSheets optional (adds the Rules row 協調回覆時限（小時） and the LeaveCoordination tab; default 24 and tab-on-first-request without it). Not tested: real phones, a real Google login, the real Sheet.
- Same branch: mail to the asked colleagues + deep link (see DECISIONS). No new scope, so no re-authorisation (send_mail since 2026-11-29, test mail received then). As soon as this GAS is live a 協調需求 sends REAL mail, though 寄送 Email 通知 = 否; to go live without mail, add the Rules row 寄送協調 Email = 否 first. Not tested: real MailApp. Outdated texts left alone: the FAQ answers q-full / q-fullnobody and the (switched-off) opening mail still say 請找店長 for a full day.

## 2026-12-24 (公告 button)
- Branch `aceyyoung0926/announcement-button`: home banners are shown in full once, then fold into the 「公告」 button of every title bar. Web only, no GAS deploy, no setupSheets. NOT authorised to merge yet. See DECISIONS. Not tested: real phones, a real Google login.

## 2026-12-24 (除夕晚班變灰)
- Branch `aceyyoung0926/closed-late-shift`: 晚班 of a 只開早班 day is grey on every roster picture and cannot be tapped / dropped on by the manager. Web only. NOT authorised to merge yet. See DECISIONS. Open: server-side refusal needs GAS.

## 2026-12-24 (加班紅字)
- Branch `aceyyoung0926/overtime-red-text`: people on 加班 are in red text on every roster picture + 預排休 「加」 + legends. Display only, web only: no GAS deploy, no setupSheets. Owner authorised merge + Pages. See DECISIONS. Open: phone home day cards (needs a GAS field).

## 2026-12-24 (初一初二一律年假底色)
- Branch `aceyyoung0926/lunar-new-year-leave` (PR #132; owner authorised merge + Pages). 特休 / 年假 lost their hatch everywhere (plain colour). Every 初一／初二 (加班日) cell wears the 年假 colour, with or without 加班; replaces #127. See DECISIONS 2026-12-24. Web only: Pages deploy on merge, no GAS deploy, no setupSheets. Open: phone home day cards are not coloured (would need a GAS field).

## 2026-12-22 (title-bar actions, 重新整理, F5 stays)
- Branch `aceyyoung0926/ui-header-refresh-behavior`: page actions out of ☰ into the title bar at every width, per-page refresh button, browser reload restores page + period / tab. Web only: no GAS deploy, no setupSheets. Owner authorised squash merge + Pages. See DECISIONS. Not tested on real phones / with a real Google login.

## 2026-12-21 (移除手排 / 取消手排)
- Branch `aceyyoung0926/remove-manual-shift`: title-bar 移除手排 (all red cells, two taps naming N) + 取消手排 in a red cell's edit bar; mark only (手動 -> 自動), shift and person kept; snapshot + AuditLog; 主管 only; drafts only. See DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas`. No setupSheets.

## 2026-12-21 (晚接早排在每週剛好 5 天之前)
- Branch `aceyyoung0926/late-early-before-week5`: SCORE_ORDER lateThenEarly above weekDeviation; weekNotes names 「避開晚班隔天接早班」; plan §3.5/§3.6 updated. See DECISIONS 「晚接早 before the exact week」. Owner authorised merge + Pages + `npm run deploy:gas` (scheduler runs in GAS). No setupSheets.

## 2026-12-21 (藥師排班 / 助理排班)
- Branch `aceyyoung0926/split-role-schedule`: two title-bar buttons replace 重新自動排班; each re-plans one role only; checks split 藥師 / 助理 / 共同; 退回 undoes one side. See DECISIONS. Live needs `npm run deploy:gas` (role param) + Pages. No setupSheets, no new tab / column.
- Simulation 1/11 period (read-only, 12 seeds): whole run pharmacist gaps avg 0.67; 藥師排班 / 助理排班 on an existing roster 0.33 each, other role unchanged 36/36; empty → 藥師 → 助理 0.33, 助理 → 藥師 0.42; no assistant gaps anywhere.

## 2026-12-21 (初一初二不要年假底色)
- Branch `aceyyoung0926/remove-holiday-annual-tint`: owner corrected #120 — 初一／初二 (加班日) cells must NOT show the 年假 colour. Removed the display part of #120 (roster screen, 主管排班頁, print/images, 預排休 page + sheet, legends); scheduling unchanged. Web only: Pages deploy, no GAS deploy, no setupSheets. Owner authorised merge + Pages deploy.

## 2026-12-21 (每班人數：一週七天各自設定)
- Branch `aceyyoung0926/requirements-per-weekday` (PR open, NOT deployed, sheet NOT written). Requirements 日別 now 週一…週日 (平日 still read as fallback). See DECISIONS. To go live after owner OK: `npm run deploy:gas` (GAS reads the new 日別) → run setupSheets (appends 週一…週日 rows with current values; no change) → put the owner's numbers in the Requirements rows (Tue–Fri ideal early 藥師助理 3, late 2). Order matters: a 週X row written BEFORE the deploy is ignored by the old GAS (old codec skips unknown 日別), so writing first is harmless but does nothing until deploy. Pages: no change.
- Backup of the live Requirements tab (2026-12-21, before any change): 平日 早 1/1 + 3/4, 晚 1/1 + 2/3; 週六 早 1/1 + 2/3, 晚 1/1 + 2/2; 週日 早 1/1 + 2/2, 晚 1/1 + 2/2 (藥師 + 藥師助理, min/ideal).

## 2026-12-21 (測試排班)
- Branch `aceyyoung0926/add-test-schedule-feature` (PR open, NOT deployed). 排班 page title bar 「測試排班」 (店長 + 主管): checks the roster on screen (staged drags included) with the scheduler's own rule code, lists 違反規則（必須改）／缺口／提醒 with fix suggestions, tap = jump to the cell; 全部符合 when clean; publish asks once more when 違反規則 remain. See DECISIONS 2026-12-21 測試排班. To go live: Pages deploy (enough for the button); `npm run deploy:gas` recommended so server edit warnings include the new rule `roleOverCap`. No setupSheets.
## 2026-12-21 (退回上一個版本 + 偏離說明先不顯示)
- Branch `aceyyoung0926/shift-scheduler-two-changes`. Owner: hide the 偏離說明 under the 排班 grid (screen / print / images; RosterNotes still written; Rules 顯示偏離說明 = 是 brings it back), and a 「退回上一個版本」 button beside 重新自動排班 (snapshot before every 自動排班 / 重排 / 手動調整 / 拖曳後儲存 in the new RosterSnapshots tab, 10 per period, one step per 退回, two-tap confirm naming time + action + who; 主管 only; drafts only). See DECISIONS 2026-12-21 「退回上一個版本」. Needs setupSheets (Rules row 顯示偏離說明 + RosterSnapshots tab; both are also fine without it: default 否, tab created on first write) + `npm run deploy:gas` + Pages deploy.
- Open for the owner: 測試排班's 提醒 list still shows the week-target lines with the stored reasons (a different panel, only when 測試排班 is pressed); 補排年假 / 請假單 roster changes are not snapshotted.

## 2026-12-21 (國定假日那週正規班減少 + 每週剛好 5 天 + 初一初二年假底色 + 重排保留手動格子)
- Branch `aceyyoung0926/holiday-week-reduce-regular` (PR open, NOT deployed). See DECISIONS 2026-12-21. To go live: `npm run deploy:gas` (scheduler, stats, autoSchedule run in GAS) THEN Pages deploy (legends, colours, confirm text). No setupSheets, no new Rules row. This machine has no .env / .clasp.json: run `bash scripts/setup-wizard.sh` once (or deploy from the machine that has them).
- Also in the PR: re-run keeps 手動 cells; RosterNotes tab + 偏離說明 under the 排班 grid (print/images include it). Running setupSheets is optional (the tab is created on first write).
- Simulation on real data (read-only, not committed): scratchpad harness feeds Sheet values through SheetRepository → buildSchedulerInput → schedule. Open for the owner: kind 國定假日 week reduction; does 初一／初二 count against 年假 days; pharmacist cover in the 初一 week is tight.

## 2026-12-21 (深色／淺色切換)
- Branch `aceyyoung0926/add-dark-light-mode`: owner wants every page / role to switch light/dark from a button next to the name, default dark. Before: the app only followed the system (`prefers-color-scheme`), no switch. Now `web/src/theme.ts`: ☀︎/☾ button right of `.who` in every title bar (corner button `.theme-fab` on pages without one: sign-in, errors), choice in localStorage `ui-theme` per device, default dark (system setting ignored). Inline script in index.html sets `<html data-ui-theme>` before first paint. Dark CSS (style.css + leavePaletteCss) = `:root:not([data-ui-theme="light"])` inside `@media not print`, so print / images stay light. 顏色與格線設定 preview starts in the app's current mode. Phone header: gaps 4px, toggle 24px; two-row period headers use a 36px ☰. Checked in headless Chrome 390x844 (demo) as 同事 / 主管, every page both modes: no sideways scroll, name never clipped; only 主管不在 header grows one subtitle line with the 4-char demo name. Web only: Pages deploy.
## 2026-12-15 (移除舊「打卡手機」發核准碼頁)
- Branch `aceyyoung0926/remove-binding-code-page` (PR open, not deployed): removed the 打卡手機 page, its menu entry, actions phoneBindings / issueBindingCode / decidePhoneBinding, the BindingCodes + PhoneBindings tab definitions and repo methods, Rules 綁定碼有效（分鐘）, RandomSource / sha256 (only used for codes), demo seed phones, their tests. Kept untouched: 手機核准 page, banner (`bindingApproval`), BindingRequests / BindingDecisions / BoundDevices / DeviceRevocations. Checked punch-clock docs + code: nothing there uses BindingCodes or PhoneBindings (its binding_codes table is dropped in v8). To go live: `npm run deploy:gas` + Pages deploy; setupSheets no longer creates the two tabs. Owner may delete the BindingCodes / PhoneBindings tabs and the Rules row 綁定碼有效（分鐘） by hand (data was not touched).
## 2026-12-15 (拖放慢 30 秒 → 暫存 + 儲存)
- Branch `aceyyoung0926/own-pr-until-ready-4` (PR open, NOT deployed). Drops are staged locally (instant), saved with 儲存 as ONE `adminApplyRosterChanges` request; manual edits use `lite`. See DECISIONS 「drag-and-drop is STAGED」. To go live: `npm run deploy:gas` (new action + `checkInput` in adminDraft) THEN Pages deploy; no setupSheets. After deploy: run showPerfLog and compare `adminApplyRosterChanges` / `adminEditRoster` with the old `adminEditRoster` ×2 per drop. Not tried in a real browser / phone.
## 2026-12-15 (排班格拖曳換班)
- Branch `aceyyoung0926/own-pr-until-ready-3` (PR open, web only, not deployed): drag a worked cell to the same person's free day on the 排班 grid (see DECISIONS 「drag-and-drop shift move」). Not tried in a real browser / phone yet. To go live: Pages deploy only.
## 2026-12-14 (變身 / 還原 按鈕，取代連按 10 次)
- Branch `aceyyoung0926/mullet` (PR open, web only, not deployed): see DECISIONS 「變身 / 還原 button」. Header button left of the name, 主管 only (real session), 變身 opens the picker, 還原 returns at once; tap counter deleted; banner's own button removed. To go live: Pages deploy only.
## 2026-12-21 (主按鈕放在名字左邊)
- Branch `aceyyoung0926/shift-scheduler-ui-adjustments` (PR open, web only, not deployed). Owner (秉中): 「排班」 button next to the name on an unpublished period, and every page's main action in that spot. `ToolButton.primary` / `data-primary` marks it; `collapseHeaderTools` keeps the first marked button out of the ☰ menu and places it immediately left of `.who` (class `head-primary`). Same element, so handlers, disabled, 2-step confirm labels unchanged; never twice. Mapping in DECISIONS. Phone (≤480px): headers with ✕ + ◀ ▶ (排班, 統計) and 預排休 (早/晚/全部) now use two rows (buttons + name, then the title) instead of a title squeezed into a 44px column (預排休 header was 177px before). Checked in headless Chrome (demo) at 390x844 light + dark as 主管 / 店長 / 同事, and 1280 as 主管. To go live: Pages deploy only. Also: header z-index 1 → 3, because the roster's sticky name column (z 1, later in the DOM) drew over the title bar when scrolled (was so on main too). Open question for the owner: they expect 重新自動排班 to keep manual cells, but `autoSchedule` replaces every regular cell (only 補班 kept); the confirm text says so (unchanged).

## 2026-12-14 (預排休 按鈕移到標題列)
- Branch `aceyyoung0926/pre-leave-title-bar` (PR open, web only, not deployed). Owner: 「主管頁面把預排休也整合進標題」. The 預排休 page itself already had 列印 A4/A3 / 下載圖片 in the title bar and has no other page-level buttons (only ◀ ▶ period nav and the 早/晚/全部 switch, both already in header/panel), so nothing to move there. What was still in the body: the 「預排休」 entry button on the 排班 page (now first button of the title-bar toolbar, left of 自動排班; `preLeaveToolHtml`) and on the 休假管理 page (now a one-button toolbar in its title bar; `preLeaveToolsHtml`). Both in rosterTools.ts, tested in rosterTools.test.ts.
- NOT changed, for the owner to decide: the home screen 「預排休」 panel (main.ts `preLeaveShortcutHtml`, plus footer button); in-body actions on 出勤 (代填申請, 批次核准), 年度統計 (CSV downloads), 休假管理 (核准/退回/代登記), 主管不在 (新增/儲存). These are form actions or per-row actions, not page-level roster tools, so I left them.

## 2026-12-14 (年假重做：年假季、年假區、補排年假)
- Branch `aceyyoung0926/annual-leave-season` (PR open, not deployed). Replaces #96: 自動排班 no longer places 年假; 年假季 = 初一 ± N weeks (Rules `年假季：初一前／後幾週`, 6/6); 年度統計 → 請假 tab has a 「年假」 section (剩餘 / 已預排 / 本季保留 / 待補, 主管 edits); 排班 title bar has 「補排年假」 (主管, draft only) with a popup; 每期上班天數 target = 30 − every leave day − 2 for 初一/初二 (Rules `每期上班天數：扣指定休假`, default 否 = #98 reading, 是 deducts 指定休假 too). See DECISIONS. To go live: run setupSheets FIRST (AnnualQuota gets the 本季保留 column, Rules get 3 rows: 年假季：初一前幾週 / 初一後幾週 / 每期上班天數：扣指定休假), then `npm run deploy:gas` + Pages deploy. The old Rules row 預設剩餘年假天數 and old #96 AnnualQuota rows are ignored (not deleted). Not looked at in a real browser.
## 2026-12-14 (主管：自動排班 / 發佈 移到標題列)
- Branch `aceyyoung0926/manager-header-action-buttons` (PR open, web only, not deployed): on the 排班 page the 主管's [重新自動排班 / 自動排班] [發佈] now sit in the sticky title bar left of 列印 A4 / A3 / 下載圖片 (`scheduleActionsHtml` in rosterTools.ts); the old `.actions` row under the status panel is gone. Same handlers (data-auto / data-publish, two-step confirm, busy disabled). Compact bar labels (`確定重排？` / `確定發佈？`); the long warning (overwrites the draft incl. manual adjustments; publish requirements: gaps / violations / 會寄信給全體) shows as an over-note in the status panel. 發佈 is disabled (not hidden) when there is no draft; nothing shown to 店長 / 員工 / 模擬使用者 as a non-主管 (`canSchedule = viewer.isOwner`) or when the period is published. Other roster pages (main, 預排休) never had these actions. Checked at 1536x864 (one line) and 390px (wraps under the title). To go live: Pages deploy only.
## 2026-12-14 (剩餘年假天數 + 自動排年假)
- Branch `aceyyoung0926/annual-leave-quota` (PR open, not deployed): 預排休 rows show 「年假 −N＋ 已排M・待排K」 (主管 edits, default 2), system places only max(0, remaining − manual) 年假 on the highest-surplus days at 自動排班 (來源 = 自動分配年假, replaced each run, manual untouched), warnings for over-use / shortfall. See DECISIONS + plan doc. To go live: run setupSheets FIRST (adds AnnualQuota tab, LeaveRequests 來源 column, Rules 預設剩餘年假天數), then `npm run deploy:gas` + Pages deploy. Not looked at in a real browser yet.
## 2026-12-14 (晚班人數上限 4 人)
- Branch `aceyyoung0926/evening-shift-headcount-rule` (PR open, not deployed): Rules `晚班人數上限` (default 4; setupSheets adds the row). Auto-schedule never exceeds it (unmet min → 缺口); manual edits / 預排休 sign-ups warn in red; staff self-service late overtime refused when over; 違規 list shows 「晚班超過 N 人」; 人數 row abnormal (藥師+助理 red) when late total > cap, legend note updated. See DECISIONS. To go live: Pages deploy + `npm run deploy:gas` + run setupSheets (adds the Rules row; before that the default 4 applies anyway).
## 2026-12-14 (參與排班 = 否)
- Branch `aceyyoung0926/non-rostered-staff` (PR open, not deployed): Staff column 參與排班 = 否 keeps a test account (s13 測試員工) off the roster, grids, headcounts, stats, caps and 加班; leave / forms unaffected. Owner must fill that cell for s13 after `setupSheets` adds the column. See DECISIONS. To go live: `npm run deploy:gas` + run setupSheets + Pages deploy (draft `staff` API field unchanged).
## 2026-12-14 (月份顏色只在日期列)
- Branch `aceyyoung0926/remove-weekday-header-color` (PR open, web only, not deployed): 單月/雙月 colour now only on the 日期 row (月日). 週 row (預排休 both grids, six-week + 排班 grids, print, PNG incl. 預排休 image) = neutral: no month class/fill, plain ink, red weekend bottom strip removed (CSS rule + `SheetCell.underline` deleted); weekends are told apart by the existing body-column tint. 特殊日 row never used month colours. Header-tap highlight (`pl-lit`) still tints the 週 cell. Settings page note updated (preview uses the same renderers). Tests in tests/monthColors.test.ts + printSheet.test.ts. To go live: Pages deploy only.
- Same PR, added: 異常人數文字 colour (`alert: {color, darkColor, alpha}` in the appearance Rules row; defaults #c0392b / dark #e74c3c / 100, auto dark = light colour mixed 35% white; validated like months). Drives the abnormal 藥師+助理 text on 人數 (six-week + 排班 grids, print, PNG), 預排休 休假人數 row (`.pl-alert`, no longer `.pl-bad`) and the legend swatches. No separate fill: the cell tint is the same colour at 15% of its opacity (`ALERT_TINT`, `COUNT_ALERT` in leavePalette is mutated in place; screen cells get text colour only, as before — tint is print/PNG/legend). Settings page: new card + preview (sample has normal and abnormal days). Tests: tests/alertColor.test.ts.
## 2026-12-14 (預排休 休假人數：異常才拆分)
- Branch `aceyyoung0926/preleave-count-abnormal` (PR open, web only, not deployed): the 預排休 page's two rows 藥師休假 / 助理休假 became ONE row 休假人數 (same as the print / PNG sheet): normal day = total only, abnormal = red `藥師+助理` (print/PNG: COUNT_ALERT fill + legend 「休假人數異常」). Abnormal = `leaveCountOn(view,i).over` in src/app/preLeave.ts = pharmacists off > 每日休假上限：藥師 OR assistants off > 助理 cap (平日/週末) — the very condition of the red per-day warning (`preLeaveWarnings().days` now uses the same function). Whole-day leave of any kind (休/特休/年假) counts.
## 2026-12-14 (列印 / 圖片版面：日期週分列、人數只顯示異常拆分)
- Branch `aceyyoung0926/print-header-layout` (PR open, web + one optional field in the grid API, not deployed): owner feedback on the printed sample (date header cramped). Print / exported images / 預排休 sheet / on-screen six-week + 排班 grids now share one header: 日期 row (day; M/D on first day and the 1st), 週 row (weekday, weekend strip on its bottom edge), and a 特殊日 row (除夕 / 初一 / 假 / 早 / 加) only when the period has special days (`dateHeaderRows` in printSheet.ts, `specialMark` in rosterCell.ts). Section titles ("早班 07:30–…") have their own band + spacer row. Name column 60, day column 31 sheet px.
- 人數 row: normal day = total only; abnormal = `藥師+助理` + red (`countLabel` in rosterCell.ts → `countFlag` in src/scheduler/days.ts). Abnormal = a role below `needOn().min` (same as the red 缺口 / `gapsOf`; also covers no pharmacist) OR a role above its ceiling (holiday = min, 除夕 late shift = 0; overtime days and ordinary days have no ceiling). New `ShiftGrid.maxs` (manager only, optional) from `capsOn`; without mins/maxs (colleague view / old cache) only "people but no pharmacist" is flagged. Legend note 「人數：正常顯示總數，異常顯示 藥師+助理」.
- Verified in headless Chrome with 13 staff × 42 days (temporary harness, not committed): A4 and A3 print-to-PDF = 1 page each, PNG export, on-screen grid; no overlap / clipping. To go live: Pages deploy + `npm run deploy:gas` (maxs field; without it the screen/print fall back to the no-pharmacist rule).
## 2026-12-14 (主管班表頁：標題列「列印 / 下載圖片」)
- Branch `aceyyoung0926/manager-schedule-page-feature` (PR open, web + one optional field in the grid API, not deployed): every roster page of the 店長 / 主管 has 列印 A4 / 列印 A3 / 下載圖片 inside the sticky title bar (`web/src/rosterTools.ts`): main six-week page (wide), 排班 page (moved up from below the grid; disabled when the period has no roster), 預排休 page (follows the 早班 / 晚班 / 全部 filter and the saved palette: `web/src/preLeaveSheet.ts`, one image `預排休-<班別>-<start>_<end>.png`). Ctrl+P prints the roster on those pages (`setCtrlPrint` in printSheet.ts, `beforeprint` mounts `#print-root`; print CSS hides the page only when `#print-root` exists, so other pages print normally instead of blank). Phone portrait main page (week cards) has no tools; use 排班 / 預排休. 員工 views unchanged. `PeriodSummary.status` (optional) added so a printed unpublished grid says 草稿. Checked in headless Chrome at 1536x864 (grid bottoms unchanged: main 849, 排班 827). To go live: Pages deploy + `npm run deploy:gas` (status field).
## 2026-12-14 (單月 / 雙月日期顏色)
- Branch `aceyyoung0926/month-date-colors` (PR open, web + Rules JSON only, not deployed): the 顏色與格線設定 page has two more pickers, 單月日期 (odd months) / 雙月日期 (even months); defaults blue #4584d3 / orange #f5c040 (dark twins #2f5d9e / #8f6a14), ink auto black/white. Saved in the same Rules row under `months` (old rows without it still read; sanitizeAppearance validates #rrggbb). Applied via `th.mo-odd|mo-even` (CSS vars `--mo-*` from leavePalette) on 預排休 date + weekday rows, six-week / 排班 grid headers, and `monthHead()` in the print / image header. Weekend = 3px red strip along the header's bottom edge (the ink stays exact); special days (除夕/初一/初二) keep their own fill in 預排休 and their tag in the grid. Preview sample period now 1/25–2/7 (crosses 1/31→2/1). Opacity: every colour (kinds, 不排此班, months, grid line) has `alpha` 0–100 (default 100, old rows = 100, validated integer server-side); slider per card; rendered as `rgb(r g b / a)` in CSS vars / canvas strings; ink = `inkOver()` against the real surface (white light/print, #1e2328 dark). Tests: tests/monthColors.test.ts. To go live: Pages deploy only.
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
- The older codes flow (#42, PhoneBindings) was retired by punch-clock#35 and removed here on 2026-12-15 (see below).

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

## 2026-12-14 (每期上班天數: exact regular days per person)
- Branch `aceyyoung0926/period-day-cap` (PR open, not deployed): owner report "陳佳苓排了 31 天". Cause: the weekly target ignored 加班 days while the weekly limit (6) counted them, and nothing limited the period total, so 30 regular + 加班 drifted to 31. Owner's final rule: each person works EXACTLY `每期上班天數` (Rules, default 30 = 5 × 6 weeks, scaled by weeks) − 特休 − 年假 REGULAR days; 加班 days are on top (30 + 1 = 31 is correct). Weekly counts are flexible 4–6 (Rules `每週上班下限`, default 4; 6 stays the legal max).
- Scheduler: hard ceiling (`periodDaysOver` blocker in RosterState), top-up pass (`topUpPeriodDays`), new top score term `totalDeviation` and `weekOutOfBand` (after missingTotal); relocate / top-up moves in improve. Checker: `periodDaysOver` (day that goes over), `periodDaysUnder` (person-level, last day), `weekDaysUnder`. Stats: 正規／目標 + 請假 columns (screen, print, PNG). Demo 3 seeds (12 people, 6 leave each, 年假 for two, 2 加班 on 初一): every person exactly on target, max/min deviation 0, gaps 1/5/1 (the random leave days clash on pharmacists).
- Deploy: GAS (`npm run deploy:gas`) + merge for Pages; Rules rows `每期上班天數` / `每週上班下限` are created by setupSheets (code uses the defaults until then).

## 2026-12-14 — 週末早／晚班人數上限
- Branch `aceyyoung0926/weekend-shift-caps` (PR open, not deployed): hard caps 4 early / 3 late on Saturday and Sunday (Rules rows 週末早班人數上限 / 週末晚班人數上限). Scheduler, checker (`weekendOverCap`), manual-edit warning, staff overtime refusal, 預排休 warning and the red 人數 display all go through `totalCapOn`. 690 tests (new: tests/scheduler/weekendCap.test.ts, tests/weekendCapRules.test.ts, additions in overtime / rosterAdmin / countFlag).
- Needs: run setupSheets (creates the two Rules rows) before/with `npm run deploy:gas`; merge for Pages.
- 2026-12-14: 本期統計 now has separate 特休 and 年假 columns next to 請假 (on-screen table `web/src/stats.ts` and the 統計 PNG `buildStatsSheet`); no setupSheets needed, no server change. Branch `aceyyoung0926/own-pr-until-merge-2`.

- 2026-12-14: stats 請假 column renamed 預排休 (指定休假 only; 特休／年假 separate). PR pending merge; see DECISIONS.

## 2026-12-14 (hidden 模擬使用者 entry)
- Branch `aceyyoung0926/mussel` (PR open, web only, not deployed): footer 模擬使用者 button removed; 10 quick taps on the header name open the picker (主管 only), 10 taps while acting return. Banner exit kept. Tests: tests/tapCounter.test.ts.
- 2026-12-14: 本期統計 預排休 > 6 days → red cell (screen `td.over` + PNG fill), branch `aceyyoung0926/pre-leave-over-red`. No server change, no Rules row.

- 2026-12-14: 年假 counting window = whole periods from the period containing the season start (11/30 period now counted for the 12/26 season); caption in the 年假 section. Server + web; GAS deploy needed for the numbers, Pages for the caption. Branch `aceyyoung0926/guitarfish`.

- 2026-12-14: 標題欄選單 — all title-bar actions + 變身 / 還原 collapse into one ☰ 選單 button at the top-left (web/src/toolsMenu.ts, tests/toolsMenu.test.ts). Web only, no server / Sheet change; Pages deploy after merge. Verified in headless Chrome (closed by default, opens with focus, Esc / outside close, 390px layout).

- 2026-12-14: 選單「前往」區 — the whole bottom button row (footer) is gone for every role; its entries (+ 首頁) are now the top section of the ☰ menu on every page, the page's actions below a separator (web/src/navMenu.ts, toolsMenu.ts, main.ts `openPage` / `closeSubPage`; tests/navMenu.test.ts, 740 tests). Web only, no server / Sheet change; Pages deploy after merge. Verified in headless Chrome.

- 2026-12-14: 本期統計 red cells now = 預排休 + 特休 > 6 (both cells red; 年假 not counted), screen + 統計 PNG share `preLeaveOver(designated, special)`. Web only, no server / Sheet change; Pages deploy after merge. Branch `aceyyoung0926/elephantfish`.
## 2026-12-14 (首頁橫幅可點：手機核准)
- Branch `aceyyoung0926/chinook` (PR open, web only, not deployed): the home banners (incl. pinned 「有 N 筆打卡手機待核准」) had lost their click handlers when the footer row moved into the 前往 menu (#111); they now render as `<button data-nav="…">` via `web/src/bannerHtml.ts`, so the existing `data-nav` handler opens the page. ≥44px touch target, focus ring. Tests: tests/bannerHtml.test.ts. To go live: Pages deploy only.
## 2026-12-14 (已綁定手機 / 移除綁定)
- Branch `aceyyoung0926/albatross` (PR open, not deployed): 手機核准 page tab 「已綁定手機」 (grouped by name, search, 移除綁定 with confirm + optional reason). New tabs `BoundDevices` (host → IMPORTRANGE A2:H, uncached) and `DeviceRevocations` (appended here, host reads A2:G); actions `boundDevices` / `revokeBoundDevice`, AuditLog `手機移除綁定`. Needs the punch-clock side (sync + revocation apply) to do anything. To go live: `npm run deploy:gas` + run setupSheets + the two IMPORTRANGE formulas + Pages deploy. See docs/binding-approval.md.

## 2026-12-15 (還原 reachable while acting)
- Owner report: could not find 還原 while impersonating. Cause: the bottom #acting-bar only said "press the top-right 還原", but since #110/#111 that button lives inside the ☰ menu and pages without a title bar had none. Fix: the fixed bar (every page, every acted role, mobile) now has its own 還原 button (`data-morph`, same handler, 44px target) + "目前以 <name> 身分檢視"; hidden in print. Bar only exists while the real 主管 is acting; server checks unchanged. Web only; Pages deploy after merge. Tests: tests/morphButton.test.ts.
## 2026-12-21 (剩餘年假調整量 UI + 補排年假補滿 + 稽核)
- Branch `aceyyoung0926/annual-adjust-ui` (PR open, NOT deployed). 年假 section edits the ＋／− adjustment and shows 自動 / 調整 / 剩餘; red warning for AnnualQuota rows the system ignores (年假 section, 預排休, 補排 popup); 補排 popup default = 待補; AuditLog 「補排年假：要求」 row with requests and shortfall reasons. See DECISIONS. To go live: `npm run deploy:gas` + Pages deploy (no setupSheets). Sheet checked read-only 2026-12-21: AnnualQuota = one row 年假季:2027-02-06 / s01 / 1 → 1/11 期 s01 剩2已排2, s02/s03 剩0, s04~s12 剩1已排1, 待補 all 0.

## 2026-12-24 (員工自選休早班 / 休晚班)
- Branch `aceyyoung0926/leave-half-day-options`: 休假登記 page gets 休早班 / 休晚班 next to the leave kinds, own days listed as 全天休 / 休早班 / 休晚班 with the used / cap count. Tests: tests/shiftOff.test.ts, sheetRepositoryCache. Deploy order: `npm run deploy:gas` first (only adds actions / fields, old pages keep working), then merge for Pages. No setupSheets; Rules rows optional.

## 2026-12-24 (預定公佈自動公佈)
- Branch `aceyyoung0926/auto-publish`: rosters publish by themselves at 預定公佈 (1/11 期: 12/29 13:00). Owner authorised merge + deploy the same day. No setupSheets, no new trigger, no new scope. Tests: tests/autoPublish.test.ts. Check on 12/29 after 13:00: Periods status 已發佈 and the AuditLog row by 「系統自動公佈」.

## 2026-12-24 (未公佈期別的日曆)
- Branch `aceyyoung0926/unpublished-calendar` (PR open, NOT merged or deployed): colleagues can open unpublished and coming periods on the grid, the week view and 每期統計 (which says there are no statistics yet). Tests: tests/upcoming.test.ts. To go live: `npm run deploy:gas` + merge for Pages, in either order (the feature shows once both are done). No setupSheets, no Rules or Sheet change.

## 2026-12-25 (額滿 per role)
- Branch `feat/day-full-by-role`: 額滿 per role on the colleagues' unpublished calendar (grid + week) and on 預排休 (+ 超額). See DECISIONS. Owner authorised merge + Pages + `npm run deploy:gas` (the colleagues' part needs the GAS field; either order is safe). No setupSheets, no Rules or Sheet change. Not tested: real phones, a real Google login.

## 2026-12-25 (常見問題)
- Branch `aceyyoung0926/faq-page` (PR open, NOT merged or deployed): 常見問題 in ☰ for every role and on both signed-out screens; the page is `web/public/faq/index.html`. Web only: Pages deploy after merge, no GAS / Sheet / setupSheets. Tests: tests/faqPage.test.ts (also runs sw.js with fake globals). Not tested: real phones (iOS / Android installed app).

## 2026-12-25 (問題回報)
- Branch `aceyyoung0926/add-issue-reporting`: 問題回報 for everyone + 問題回報處理 for 店長 / 主管, see DECISIONS + docs/issue-reports.md. The owner authorised going live on 2026-12-25 (PR #142): `npm run deploy:gas`, then merge for Pages. PR #140 is NOT part of it. The red line about something missing now goes away as soon as typing starts. LIVE since 2026-12-25: backend @99, merge a4c1a87. No setupSheets, no new scope, no Rules row. Not tested: real phones, the real Sheet / Drive.

## 2026-12-25 (額滿協調)
- PR #140 is LIVE since 2026-12-25: backend @100, merge 496fd96. See DECISIONS + docs/leave-coordination.md.

## 2026-12-25 (問題回報: screenshots)
- Branch `aceyyoung0926/issue-screenshot-wording`: wording asks for screenshots, own shrink rule for 問題回報 so small text stays readable, long screenshots scroll when opened, new 常見問題 file. The owner authorised merge. Web only: Pages deploy after merge, no deploy:gas. Not tested: real phones, a real upload to Drive.

## 2026-12-25 (店長、主管說明)
- Branch `aceyyoung0926/manager-guide`: 店長、主管說明 in ☰ for the 店長 / 主管 only, page `web/public/faq/manager/index.html`; see DECISIONS. Owner authorised merge + Pages. Web only: no GAS deploy, no Sheet, no setupSheets. Not tested: real phones, a real Google login.
