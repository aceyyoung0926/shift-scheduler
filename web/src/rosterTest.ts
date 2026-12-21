// 測試排班 on the 排班 page: the button in the title bar and the result panel. Pure strings (tested under Node);
// the checking itself is `testRoster` (src/scheduler/testRoster.ts), the same rule code 自動排班 plans with.

import { weekdayIndex } from '../../src/domain/dates';
import type { ShiftCode } from '../../src/domain/types';
import { splitByGroup, type Finding, type FindingGroup, type RosterTest } from '../../src/scheduler/testRoster';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const SHIFT_NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
const ROLE_NAME = { pharmacist: '藥師', assistant: '助理' } as const;
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const mdw = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}（${WEEKDAYS[weekdayIndex(iso)]}）`;

/** Findings about the whole period (no one day to name). */
const PERIOD_WIDE = new Set(['periodDaysUnder', 'idealShortfall', 'weekendFairness', 'shiftBalance']);

/** The 測試排班 button (店長 and 主管: the check only reads the roster). Disabled without a roster. */
export const testToolHtml = (hasRoster: boolean, busy: boolean): string =>
  `<button type="button" class="tool tool-act" data-test-roster title="${hasRoster ? '不重排任何格子，只用目前的班表（含尚未儲存的變更）檢查規則' : '這一期還沒有班表'}"${!hasRoster || busy ? ' disabled' : ''}>測試排班</button>`;

/** 「1/11（一）早班・王小明」: where a finding is. */
export function findingWhere(f: Finding): string {
  const when = PERIOD_WIDE.has(f.rule) ? '整期' : f.rule === 'weekTarget' ? `${mdw(f.date)} 那週` : `${mdw(f.date)}${f.shift ? ` ${SHIFT_NAME[f.shift]}` : ''}`;
  const who = f.name ?? (f.role ? ROLE_NAME[f.role] : '');
  return who ? `${when}・${who}` : when;
}

/** A finding's key for `data-jump`: its list and index. */
const jumpKey = (level: Finding['level'], i: number) => `${level}:${i}`;

/** The finding a `data-jump` value names (null when the list changed under it). */
export function findingAt(t: RosterTest, key: string): Finding | null {
  const [level, i] = key.split(':');
  const list = level === 'violation' ? t.violations : level === 'gap' ? t.gaps : level === 'reminder' ? t.reminders : null;
  return list?.[Number(i)] ?? null;
}

/** `list` = one group's findings of one level; `all` = that level's whole list (the jump key is the index there). */
function listHtml(list: Finding[], cls: string, all: Finding[] = list): string {
  if (!list.length) return '<p class="fine">沒有。</p>';
  return `<ol class="rt-list ${cls}">${list
    .map(
      (f) => `<li><button type="button" class="rt-item" data-jump="${jumpKey(f.level, all.indexOf(f))}" title="跳到這一格">
        <span class="rt-where">${esc(findingWhere(f))}</span><span class="rt-rule">${esc(f.ruleName)}</span>
        <span class="rt-msg">${esc(f.message)}</span>${f.fix ? `<span class="rt-fix">建議：${esc(f.fix)}</span>` : ''}</button></li>`,
    )
    .join('')}</ol>`;
}

/** 藥師 / 助理 / 共同 (both roles together: 晚班／週末人數上限). */
export const GROUP_NAME: Record<FindingGroup, string> = { pharmacist: '藥師', assistant: '助理', common: '共同（藥師＋助理合計）' };

/** One group's block: its own count line and the three lists (owner 2026-12-21: 藥師 and 助理 apart). */
function groupHtml(g: FindingGroup, part: RosterTest, t: RosterTest): string {
  const n = part.violations.length + part.gaps.length;
  const head = n
    ? `<span class="bad">違反 ${part.violations.length}</span>・<span class="warn">缺口 ${part.gaps.length}</span>・提醒 ${part.reminders.length}`
    : `<span class="rt-ok">✓ 符合</span>${part.reminders.length ? `・提醒 ${part.reminders.length}` : ''}`;
  return `<section class="rt-group" data-group="${g}"><h3 class="rt-g">${GROUP_NAME[g]}<small>${head}</small></h3>
    <h4 class="rt-h bad">違反規則（必須改）（${part.violations.length}）</h4>${listHtml(part.violations, 'bad', t.violations)}
    <h4 class="rt-h warn">缺口（${part.gaps.length}）</h4>${listHtml(part.gaps, 'warn', t.gaps)}
    <h4 class="rt-h">提醒（軟規則）（${part.reminders.length}）</h4>${listHtml(part.reminders, 'soft', t.reminders)}</section>`;
}

/** The 藥師 and 助理 blocks, plus 共同 only when it has something. */
export function groupsHtml(t: RosterTest): string {
  const parts = splitByGroup(t);
  const common = parts.common;
  return [
    groupHtml('pharmacist', parts.pharmacist, t),
    groupHtml('assistant', parts.assistant, t),
    common.violations.length + common.gaps.length + common.reminders.length ? groupHtml('common', common, t) : '',
  ].join('');
}

/**
 * The result panel. `unsaved` = staged changes not yet saved (the check ran on them: said plainly). The list
 * follows every later change of the roster on the page (it is computed from what is on screen).
 */
export function rosterTestHtml(t: RosterTest, unsaved: number, checkedAt: string): string {
  const hard = t.violations.length + t.gaps.length;
  const summary = hard
    ? `<p class="rt-sum"><strong class="bad">違反規則 ${t.violations.length}</strong>・<strong class="warn">缺口 ${t.gaps.length}</strong>・提醒 ${t.reminders.length}</p>`
    : `<p class="rt-pass">✓ 全部符合${t.reminders.length ? `<small>沒有違反規則、沒有缺口；另有 ${t.reminders.length} 則提醒（軟規則）可參考</small>` : ''}</p>`;
  return `<section class="panel roster-test" id="roster-test" aria-live="polite">
    <div class="rt-head"><h2>測試排班結果</h2><button type="button" class="link" data-test-close>關閉</button></div>
    ${unsaved
      ? `<p class="rt-unsaved">⚠ 這是用<strong>未儲存</strong>的班表檢查（${unsaved} 項變更尚未儲存）。確認沒問題請按「儲存」。</p>`
      : '<p class="fine">用目前已儲存的班表檢查，沒有重排任何格子。</p>'}
    ${summary}
    ${groupsHtml(t)}
    <p class="fine">${esc(checkedAt)} 檢查。之後拖曳、排上、換人都會自動重新檢查。點一筆會跳到班表上那一格。</p>
  </section>`;
}
