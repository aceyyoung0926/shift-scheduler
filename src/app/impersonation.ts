import { accountEmails, managerViewer, viewerForStaff, withTitles, type Viewer } from './auth';
import { AppError } from './errors';
import type { AuditEntry, Deps, Mail, MailOutbox, Mailer } from './ports';

/**
 * 模擬使用者 (view-as): the 主管 may act as the 店長 or as one colleague and
 * use their pages exactly as they would.
 *
 * Security model (everything is decided on the server, on every request):
 *  - The only credential is the real session token. `actAs` is a plain
 *    parameter naming the target; it grants nothing by itself. Each request
 *    re-resolves the real signed-in person and refuses `actAs` unless that
 *    person is the 主管 (so a forged parameter from a 店長 or colleague fails).
 *  - While acting, the handler sees only the target's Viewer, so permissions
 *    are exactly the target's (a colleague cannot manage, the 店長 cannot
 *    auto-schedule or publish). The 主管's own rights are never added.
 *  - Never nested (the real person is always the token's owner), never the
 *    主管 themself, never someone on the Rules deny list or an inactive person.
 *  - Writes land in AuditLog as "<real email> 模擬 <target email>".
 *  - Phone binding / punch-clock actions are refused while acting.
 *  - NO outward notification leaves while acting (owner decision): the
 *    Mailer, the MailOutbox and the notice-key log are replaced here, at the
 *    lowest shared layer, so every path (reviewer / applicant / manager
 *    notices, queued mail) is silent. The data change stays; each suppressed
 *    mail is written to AuditLog instead. Any future channel (LINE, Telegram,
 *    ...) must be added to `actingDeps` too.
 */

/** Target id for the 店長 account (colleagues use their Staff id). */
export const MANAGER_TARGET = 'manager';

/** Rules key: Staff ids that can never be impersonated (hidden / test accounts). */
export const NO_IMPERSONATION_RULE = '禁止模擬（Staff id，逗號分隔）';

/**
 * Actions refused while acting: the punch-clock phone-binding steps prove
 * physical possession of a phone, so they must not be done on someone's behalf.
 */
export const BLOCKED_WHILE_ACTING = new Set([
  'phoneBindings',
  'issueBindingCode',
  'decidePhoneBinding',
  'bindingApprovals',
  'decideBindingApproval',
  'boundDevices',
  'revokeBoundDevice',
]);

export interface ActAsTarget {
  /** Staff id, or 'manager' for the 店長 account. */
  id: string;
  name: string;
  /** Short role text for the picker. */
  label: string;
}

function denied(deps: Deps): string[] {
  return (deps.repo.getRules()[NO_IMPERSONATION_RULE] ?? '').split(/[,，、;\s]+/).map((s) => s.trim()).filter(Boolean);
}

function requireRealOwner(real: Viewer): void {
  if (!real.isOwner || real.actingAs) throw new AppError('FORBIDDEN', '只有主管可以模擬其他使用者');
}

/** Everyone the 主管 may act as, in Staff id order, the 店長 first. */
export function listTargets(deps: Deps, real: Viewer): ActAsTarget[] {
  requireRealOwner(real);
  const out: ActAsTarget[] = [];
  const manager = managerViewer(deps);
  if (manager && manager.email !== real.email) out.push({ id: MANAGER_TARGET, name: manager.name, label: '店長' });
  const today = deps.clock.today();
  const { manager: mEmail, owner: oEmail } = accountEmails(deps.repo.getRules());
  const hidden = denied(deps);
  const staff = deps.repo
    .listStaff()
    .filter((s) => (!s.endDate || today <= s.endDate) && !hidden.includes(s.id) && !isAccountEmail(s.email, mEmail, oEmail))
    .sort((a, b) => a.id.localeCompare(b.id, 'en', { numeric: true }));
  for (const s of staff) out.push({ id: s.id, name: s.name, label: s.role === 'pharmacist' ? '藥師' : '助理' });
  return out;
}

const isAccountEmail = (email: string, manager: string, owner: string) => {
  const e = email.trim().toLowerCase();
  return !!e && (e === manager || e === owner);
};

/** The Viewer of `target`, or throws. `real` must be the 主管 (checked here again). */
export function resolveTarget(deps: Deps, real: Viewer, target: string): Viewer {
  requireRealOwner(real);
  const id = target.trim();
  if (!id) throw new AppError('INVALID_INPUT', '請選擇要模擬的人');
  const mark = (v: Omit<Viewer, 'titles'>): Viewer => ({ ...withTitles(deps, v), actingAs: { realName: real.name } });

  if (id === MANAGER_TARGET) {
    const manager = managerViewer(deps);
    if (!manager || manager.email === real.email) throw new AppError('NOT_FOUND', '找不到這個人');
    return mark(manager);
  }
  const { manager: mEmail, owner: oEmail } = accountEmails(deps.repo.getRules());
  const today = deps.clock.today();
  const staff = deps.repo.listStaff().find((s) => s.id === id);
  if (!staff || (staff.endDate && today > staff.endDate)) throw new AppError('NOT_FOUND', '找不到這個人');
  if (denied(deps).includes(staff.id) || isAccountEmail(staff.email, mEmail, oEmail)) {
    throw new AppError('FORBIDDEN', '這個帳號不能被模擬');
  }
  const v = viewerForStaff(staff);
  return mark({ ...v, email: v.email || `${staff.id}.no-email` });
}

/** The AuditLog actor text while acting: both people stay on record. */
export const actingActor = (realEmail: string, target: Viewer) => `${realEmail} 模擬 ${target.email}`;

/** The AuditLog action written for every notification that was not sent. */
export const SUPPRESSED_ACTION = '通知已抑制（模擬中）';

/**
 * Deps for a request made while acting: audit lines name both people, and
 * NOTHING is sent outward (mail is dropped and noted in AuditLog; the notice
 * keys are not recorded, so the real event later is not mistaken for sent).
 */
export function actingDeps(deps: Deps, real: Viewer, target: Viewer): Deps {
  const actor = actingActor(real.email, target);
  const rewrite = (e: AuditEntry): AuditEntry => (e.actor === 'system' ? e : { ...e, actor });
  const base = deps.repo;
  const suppressed = (mail: Mail, queued: boolean) => {
    const at = new Date(deps.clock.now()).toISOString();
    base.appendAudits([
      { at, actor, action: SUPPRESSED_ACTION, target: mail.to, detail: `${queued ? '（待寄）' : ''}${mail.subject}` },
    ]);
  };
  const repo = new Proxy(base, {
    get(t, prop) {
      if (prop === 'appendAudits') return (entries: AuditEntry[]) => t.appendAudits(entries.map(rewrite));
      // A suppressed mail is not "sent": keep its key free for the real event.
      if (prop === 'appendNotices') return () => undefined;
      const v = Reflect.get(t, prop, t) as unknown;
      return typeof v === 'function' ? (v as (...a: unknown[]) => unknown).bind(t) : v;
    },
  });
  const mailer: Mailer | undefined = deps.mailer && {
    send: (mail) => suppressed(mail, false),
    remainingQuota: () => deps.mailer!.remainingQuota(),
  };
  const outbox: MailOutbox | undefined = deps.outbox && {
    push: (items) => items.forEach((i) => suppressed(i.mail, true)),
    list: () => [],
    remove: () => undefined,
  };
  return { ...deps, repo, ...(mailer ? { mailer } : {}), ...(outbox ? { outbox } : {}) };
}
