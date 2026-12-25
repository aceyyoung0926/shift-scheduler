import { countReturned, countWaiting } from './attendance';
import { countApprovable } from './bindingApproval';
import { issueNotices } from './issues';
import type { Viewer } from './auth';
import { countReturnedLeaveForms, countWaitingLeaveForms } from './leaveForms';
import { checkForAutoPublish } from './autoPublish';
import { currentWindow, managedWindow, type RegistrationWindow } from './leave';
import { autoPublishState } from './rosterAdmin';
import { coordinationNotices } from './coordination';
import { getLeaveOverview } from './leaveAdmin';
import { personalBanners } from './personalBanners';
import { publishDueText, taipeiDate, when } from './notify';
import type { Period } from '../domain/types';
import type { Deps } from './ports';
import { loadRules } from './rules';
import { balanceText, lowAccounts } from './timeBank';

export interface Banner {
  kind: 'registering' | 'confirming' | 'upcoming' | 'pending' | 'returned' | 'timeBank' | 'approval' | 'coordination' | 'personal';
  text: string;
  /** Page the banner opens when tapped. */
  opens: 'leave' | 'adminLeave' | 'adminRoster' | 'attendance' | 'adminAttendance' | 'timeBank' | 'adminTimeBank' | 'leaveForms' | 'adminLeaveForms' | 'bindingApproval' | 'issues' | 'adminIssues' | null;
}

const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** 「12/29（二）13:00 自動公佈」, or why it did not happen; plus the reminder to plan again after 截止. */
function managerPublishText(deps: Deps, w: RegistrationWindow, stored: Period | undefined): string {
  const period = stored ?? { id: w.periodId, startDate: w.startDate, endDate: w.endDate, status: 'scheduling' as const };
  const { on, done, notReplanned } = autoPublishState(deps, period, w);
  const replan = notReplanned.length ? '；截止後還沒有重新排班' : '';
  if (!on || done || deps.clock.today() >= w.startDate) return `預定 ${when(w.publishesAt)} 公佈，請主管按「發佈」${replan}`;
  if (deps.clock.now() < w.publishesAt) return `${when(w.publishesAt)} 自動公佈${replan}`;
  const { reasons } = checkForAutoPublish(deps, period);
  if (!reasons.length) return `系統即將自動公佈${replan}`;
  return `沒有自動公佈：${reasons[0]}${reasons.length > 1 ? ` 等 ${reasons.length} 筆` : ''}${replan}`;
}

/** Reminder banners for the top of the home page. */
export function getBanners(deps: Deps, viewer: Viewer): Banner[] {
  const rules = loadRules(deps.repo);
  const cw = currentWindow(deps, rules);
  const mw = managedWindow(deps, undefined, rules);
  const leavePage = viewer.isAdmin ? 'adminLeave' : viewer.staffId ? 'leave' : null;
  const out: Banner[] = [];

  if (cw.state === 'open') {
    const days = Math.round((Date.parse(taipeiDate(cw.closesAt)) - Date.parse(deps.clock.today())) / 86_400_000);
    const left = days <= 0 ? '今天截止' : `剩 ${days} 天截止`;
    out.push({
      kind: 'registering',
      text: `下期（${md(cw.startDate)} 起）休假登記開放中，${left}（${when(cw.closesAt)}）`,
      opens: leavePage,
    });
  }

  if (mw.state === 'closed') {
    const period = deps.repo.listPeriods().find((p) => p.id === mw.periodId);
    if (period?.status !== 'published') {
      out.push({
        kind: 'confirming',
        text: viewer.isAdmin
          ? `下期（${md(mw.startDate)} 起）班表尚未發佈，${managerPublishText(deps, mw, period)}`
          : `下期（${md(mw.startDate)} 起）班表確認中，${publishDueText(deps, mw)}`,
        opens: viewer.isAdmin ? 'adminRoster' : null,
      });
    }
  }

  if (!out.length && cw.state === 'before') {
    out.push({ kind: 'upcoming', text: `下期（${md(cw.startDate)} 起）休假登記 ${when(cw.opensAt)} 開放`, opens: null });
  }

  // The 店長 and the 主管 both approve leave.
  if (viewer.isAdmin) {
    const pending = getLeaveOverview(deps, mw.periodId).pending.length;
    if (pending) out.push({ kind: 'pending', text: `有 ${pending} 筆休假待核准`, opens: 'adminLeave' });
  }
  // 協調需求 of full days: to answer (asked colleagues), to decide (店長 / 主管), and the applicant's results.
  const co = coordinationNotices(deps, viewer);
  if (co.toDecide) out.push({ kind: 'pending', text: `有 ${co.toDecide} 筆協調不成待處理`, opens: 'adminLeave' });
  if (co.toAnswer) out.push({ kind: 'pending', text: `有 ${co.toAnswer} 筆協調需求等你回覆`, opens: 'leave' });
  for (const text of co.results) out.push({ kind: 'coordination', text, opens: 'leave' });

  // What the 店長 / the 主管 changed for this person (own rows only).
  out.push(...personalBanners(deps, viewer));

  // 出勤異常申請: the 店長 and the 主管 both review (the 店長本人's own: only the 主管); colleagues fix returned ones.
  const waiting = countWaiting(deps, viewer);
  if (waiting) out.push({ kind: 'pending', text: `有 ${waiting} 張出勤異常申請待審核`, opens: 'adminAttendance' });
  const returned = countReturned(deps, viewer);
  if (returned) out.push({ kind: 'returned', text: `有 ${returned} 張出勤異常申請被退回，請修改後重送`, opens: 'attendance' });

  // 請假單: the 店長 decides; colleagues fix returned ones.
  const waitingLeave = countWaitingLeaveForms(deps, viewer);
  if (waitingLeave) out.push({ kind: 'pending', text: `有 ${waitingLeave} 張請假單待審核`, opens: 'adminLeaveForms' });
  const returnedLeave = countReturnedLeaveForms(deps, viewer);
  if (returnedLeave) out.push({ kind: 'returned', text: `有 ${returnedLeave} 張請假單被退回，請修改後重送`, opens: 'leaveForms' });

  // 手機核准: an approver is reminded while phones wait for them (pinned at the top by the PWA).
  const phones = countApprovable(deps, viewer);
  if (phones) out.push({ kind: 'approval', text: `有 ${phones} 筆打卡手機待核准`, opens: 'bindingApproval' });

  // 問題回報: new ones for the 店長 / 主管; an answer or progress for the reporter ('upcoming' = just news, nothing to do).
  const issues = issueNotices(deps, viewer);
  if (issues.toHandle) out.push({ kind: 'pending', text: `有 ${issues.toHandle} 筆問題回報未處理`, opens: 'adminIssues' });
  if (issues.answered) out.push({ kind: 'upcoming', text: `有 ${issues.answered} 筆問題回報有新回覆或新進度`, opens: 'issues' });

  // 預存時數 below the Rules threshold: the person and the 店長 / 主管 (who schedule 補班).
  // Only the people concerned pay for the ledger (it reads the Punches tab, which is never cached).
  const concerned = viewer.timeBank === true || viewer.isAdmin;
  const low = concerned ? lowAccounts(deps) : [];
  const mine = low.find((a) => a.staffId === viewer.staffId);
  if (mine) out.push({ kind: 'timeBank', text: `預存時數${balanceText(mine.balance)}，請和店長安排補班`, opens: 'timeBank' });
  if (viewer.isAdmin) {
    const others = low.filter((a) => a.staffId !== viewer.staffId);
    if (others.length) {
      out.push({
        kind: 'timeBank',
        text: `${others.map((a) => `${a.name}${balanceText(a.balance)}`).join('、')}：預存時數不足，請安排補班`,
        opens: 'adminTimeBank',
      });
    }
  }
  return out;
}
