// 額滿協調 (docs/leave-coordination.md) as HTML for 休假登記 and 休假管理. Pure (unit tested under Node); the two
// pages own the clicks. `confirming` = the first tap of a two-tap action, as "<action>:<id>".

import type { CoordinationView, EscalatedCoordination, MyCoordination } from '../../src/app/coordination';
import type { DayStatus } from '../../src/app/leave';
import { weekdayIndex } from '../../src/domain/dates';
import type { CoordinationAnswer, LeaveType } from '../../src/domain/types';
import { LEAVE_NAME } from './leavePalette';
import { taipeiTime } from './ui';

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const day = (iso: string) => `${mmdd(iso)}（${'一二三四五六日'[weekdayIndex(iso)]}）`;
const button = (attr: string, label: string, busy: boolean, cls = '') =>
  `<button class="primary small${cls}" ${attr} ${busy ? 'disabled' : ''}>${label}</button>`;
const quote = (message: string) => (message ? `<p class="co-say">「${esc(message)}」</p>` : '');

export const isOngoing = (c: MyCoordination): boolean => c.status === 'asking' || c.status === 'escalated';

/** The viewer's request still under way for the day. */
export const ongoingOn = (view: CoordinationView | undefined, date: string): MyCoordination | undefined =>
  view?.mine.find((c) => c.date === date && isOngoing(c));

/** Colleagues' requests waiting for the viewer's answer, at the top of 休假登記. `linked` = the one a mail led to. '' = none. */
export function askedHtml(view: CoordinationView | undefined, confirming: string, busy: boolean, linked = ''): string {
  if (!view?.asked.length) return '';
  const items = view.asked.map((c) => {
    const head = `<strong>${esc(c.name)}</strong> 想在 <strong>${day(c.date)}</strong> 休假，但這天已額滿。`;
    // null = a kind colleagues may not read, missing = an older server or a cached answer: no line then.
    const kind = c.type ? `<p class="fine">假別：<small class="kind lv-${c.type}">${LEAVE_NAME[c.type]}</small></p>` : '';
    const actions =
      confirming === `agree:${c.id}`
        ? `<p class="co-warn" role="alert">同意後，你 ${day(c.date)}的休假會取消，改由 ${esc(c.name)} 休這天。確定嗎？</p>
           <div class="co-actions">${button(`data-co-agree="${esc(c.id)}"`, '確定，取消我的休假', busy, ' danger')}${button('data-co-back', '先不要', busy, ' plain')}</div>`
        : `<div class="co-actions">${c.free ? '' : button(`data-co-confirm="agree:${esc(c.id)}"`, '同意讓出', busy)}${button(`data-co-refuse="${esc(c.id)}"`, '不同意', busy, ' plain')}</div>`;
    const hint = c.free
      ? `<p class="fine">這天剛好有空名額，${esc(c.name)} 可以直接登記，你不用讓。</p>`
      : `<p class="fine">同意的話，你這天的休假會取消。不同意不用寫理由。</p>`;
    return `<div class="co-item${c.id === linked ? ' co-linked' : ''}"><p>${head}</p>${kind}${quote(c.message)}${hint}<p class="fine">請在 ${taipeiTime(c.expiresAt)} 前回覆，沒回覆視為沒有同意。</p>${actions}</div>`;
  });
  return `<section class="panel co-asked"><h2>等你回覆的協調需求（${view.asked.length}）</h2>${items.join('')}</section>`;
}

function stateText(c: MyCoordination): string {
  switch (c.status) {
    case 'asking':
      return `詢問同事中：問了 ${c.asked} 人，${c.refused} 人不同意，${c.waiting} 人還沒回覆（${taipeiTime(c.expiresAt)} 前）`;
    case 'escalated':
      return c.reason === 'nobody' ? '這天沒有可以詢問的同事，已轉給店長／主管處理' : `${c.reason === 'refused' ? '同事都不同意' : '沒有同事同意'}，已轉給店長／主管處理`;
    case 'agreed':
      return '有同事同意，已幫你登記';
    case 'approved':
      return '店長／主管同意，已幫你登記';
    case 'declined':
      return '店長／主管不同意，沒有登記';
    case 'ended':
      return '班表已公佈，需求已結束，沒有登記';
    default:
      return '已撤回';
  }
}

/** Who the applicant should remind themself. */
export const unreachedText = (names: string[] | undefined): string => (names?.length ? `Email 沒有寄到：${names.map(esc).join('、')}，請直接提醒對方進系統回覆。` : '');

const myItem = (c: MyCoordination, busy: boolean): string =>
  `<div class="co-item"><p><strong>${day(c.date)}</strong>　${LEAVE_NAME[c.type]}</p><p class="fine">${stateText(c)}</p>${
    c.status === 'asking' && c.unreached?.length ? `<p class="co-unreached">${unreachedText(c.unreached)}</p>` : ''
  }${
    c.free ? '<p class="co-free">現在有空名額，可以直接點這天登記（先到先贏，不會自動幫你登記）。</p>' : ''
  }${isOngoing(c) ? `<div class="co-actions">${button(`data-co-withdraw="${esc(c.id)}"`, '撤回需求', busy, ' plain')}</div>` : ''}</div>`;

/** The viewer's own requests and their results. '' = none. */
export function mineHtml(view: CoordinationView | undefined, busy: boolean): string {
  if (!view?.mine.length) return '';
  return `<section class="panel"><h2>我的協調需求</h2>${view.mine.map((c) => myItem(c, busy)).join('')}</section>`;
}

/** Under the day's list of a full day: send a request (`type` null = a 單班 choice is on, which is no whole day). */
export function requestHtml(d: DayStatus, view: CoordinationView, type: LeaveType | null, message: string, busy: boolean): string {
  const now = ongoingOn(view, d.date);
  if (now) return `<p class="fine">你已經發出協調需求。${stateText(now)}</p>`;
  if (!type) return '<p class="fine">這天全天休已額滿。要休全天，請先在上方「全天」選假別，再點這天發協調需求。</p>';
  return `<div class="co-form"><p>這天已額滿。想休的話，先問這天已登記休假的同職務同事願不願意讓給你。</p>
    <p class="fine">假別：${LEAVE_NAME[type]}（要換請在上方選）。同事會看到你的名字、日期、假別和下面這句話。</p>
    <input type="text" maxlength="100" data-co-message aria-label="想跟同事說的話（可不填）" placeholder="想跟同事說的話（可不填）" value="${esc(message)}">
    ${button(`data-co-request="${d.date}"`, '發協調需求', busy)}
    <p class="fine">有人同意就直接幫你登記；全部不同意，或 ${view.hours} 小時內（最晚到登記截止）沒有人同意，會轉給店長／主管決定。</p></div>`;
}

const ANSWER: Record<CoordinationAnswer, string> = {
  waiting: '還沒回覆',
  agreed: '同意',
  refused: '不同意',
  gone: '已不休這天',
  expired: '沒有回覆',
  closed: '不用回覆了',
};

/** 休假管理: requests nobody agreed to. '' = none (or an older server). */
export function escalatedHtml(list: EscalatedCoordination[] | undefined, confirming: string, busy: boolean): string {
  if (!list?.length) return '';
  const items = list.map((c) => {
    const role = c.role === 'pharmacist' ? '藥師' : '助理';
    const sure = (kind: 'approve' | 'decline') => confirming === `${kind}:${c.id}`;
    const act = (kind: 'approve' | 'decline', label: string, cls = '') =>
      sure(kind) ? button(`data-co-${kind}="${esc(c.id)}"`, `確定${label}？`, busy, ' danger') : button(`data-co-confirm="${kind}:${esc(c.id)}"`, label, busy, cls);
    const over = c.taken >= c.cap ? `，同意後會變 ${c.taken + 1}/${c.cap}（超額）` : '，現在有空名額';
    return `<div class="co-item"><p><strong>${esc(c.name)}</strong>（${role}）　<strong>${day(c.date)}</strong>　${LEAVE_NAME[c.type]}</p>${quote(c.message)}
      <p class="fine">${esc(c.reason)}${c.answers.length ? `：${c.answers.map((a) => `${esc(a.name)} ${ANSWER[a.answer]}`).join('、')}` : ''}</p>
      <p class="fine">這天${role}休假 ${c.taken}/${c.cap}${over}。${taipeiTime(c.submittedAt)} 送出</p>
      ${c.onRoster ? `<p class="co-warn">班表已排 ${esc(c.name)} 這天上班。同意後要記得改班表，不然不會自動公佈。</p>` : ''}
      <div class="co-actions">${act('approve', '同意')}${act('decline', '不同意', ' plain')}</div></div>`;
  });
  return `<section class="panel co-asked"><h2>協調不成待處理（${list.length}）</h2>
    <p class="fine">同意＝幫申請人登記（可超過名額，直接算已核准）。店長、主管任一人決定就算數。</p>${items.join('')}</section>`;
}
