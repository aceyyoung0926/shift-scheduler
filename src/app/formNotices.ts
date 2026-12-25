import { addDays } from '../domain/dates';
import type { AttendanceForm, LeaveForm, ShiftCode, Staff } from '../domain/types';
import { summarize as summarizeAttendance } from './attendance';
import { accountEmails, type Viewer } from './auth';
import type { Decision } from './forms';
import { proxyFiler, signOffNames } from './formPrint';
import { summarize as summarizeLeave, type CancelResult } from './leaveForms';
import { deliver, isDryRun, taipeiDate, when, type Outgoing } from './notify';
import type { Deps, Mailer, QueuedMail } from './ports';
import { loadRules } from './rules';
import { ruleCutoffs } from './visibility';

// Emails about 請假單 and 出勤異常申請 (plan §10 points 19, 25, 28). Each form
// action sends its own at once (the API layer calls these after the action
// succeeds); the 主管 gets no per-form email, only the daily digest built by
// runSchedule. Same switch as v1: 寄送 Email 通知 ≠ 是 only writes an AuditLog
// line naming who would get what. A failed send never undoes the action.
// On Apps Script the mails go through an outbox (sent within about a minute)
// so a form action does not wait for MailApp.

const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

interface Recipient {
  /** Staff id, or 'manager' / 'owner'. */
  id: string;
  name: string;
  email: string;
}

interface Notice {
  to: Recipient;
  subject: string;
  lines: string[];
}

function people(deps: Deps): Map<string, Staff> {
  return new Map(deps.repo.listStaff().map((s) => [s.id, s]));
}

function staffRecipient(staff: Map<string, Staff>, id: string): Recipient | null {
  const s = staff.get(id);
  return s?.email ? { id, name: s.name, email: s.email.trim().toLowerCase() } : null;
}

/** The 店長 and the 主管 (each one mail; one address listed twice gets one). */
function managerRecipients(deps: Deps): Recipient[] {
  const { manager, owner } = accountEmails(deps.repo.getRules());
  const out: Recipient[] = [];
  if (manager) out.push({ id: 'manager', name: '店長', email: manager });
  if (owner && owner !== manager) out.push({ id: 'owner', name: '主管', email: owner });
  return out;
}

/**
 * Sends `notices` about form `formId` (event `tag`, at `at`), skipping
 * whoever did the action. Keys are per event and recipient, so a retried
 * request does not mail twice. With an outbox the mails are only queued here
 * (the request answers at once) and flushOutbox sends them shortly after.
 */
function send(deps: Deps, viewer: Viewer, form: { id: string; status: string; updatedAt: string; date: string }, tag: string, notices: Notice[]): void {
  const { id: formId, updatedAt: at } = form;
  const { mailer, appUrl } = deps;
  if (!mailer || !appUrl) return;
  // A colleague is never mailed about days before the Rules cutoffs (the 店長 and the 主管 are).
  const accounts = accountEmails(deps.repo.getRules());
  const hidden = form.date < ruleCutoffs(deps).forms;
  const due = notices.filter(
    (n) => n.to.email !== viewer.email.toLowerCase() && !(hidden && n.to.email !== accounts.manager && n.to.email !== accounts.owner),
  );
  if (!due.length) return;
  const items: QueuedMail[] = due.map((n) => ({
    keys: [`form:${formId}:${tag}-${form.status}:${at}:${n.to.id}`],
    mail: {
      to: n.to.email,
      subject: n.subject,
      body: [`${n.to.name} 你好：`, '', ...n.lines, '', `到 App 查看：${appUrl}`].join('\n'),
    },
    audit: { at, actor: viewer.email, action: '通知（試跑）', target: formId, detail: `給 ${n.to.name}：${n.subject}` },
  }));
  try {
    try {
      if (!deps.outbox) throw new Error('no outbox');
      deps.outbox.push(items);
    } catch {
      sendNow(deps, mailer, items); // no outbox, or it refused the mail: send now as before
    }
  } catch (err) {
    console.error(`form notice ${formId} ${tag} failed:`, err instanceof Error ? err.stack ?? err.message : err);
  }
}

/**
 * Sends (or, in a dry run, logs) form notices under the script lock. Returns
 * the ones left unsent because the daily mail quota ran out.
 */
function sendNow(deps: Deps, mailer: Mailer, items: QueuedMail[]): QueuedMail[] {
  return deps.repo.runExclusive(() => {
    const dryRun = isDryRun(deps);
    const report = deliver(deps, mailer, items, dryRun);
    if (dryRun) deps.repo.appendAudits(items.map((i) => i.audit));
    const deferred = new Set(report.deferred);
    return items.filter((i) => deferred.has(`${i.keys[0]} ${i.mail.subject}`));
  });
}

/**
 * Sends what the requests queued (time-driven trigger, every minute, and at
 * the start of runSchedule). A queued mail leaves the outbox once handled;
 * when sending fails or the daily quota is used up it stays for the next run,
 * and the Notifications keys keep the ones that did go out from going twice.
 */
export function flushOutbox(deps: Deps): { sent: number; failed: number } {
  const { outbox, mailer } = deps;
  if (!outbox || !mailer) return { sent: 0, failed: 0 };
  const queued = outbox.list();
  if (!queued.length) return { sent: 0, failed: 0 };
  try {
    const left = new Set(sendNow(deps, mailer, queued.map((q) => q.item)));
    const done = queued.filter((q) => !left.has(q.item));
    outbox.remove(done.map((q) => q.id));
    return { sent: done.length, failed: queued.length - done.length };
  } catch (err) {
    console.error('outbox flush failed:', err instanceof Error ? err.stack ?? err.message : err);
    return { sent: 0, failed: queued.length };
  }
}

// ---- 請假單 ----

const leaveText = (f: LeaveForm) => summarizeLeave(f);
const reasonLine = (f: { note: string }) => (f.note ? [`原因：${f.note}`] : []);

/** The applicant's days with a 職務代理人, grouped per substitute. */
function substituteNotices(staff: Map<string, Staff>, form: LeaveForm, subject: string, intro: string): Notice[] {
  const bySub = new Map<string, string[]>();
  for (const d of form.days) {
    if (!d.substitute) continue;
    const shifts = d.shifts.map((s) => SHIFT_NAME[s]).join('、');
    bySub.set(d.substitute, [...(bySub.get(d.substitute) ?? []), `・${md(d.date)} ${shifts}`]);
  }
  const out: Notice[] = [];
  for (const [id, days] of bySub) {
    const to = staffRecipient(staff, id);
    if (to) out.push({ to, subject: `【藥局排班】${subject}`, lines: [intro, ...days] });
  }
  return out;
}

/** Sent or resent by the colleague, or filled in by the 店長 / 主管 (代填). */
export function notifyLeaveFormSent(deps: Deps, viewer: Viewer, form: LeaveForm): LeaveForm {
  if (form.status === 'managerPending') {
    const name = people(deps).get(form.staffId)?.name ?? form.staffId;
    send(deps, viewer, form, 'sent', managerRecipients(deps).map((to) => (
      { to, subject: `【藥局排班】${name} 的請假單待審核`, lines: [`${name} 送出請假單：${leaveText(form)}。`, '請到 App 審核。'] }
    )));
  } else if (form.status === 'ownerPending' && form.managerApprovedAt === form.updatedAt) {
    // 代填: counts as approved by the 店長, so it reads like that approval.
    notifyLeaveFormDecided(deps, viewer, form, 'approve');
  }
  return form;
}

/** A decision at either level. Emails the applicant, and the 職務代理人 when the roster changed. */
export function notifyLeaveFormDecided(deps: Deps, viewer: Viewer, form: LeaveForm, decision: Decision): LeaveForm {
  const staff = people(deps);
  const applicant = staff.get(form.staffId)?.name ?? form.staffId;
  const me = staffRecipient(staff, form.staffId);
  const notices: Notice[] = [];
  if (decision === 'approve') {
    // 店長's level → 待主管核准; 主管's level → 已核准. The roster changes at the first approval made.
    const final = form.status === 'approved';
    const rosterNow = !final || form.managerApprovedAt === null;
    const what = final ? '主管已核准' : '店長已核准，送主管核准';
    if (me) notices.push({ to: me, subject: `【藥局排班】請假單${final ? '已核准' : '店長已核准'}`, lines: [`你的請假單（${leaveText(form)}）${what}。`, ...reasonLine(form)] });
    if (rosterNow) {
      notices.push(...substituteNotices(staff, form, `你是 ${applicant} 請假的職務代理人`, `${applicant} 請假（${leaveText(form)}）已核准，由你代理下列班別：`));
    }
  } else if (me) {
    const label = decision === 'return' ? '被退回修改' : '被駁回';
    notices.push({
      to: me,
      subject: `【藥局排班】請假單${label}`,
      lines: [`你的請假單（${leaveText(form)}）${label}。`, ...reasonLine(form), ...(decision === 'return' ? ['請到 App 修改後重送。'] : [])],
    });
  }
  send(deps, viewer, form, decision, notices);
  return form;
}

/** 取消請假: the applicant and the 職務代理人 of the days taken off. */
export function notifyLeaveFormCancelled(deps: Deps, viewer: Viewer, result: CancelResult): CancelResult {
  const off = result.split ?? result.form;
  const staff = people(deps);
  const applicant = staff.get(off.staffId)?.name ?? off.staffId;
  const me = staffRecipient(staff, off.staffId);
  const notices: Notice[] = [];
  const kept = result.split ? [`其他天（${leaveText(result.form)}）照常請假。`] : [];
  if (me) notices.push({ to: me, subject: '【藥局排班】請假已取消', lines: [`你的請假（${leaveText(off)}）已取消，請照原班表上班。`, ...kept, ...reasonLine(off)] });
  notices.push(...substituteNotices(staff, off, `${applicant} 的請假已取消`, `${applicant} 的請假（${leaveText(off)}）已取消，你不用代理下列班別：`));
  send(deps, viewer, off, 'cancel', notices);
  return result;
}

// ---- 出勤異常申請 ----

/** Sent or resent by the colleague, or filled in by the 店長 (代填 = approved). */
export function notifyAttendanceSent(deps: Deps, viewer: Viewer, form: AttendanceForm): AttendanceForm {
  if (form.status === 'managerPending') {
    const name = people(deps).get(form.staffId)?.name ?? form.staffId;
    send(deps, viewer, form, 'sent', managerRecipients(deps).map((to) => (
      { to, subject: `【藥局排班】${name} 的出勤異常申請待審核`, lines: [`${name} 送出出勤異常申請：${summarizeAttendance(form)}。`, '請到 App 審核。'] }
    )));
  } else if (form.status === 'approved') {
    notifyAttendanceDecided(deps, viewer, form, 'approve');
  }
  return form;
}

/** A decision: emails the applicant. */
export function notifyAttendanceDecided(deps: Deps, viewer: Viewer, form: AttendanceForm, decision: Decision): AttendanceForm {
  const me = staffRecipient(people(deps), form.staffId);
  if (!me) return form;
  const label = decision === 'approve' ? '已核准' : decision === 'return' ? '被退回修改' : '被駁回';
  send(deps, viewer, form, decision, [
    {
      to: me,
      subject: `【藥局排班】出勤異常申請${label}`,
      lines: [`你的出勤異常申請（${summarizeAttendance(form)}）${label}。`, ...reasonLine(form), ...(decision === 'return' ? ['請到 App 修改後重送。'] : [])],
    },
  ]);
  return form;
}

// ---- the 主管's daily digest (runSchedule) ----

/**
 * Once a day, from Rules 主管摘要時間 on: forms waiting for the 主管, and the
 * 出勤異常 approved the day before (by the 店長 or the 主管). Nothing to say: no email (a later
 * run that day may still send one).
 */
export function ownerDigest(deps: Deps, appUrl: string): Outgoing[] {
  const to = accountEmails(deps.repo.getRules()).owner;
  if (!to) return [];
  const rules = loadRules(deps.repo);
  const nowMs = deps.clock.now();
  const today = taipeiDate(nowMs);
  const [h, m] = rules.text('主管摘要時間').split(':').map(Number);
  if (nowMs < Date.parse(`${today}T00:00:00+08:00`) + ((h || 0) * 60 + (m || 0)) * 60_000) return [];

  const yesterday = addDays(today, -1);
  const from = addDays(today, -400);
  const until = addDays(today, 62);
  const names = new Map(deps.repo.listStaff().map((s) => [s.id, s.name]));
  const name = (id: string) => names.get(id) ?? id;
  const leave = deps.repo.listLeaveForms(from, until).filter((f) => f.status === 'ownerPending').sort((a, b) => a.submittedAt.localeCompare(b.submittedAt));
  const attendance = deps.repo.listAttendance(from, until);
  const attPending = attendance.filter((f) => f.status === 'ownerPending');
  const approved = attendance
    .filter((f) => f.status === 'approved' && f.decidedAt && taipeiDate(Date.parse(f.decidedAt)) === yesterday)
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!leave.length && !attPending.length && !approved.length) return [];

  const signOff = signOffNames(deps, rules);
  const kind = (f: LeaveForm) => (f.managerApprovedAt ? '店長已核准' : '店長本人');
  const body = [
    '主管你好：',
    '',
    `待你核准的請假單：${leave.length} 張`,
    ...leave.map((f) => `・${name(f.staffId)} ${summarizeLeave(f)}（${kind(f)}，送出 ${when(Date.parse(f.submittedAt))}）`),
    ...(attPending.length
      ? ['', `待你核准的出勤異常申請（店長本人）：${attPending.length} 張`, ...attPending.map((f) => `・${name(f.staffId)} ${summarizeAttendance(f)}`)]
      : []),
    '',
    `昨天（${md(yesterday)}）核准的出勤異常：${approved.length} 張`,
    ...approved.map((f) => `・${name(f.staffId)} ${summarizeAttendance(f)}${f.proxy ? `（${proxyFiler(signOff, f) === 'owner' ? '主管' : '店長'}代填）` : ''}`),
    '',
    `到 App 查看：${appUrl}`,
  ];
  return [
    {
      keys: [`ownerDigest:${today}`],
      mail: { to, subject: `【藥局排班】${md(today)} 主管每日摘要：${leave.length + attPending.length} 張待核准`, body: body.join('\n') },
    },
  ];
}
