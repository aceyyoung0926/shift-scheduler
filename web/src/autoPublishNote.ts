// The notes at the top of the 排班 page: the status line, why 自動公佈 did not (or would not) happen, what is published
// anyway, the reminder to plan again after 登記截止, and what the leave registration still changes. They are announcements
// (announcements.ts): in full once, then behind the 「公告」 button. Pure (tested under Node); the check is the one the
// trigger runs.

import type { DraftView } from '../../src/app/rosterAdmin';
import { NO_ROSTER, autoPublishCheck, slotText, type AutoPublishCheck } from '../../src/scheduler/autoPublishCheck';
import type { PeriodStatus } from '../../src/domain/types';
import type { PageNote } from './announcements';
import { assignmentsOf } from './rosterPending';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** "12/29（二）13:00" in Taipei time. */
function taipei(ms: number): string {
  const t = new Date(ms + 8 * 3_600_000).toISOString();
  return `${slotText(t.slice(0, 10))}${t.slice(11, 16)}`;
}
const taipeiDate = (ms: number) => new Date(ms + 8 * 3_600_000).toISOString().slice(0, 10);

const ROLE_NAME = { pharmacist: '藥師', assistant: '助理' } as const;
const STATUS_NAME: Record<PeriodStatus, string> = { notOpen: '未開放', registering: '登記中', scheduling: '排班中', published: '已發佈' };
/** Lines shown before 「其他 N 筆」. */
const MAX_LINES = 12;
/** After this long the system should have published: something is wrong with the trigger. */
const LATE_MS = 20 * 60_000;

/** Will the system still publish this draft by itself? (Not once the period has begun, nor a second time.) */
const willPublish = (v: DraftView, now: number): boolean =>
  !!v.autoPublish?.on && !v.autoPublish.done && v.period.status !== 'published' && taipeiDate(now) < v.period.startDate;

/** The first line of an unpublished period. */
export function publishStatusText(v: DraftView, now: number): string {
  const at = taipei(v.window.publishesAt);
  const plan = willPublish(v, now)
    ? now < v.window.publishesAt ? `${at} 自動公佈` : `原定 ${at} 自動公佈，還沒有公佈`
    : `預定公佈 ${at}${v.autoPublish ? `，要由主管按「發佈」${v.autoPublish.on ? '' : '（自動公佈已關閉）'}` : ''}`;
  return `${v.exists ? STATUS_NAME[v.period.status] : '尚未排班'}・${plan}。發佈前同事只看得到日曆和已登記的預排休，看不到班表。`;
}

const list = (lines: string[]): string =>
  `<ul>${lines.slice(0, MAX_LINES).map((l) => `<li>${esc(l)}</li>`).join('')}${lines.length > MAX_LINES ? `<li>其他 ${lines.length - MAX_LINES} 筆，請按「測試排班」看全部</li>` : ''}</ul>`;

const listed = (ids: string[], prefix = ''): PageNote['parts'] => ids.map((id) => ({ id: prefix + id }));

/**
 * Everything the page says at its top, in order. `saved` = the draft as stored (staged drags are not what gets
 * published). `canSchedule` = the 主管.
 */
export function rosterNotes(saved: DraftView, now: number, canSchedule: boolean): PageNote[] {
  const published = saved.period.status === 'published';
  const status = published
    ? `已發佈（${saved.period.publishedAt ? taipei(Date.parse(saved.period.publishedAt)) : ''}）。同事已看得到；修改會直接生效並留紀錄。`
    : publishStatusText(saved, now);
  // Nobody else will do it: the 主管 has to press 發佈.
  const overdue = !published && !!saved.autoPublish && now >= saved.window.publishesAt && !willPublish(saved, now);
  const out: PageNote[] = [
    { kind: 'status', parts: [{ id: `${overdue ? '!' : ''}${status}` }], html: `<p>${esc(status)}</p>`, todo: overdue },
    ...autoPublishNotes(saved, now),
  ];
  if (saved.window.state === 'open' && !published) {
    const closes = taipei(saved.window.closesAt);
    out.push({ kind: 'registering', parts: [{ id: closes }], html: `<p class="over-note">休假登記中（${closes} 截止），現在排的班可能還會變。</p>` });
  }
  if (saved.pendingLeaves) {
    out.push({
      kind: 'pendingLeaves', parts: [{ id: '', n: saved.pendingLeaves }], todo: true, tone: 'warn',
      html: `<p class="over-note">還有 ${saved.pendingLeaves} 筆休假待核准：排班不會把它當成休假，請先到休假管理處理。</p>`,
    });
  }
  if (!canSchedule && !published) {
    out.push({ kind: 'role', parts: [{ id: '' }], everywhere: true, html: '<p class="fine">自動排班與發佈只有主管可以做；店長可以查看、手動調整、列印。</p>' });
  }
  return out;
}

function autoPublishNotes(saved: DraftView, now: number): PageNote[] {
  const auto = saved.autoPublish;
  if (!auto || !saved.checkInput) return []; // older server
  const check = autoPublishCheck(saved.checkInput, assignmentsOf(saved.grid));
  const empty = check.reasons[0] === NO_ROSTER;
  const past = now >= saved.window.publishesAt;
  const at = taipei(saved.window.publishesAt);
  const out: PageNote[] = [];

  if (willPublish(saved, now)) {
    if (past && check.reasons.length) {
      out.push({
        kind: 'blocked', parts: listed(check.reasons), todo: true, tone: 'stop',
        html: `<strong>沒有自動公佈（原定 ${at}）</strong>${list(check.reasons)}
        <p>${empty ? '排好班表後' : '修正並儲存後'}，系統會在約 10 分鐘內自動公佈；主管也可以直接按「發佈」。</p>`,
      });
    } else if (past) {
      out.push(now < saved.window.publishesAt + LATE_MS
        ? { kind: 'soon', parts: [{ id: at }], html: '<p>檢查已通過，系統會在約 10 分鐘內自動公佈。</p>' }
        : {
            kind: 'late', parts: [{ id: at }], todo: true, tone: 'stop',
            html: `<strong>還沒有自動公佈（原定 ${at}）</strong><p>檢查已通過。如果剛修好班表，請等約 10 分鐘；過了還沒公佈，請主管按「發佈」。</p>`,
          });
    } else if (check.reasons.length && (!empty || saved.window.state === 'closed')) {
      out.push({ kind: 'willBlock', parts: listed(check.reasons), todo: true, tone: 'warn', html: `<strong>照目前的班表，${at} 不會自動公佈</strong>${list(check.reasons)}` });
    }
  }
  if (auto.notReplanned.length) {
    const roles = auto.notReplanned.map((r) => ROLE_NAME[r]);
    out.push({
      kind: 'notReplanned', parts: listed(roles), todo: true, tone: 'warn',
      html: `<strong>登記截止後還沒有重新排班（${roles.join('、')}）</strong><p>登記已於 ${taipei(saved.window.closesAt)} 截止，最後登記的休假可能還沒排進班表。請按${roles.map((r) => `「${r}排班」`).join('、')}，或確認目前的班表沒問題。</p>`,
    });
  }
  const reminder = empty ? null : reminderNote(check, willPublish(saved, now));
  return reminder ? [...out, reminder] : out;
}

/** What never stops the publishing, in one block; null when there is nothing. */
function reminderNote(c: AutoPublishCheck, auto: boolean): PageNote | null {
  const noPharmacist = c.noPharmacist.map((x) => slotText(x.date, x.shift));
  const counts = auto && c.gaps + c.otherViolations > 0;
  const lines = [
    noPharmacist.length ? `沒有藥師：${noPharmacist.join('、')}` : '',
    c.shiftOff.length ? `排到登記不上的班（休早班／休晚班）：${c.shiftOff.join('、')}` : '',
    counts ? `缺口 ${c.gaps} 個、其他違規 ${c.otherViolations} 個（按「測試排班」看清單）` : '',
  ].filter(Boolean);
  if (!lines.length) return null;
  const count = (id: string, n: number) => (counts && n ? [{ id, n }] : []);
  return {
    kind: 'reminder', tone: 'warn',
    parts: [...listed(noPharmacist, 'rx '), ...listed(c.shiftOff, 'off '), ...count('gaps', c.gaps), ...count('violations', c.otherViolations)],
    html: `<strong>提醒${auto ? '（不影響自動公佈）' : ''}</strong>${list(lines)}`,
  };
}
