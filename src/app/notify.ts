import { ruleCutoffs } from './visibility';
import { weekdayIndex } from '../domain/dates';
import { isRostered, type IsoDate, type LeaveType, type Period, type PeriodStatus, type Staff } from '../domain/types';
import { MANAGER_EMAIL_RULE, accountEmails, managerNoticeEmails } from './auth';
import { currentWindow, managedWindow, type RegistrationWindow } from './leave';
import { ownerDigest } from './formNotices';
import { getLeaveOverview } from './leaveAdmin';
import type { Deps, Mail, Mailer, NoticeRecord } from './ports';
import { autoPublishOn, loadRules } from './rules';

// The registration timetable runs itself: a time-driven trigger calls
// runSchedule every few minutes. Each run moves period statuses forward and
// sends whichever notices are due. Every email is recorded per recipient
// (Notifications tab), so re-runs and overlapping runs never send twice.

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
export const TYPE_NAME: Record<LeaveType, string> = { designated: '指定休假', special: '特休', annual: '年假' };

/** Taipei calendar date of an instant. */
export const taipeiDate = (ms: number): IsoDate => new Date(ms + 8 * HOUR_MS).toISOString().slice(0, 10);
const md = (date: IsoDate) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const mdw = (date: IsoDate) => `${md(date)}（${WEEKDAYS[weekdayIndex(date)]}）`;
const hhmm = (ms: number) => new Date(ms + 8 * HOUR_MS).toISOString().slice(11, 16);
/** "12/21（一）12:00" in Taipei time. */
export const when = (ms: number) => `${mdw(taipeiDate(ms))}${hhmm(ms)}`;
/** What colleagues read about an unpublished roster: its due time, or (past it) only that it is not out yet. */
export function publishDueText(deps: Deps, w: RegistrationWindow): string {
  return deps.clock.now() < w.publishesAt ? `預計 ${when(w.publishesAt)} 公佈` : '尚未公佈，請稍後再看';
}
const span = (w: { startDate: IsoDate; endDate: IsoDate }) => `${md(w.startDate)}–${md(w.endDate)}`;
const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';

const STATUS_RANK: Record<PeriodStatus, number> = { notOpen: 0, registering: 1, scheduling: 2, published: 3 };

/** A closing summary older than this is stale and not sent (e.g. trigger installed late). */
const CLOSE_NOTICE_GRACE_MS = DAY_MS;
const REMINDER_BEFORE_MS = 2 * DAY_MS;

export interface ScheduleOptions {
  /** The PWA's address, linked from every email. */
  appUrl: string;
}

export interface ScheduleReport {
  /** True when the 寄送 Email 通知 rule is not 是: nothing was sent or recorded. */
  dryRun: boolean;
  statusChanges: string[];
  /** One line per email sent (or, in a dry run, that would be sent). */
  sent: string[];
  /** Notices left for a later run (e.g. daily quota reached). */
  deferred: string[];
}

/** One email and the notice keys it settles (one per recipient; a pending digest settles each new request). */
export interface Outgoing {
  keys: string[];
  mail: Mail;
}

/** The windows that can need action now: the one colleagues see and the one the manager works on. */
function liveWindows(deps: Deps): RegistrationWindow[] {
  const rules = loadRules(deps.repo);
  const out = [managedWindow(deps, undefined, rules), currentWindow(deps, rules)];
  return out.filter((w, i) => out.findIndex((x) => x.periodId === w.periodId) === i);
}

/** Staff who work in the window's period, are still on the list today, and have an email. */
function recipients(deps: Deps, w: { startDate: IsoDate; endDate: IsoDate }): Staff[] {
  const today = deps.clock.today();
  return deps.repo
    .listStaff()
    .filter((s) => s.email)
    .filter((s) => (!s.startDate || s.startDate <= w.endDate) && (!s.endDate || (s.endDate >= w.startDate && s.endDate >= today)));
}

function advanceStatuses(deps: Deps, windows: RegistrationWindow[]): string[] {
  const periods = new Map(deps.repo.listPeriods().map((p) => [p.id, p]));
  const changes: string[] = [];
  for (const w of windows) {
    const want: PeriodStatus | null = w.state === 'open' ? 'registering' : w.state === 'closed' ? 'scheduling' : null;
    if (!want) continue;
    const existing = periods.get(w.periodId);
    if (existing && STATUS_RANK[existing.status] >= STATUS_RANK[want]) continue;
    const next: Period = { id: w.periodId, startDate: w.startDate, endDate: w.endDate, status: want };
    deps.repo.savePeriod(next);
    changes.push(`${w.periodId}: ${existing?.status ?? '(new)'} → ${want}`);
  }
  return changes;
}

function openNotices(deps: Deps, w: RegistrationWindow, opts: ScheduleOptions): Outgoing[] {
  if (w.state !== 'open' || w.endDate < ruleCutoffs(deps).leave) return [];
  const subject = `【藥局排班】下期（${span(w)}）休假登記開放`;
  return recipients(deps, w).map((s) => ({
    keys: [`open:${w.periodId}:${s.id}`],
    mail: {
      to: s.email,
      subject,
      body: [
        `${s.name} 你好：`,
        '',
        `下一期（${mdw(w.startDate)}–${mdw(w.endDate)}）的休假登記已經開放。`,
        `截止時間：${when(w.closesAt)}`,
        '',
        `請到 App 登記：${opts.appUrl}`,
        '',
        '先登記先排；某天額滿後就不能再登記，需要請找店長。',
      ].join('\n'),
    },
  }));
}

function reminderNotices(deps: Deps, w: RegistrationWindow, opts: ScheduleOptions): Outgoing[] {
  const now = deps.clock.now();
  if (w.state !== 'open' || now < w.closesAt - REMINDER_BEFORE_MS || w.endDate < ruleCutoffs(deps).leave) return [];
  const registered = new Set(
    getLeaveOverview(deps, w.periodId)
      .people.filter((p) => p.designated + p.special + p.annual > 0)
      .map((p) => p.staffId),
  );
  const subject = `【藥局排班】休假登記 ${when(w.closesAt)} 截止`;
  return recipients(deps, w)
    .filter((s) => !registered.has(s.id))
    .map((s) => ({
      keys: [`remind:${w.periodId}:${s.id}`],
      mail: {
        to: s.email,
        subject,
        body: [
          `${s.name} 你好：`,
          '',
          `你還沒有登記下一期（${span(w)}）的休假，登記將在 ${when(w.closesAt)} 截止。`,
          '',
          `請到 App 登記：${opts.appUrl}`,
          '',
          '這一期不需要休假的話，請忽略這封信。',
        ].join('\n'),
      },
    }));
}

/** The 店長 and the 主管 in one To field ('' when neither email is set). */
function managerEmail(deps: Deps): string {
  return managerNoticeEmails(deps.repo.getRules()).join(',');
}

function closeNotice(deps: Deps, w: RegistrationWindow, opts: ScheduleOptions): Outgoing[] {
  const to = managerEmail(deps);
  const now = deps.clock.now();
  if (!to || w.state !== 'closed' || now >= w.closesAt + CLOSE_NOTICE_GRACE_MS) return [];
  const o = getLeaveOverview(deps, w.periodId);
  const full = o.days.filter((d) => d.full).map((d) => {
    const roles = [
      d.pharmacist.taken >= d.pharmacist.cap ? `藥師 ${d.pharmacist.taken}/${d.pharmacist.cap}` : '',
      d.assistant.taken >= d.assistant.cap ? `助理 ${d.assistant.taken}/${d.assistant.cap}` : '',
    ].filter(Boolean);
    return `・${mdw(d.date)} ${roles.join('、')}`;
  });
  return [
    {
      keys: [`close:${w.periodId}:manager`],
      mail: {
        to,
        subject: `【藥局排班】下期（${span(w)}）休假登記已截止`,
        body: [
          '店長、主管你好：',
          '',
          `下一期（${span(w)}）的休假登記已在 ${when(w.closesAt)} 截止。`,
          '',
          `尚未登記（${o.notRegistered.length} 人）：${o.notRegistered.map((p) => p.name).join('、') || '無'}`,
          '',
          `額滿日（${full.length} 天）：`,
          ...(full.length ? full : ['・無']),
          '',
          `待核准：${o.pending.length} 筆`,
          autoPublishOn(loadRules(deps.repo))
            ? `自動公佈：${when(w.publishesAt)}（有人排在已登記的休假日，或還沒有班表時不會公佈）`
            : `預定公佈：${when(w.publishesAt)}（由主管按「發佈」）`,
          '',
          `到 App 查看（排班與發佈由主管執行）：${opts.appUrl}`,
        ].join('\n'),
      },
    },
  ];
}

/**
 * One digest for the manager whenever new requests await a decision. Each
 * request is recorded by id, so it is announced once; the digest still lists
 * every request still waiting.
 */
function pendingNotice(deps: Deps, windows: RegistrationWindow[], sent: Set<string>, opts: ScheduleOptions): Outgoing[] {
  const to = managerEmail(deps);
  if (!to) return [];
  const pending = windows.flatMap((w) => getLeaveOverview(deps, w.periodId).pending);
  const fresh = pending.filter((p) => !sent.has(`pending:${p.leaveId}`));
  if (!fresh.length) return [];
  const freshIds = new Set(fresh.map((p) => p.leaveId));
  const lines = pending.map(
    (p) => `・${freshIds.has(p.leaveId) ? '【新】' : ''}${p.name} ${mdw(p.date)} ${TYPE_NAME[p.type]}（送出 ${when(Date.parse(p.submittedAt))}）`,
  );
  return [
    {
      keys: fresh.map((p) => `pending:${p.leaveId}`),
      mail: {
        to,
        subject: `【藥局排班】有 ${pending.length} 筆休假待核准`,
        body: ['店長、主管你好：', '', `目前有 ${pending.length} 筆休假等你核准（新的 ${fresh.length} 筆）：`, ...lines, '', `到 App 核准：${opts.appUrl}`].join('\n'),
      },
    },
  ];
}

/**
 * Advances period statuses and sends due notices. Safe to run any number of
 * times: statuses only move forward and each email is sent at most once.
 * With 寄送 Email 通知 ≠ 是 it is a dry run: statuses still move, emails are
 * only listed.
 */
export function runSchedule(deps: Deps, mailer: Mailer, opts: ScheduleOptions): ScheduleReport {
  return deps.repo.runExclusive(() => {
    const dryRun = isDryRun(deps);
    const windows = liveWindows(deps);
    const statusChanges = advanceStatuses(deps, windows);
    const sent = new Set(deps.repo.listNoticeKeys());

    const due = [
      ...windows.flatMap((w) => [...openNotices(deps, w, opts), ...reminderNotices(deps, w, opts), ...closeNotice(deps, w, opts)]),
      ...pendingNotice(deps, windows, sent, opts),
      ...ownerDigest(deps, opts.appUrl),
    ];

    return { dryRun, statusChanges, ...deliver(deps, mailer, due, dryRun, sent) };
  });
}

/** Whether the 寄送 Email 通知 rule allows real sending. */
export const isDryRun = (deps: Deps) => loadRules(deps.repo).text('寄送 Email 通知') !== '是';

/**
 * Sends each outgoing mail whose keys are not all recorded yet, and records
 * the keys. Call inside runExclusive. A dry run sends and records nothing.
 */
export function deliver(
  deps: Deps,
  mailer: Mailer,
  outgoing: Outgoing[],
  dryRun: boolean,
  already: Set<string> = new Set(deps.repo.listNoticeKeys()),
): { sent: string[]; deferred: string[] } {
  const due = outgoing.filter((o) => o.keys.some((k) => !already.has(k)));
  const report = { sent: [] as string[], deferred: [] as string[] };
  const records: NoticeRecord[] = [];
  const at = isoSeconds(deps.clock.now());
  try {
    for (const o of due) {
      const line = `${o.keys[0]} ${o.mail.subject}`;
      if (dryRun) {
        report.sent.push(line);
      } else if (mailer.remainingQuota() < 1) {
        report.deferred.push(line);
      } else {
        mailer.send(o.mail);
        report.sent.push(line);
        records.push(...o.keys.map((key) => ({ key, at, subject: o.mail.subject })));
      }
    }
  } finally {
    // Record what went out even if a later send failed, so it is not resent.
    if (records.length) deps.repo.appendNotices(records);
  }
  return report;
}


/** "The roster is out" for everyone working in the period (sent when it is published, by the 主管 or by itself). */
export function publishNotices(deps: Deps, period: Period, appUrl: string): Outgoing[] {
  if (period.endDate < ruleCutoffs(deps).roster) return []; // colleagues are not told about a roster they may not see
  const subject = `【藥局排班】${span(period)} 班表已公佈`;
  return recipients(deps, period).filter(isRostered).map((s) => ({
    keys: [`publish:${period.id}:${s.id}`],
    mail: {
      to: s.email,
      subject,
      body: [
        `${s.name} 你好：`,
        '',
        `${mdw(period.startDate)}–${mdw(period.endDate)} 的班表已經公佈。`,
        '',
        `到 App 查看：${appUrl}`,
      ].join('\n'),
    },
  }));
}

/** The manager's test: the opening notice of the current window, to the manager only. Not recorded. */
export function sendTestNotice(deps: Deps, mailer: Mailer, opts: ScheduleOptions): Mail {
  const to = accountEmails(deps.repo.getRules()).manager;
  if (!to) throw new Error(`${MANAGER_EMAIL_RULE} is empty in the Rules tab`);
  const w = currentWindow(deps);
  const sample = openNotices(deps, { ...w, state: 'open' }, opts)[0]?.mail;
  const body = sample ? sample.body : `下一期（${span(w)}）登記截止：${when(w.closesAt)}\n${opts.appUrl}`;
  const mail: Mail = { to, subject: `【測試】${sample?.subject ?? '藥局排班通知'}`, body: `（這是測試信，只寄給店長。）\n\n${body}` };
  mailer.send(mail);
  return mail;
}
