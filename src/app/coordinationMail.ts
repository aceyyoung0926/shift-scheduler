import { weekdayIndex } from '../domain/dates';
import type { Coordination, Staff } from '../domain/types';
import type { Viewer } from './auth';
import { TYPE_NAME, when } from './notify';
import type { AuditEntry, Deps, Mail, NoticeRecord } from './ports';
import { coordinationMailOn, loadRules } from './rules';
import { shownKind } from './shownLeave';

// The one mail of 額滿協調 (docs/leave-coordination.md): each asked colleague is told, and answers in the app only.
// It has its own switch, Rules 寄送協調 Email; 寄送 Email 通知 does not touch it.
//
// Sent inside the request, not through the outbox: the applicant must learn at once who got no mail, so they can
// remind them. It is sent exactly once, by the request that created the row (a repeated tap is refused before it
// gets here), and never tried again. Who was reached = who has a key in the Notifications tab.

export const coordinationNoticeKey = (c: Coordination, staffId: string) => `co:${c.id}:${staffId}`;
const day = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}（${'一二三四五六日'[weekdayIndex(iso)]}）`;

/** Opens 休假登記 at this request, also when the person has to sign in first (web/src/mailLink.ts). */
export const coordinationLink = (appUrl: string, id: string) => `${appUrl}?co=${encodeURIComponent(id)}`;

/** Names the kind of leave by the rule of rosters (shownLeave.ts), as the app does. */
export function coordinationMail(c: Coordination, to: { name: string; email: string }, applicant: string, appUrl: string): Mail {
  const kind = shownKind(c.type, false);
  return {
    to: to.email,
    subject: `【藥局排班】${applicant} 想請你讓出 ${day(c.date)}的休假，請回覆`,
    body: [
      `${to.name} 你好：`,
      '',
      `${applicant} 想在 ${day(c.date)}休假，但這天已額滿。你這天已登記休假，想問你願不願意讓出來。`,
      ...(kind ? [`假別：${TYPE_NAME[kind]}`] : []),
      ...(c.message ? [`${applicant} 說：「${c.message}」`] : []),
      '',
      `請在 ${when(Date.parse(c.expiresAt))} 前，進系統按「同意讓出」或「不同意」：`,
      coordinationLink(appUrl, c.id),
      '',
      `・同意：你 ${day(c.date)}的休假會取消，改由 ${applicant} 休這天。`,
      '・不同意：不用寫理由，你的休假不變。',
      '・沒有回覆：視為沒有同意。',
      '',
      '只能在系統裡回覆，直接回這封信不算。',
    ].join('\n'),
  };
}

/**
 * Mails everyone asked by the request just stored. Never throws: the request stands whatever happens to the mail.
 * Outside the script lock (only the log rows take it), so slow mail does not hold up other people.
 */
export function mailAsked(deps: Deps, viewer: Viewer, c: Coordination): void {
  try {
    const { mailer, appUrl } = deps;
    if (!mailer || !appUrl || !c.asks.length) return;
    const staff = new Map(deps.repo.listStaff().map((s) => [s.id, s]));
    const on = coordinationMailOn(loadRules(deps.repo));
    const at = new Date(deps.clock.now()).toISOString().slice(0, 19) + 'Z';
    const records: NoticeRecord[] = [];
    const audits: AuditEntry[] = [];
    const audit = (action: string, detail: string) => audits.push({ at, actor: viewer.email, action, target: `${c.staffId} ${c.date}`, detail: `${detail}（${c.id}）` });
    for (const { staffId } of c.asks) {
      const person = staff.get(staffId);
      const email = person?.email.trim().toLowerCase() ?? '';
      if (!person || !email) {
        audit('協調：Email 沒寄到', `${staffId} 沒有 Email`);
        continue;
      }
      const mail = coordinationMail(c, { name: person.name, email }, staff.get(c.staffId)?.name ?? c.staffId, appUrl);
      if (!on) {
        audit('通知（試跑）', `給 ${person.name}：${mail.subject}`);
        continue;
      }
      try {
        // One failure (a wrong address, no quota left) must not keep the others from getting theirs.
        if (mailer.remainingQuota() < 1) throw new Error('daily mail quota used up');
        mailer.send(mail);
        records.push({ key: coordinationNoticeKey(c, staffId), at, subject: mail.subject });
      } catch (err) {
        console.error(`coordination mail ${c.id} ${staffId} failed:`, err instanceof Error ? err.message : err);
        audit('協調：Email 沒寄到', `${staffId} 寄送失敗`);
      }
    }
    deps.repo.runExclusive(() => {
      if (records.length) deps.repo.appendNotices(records);
      if (audits.length) deps.repo.appendAudits(audits);
    });
  } catch (err) {
    console.error(`coordination mail ${c.id} failed:`, err instanceof Error ? err.stack ?? err.message : err);
  }
}

/** Names of the asked who got no mail (whatever they answered: the applicant is not told who refused). */
export function unreached(c: Coordination, staff: Map<string, Staff>, keys: ReadonlySet<string>): string[] {
  return c.asks.filter((a) => !keys.has(coordinationNoticeKey(c, a.staffId))).map((a) => staff.get(a.staffId)?.name ?? a.staffId);
}
