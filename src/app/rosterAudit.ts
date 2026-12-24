import type { Role } from '../domain/types';
import type { AuditEntry } from './ports';

// What the AuditLog rows of one period (對象 = the period id) say about its roster.

/** 操作者 of a roster the system published by itself. */
export const SYSTEM_ACTOR = '系統自動公佈';
export const PUBLISH_ACTION = '發佈班表';
/** Written when the time came and the safety check stopped it (once per different reason). */
export const BLOCKED_ACTION = '自動公佈未執行';

const PLANS: Record<string, readonly Role[]> = {
  自動排班: ['pharmacist', 'assistant'],
  重新自動排班: ['pharmacist', 'assistant'],
  藥師排班: ['pharmacist'],
  助理排班: ['assistant'],
};
const RESTORE_ACTION = '退回上一個版本';

/** Roles not planned again since `since` (登記截止): their cells may miss the last registrations. A run taken back by 退回 does not count. */
export function rolesNotPlannedSince(audits: AuditEntry[], since: number): Role[] {
  const runs: (readonly Role[])[] = [];
  const later = audits.filter((a) => Date.parse(a.at) >= since).sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  for (const a of later) {
    if (PLANS[a.action]) runs.push(PLANS[a.action]);
    else if (a.action === RESTORE_ACTION) {
      const undone = PLANS[a.detail.match(/「(.+?)」/)?.[1] ?? ''];
      const i = undone ? runs.map((r) => r.join()).lastIndexOf(undone.join()) : -1;
      if (i >= 0) runs.splice(i, 1);
    }
  }
  return (['pharmacist', 'assistant'] as const).filter((r) => !runs.some((x) => x.includes(r)));
}

/** The system already published this period once at (or after) its due time: it never does so again, even if the status was put back by hand. */
export const autoPublishedSince = (audits: AuditEntry[], dueAt: number): boolean =>
  audits.some((a) => a.actor === SYSTEM_ACTOR && a.action === PUBLISH_ACTION && Date.parse(a.at) >= dueAt);
