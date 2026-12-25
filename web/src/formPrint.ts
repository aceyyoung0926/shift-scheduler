import type { AttendanceView } from '../../src/app/attendance';
import { proxyLabel, type SignOff, type SignOffLevel } from '../../src/app/formPrint';
import type { LeaveFormView } from '../../src/app/leaveForms';
import type { ProofInfo } from '../../src/app/proofs';
import type { LeaveKind, Reviewer } from '../../src/domain/types';
import type { ProofApi } from './proofPhotos';
import type { ToolButton } from './rosterTools';
import { personalize } from '../../src/app/titleNames';
import { applyTitleNames, currentTitleNames } from './titleNames';

// V8 #35: the printed 員工請假單 and 出勤異常申請表, laid out like the paper
// forms. The signature boxes hold the 電子簽核紀錄 (角色、姓名、時間、動作);
// proof photos go on a second page. Printed through the browser only (the
// print dialog can save a PDF). Page builders are plain strings so they can be
// tested without a DOM.

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const SHIFT_NAME = { early: '早班', late: '晚班' } as const;
const box = (on: boolean, label: string) => `<span class="pf-box">${on ? '■' : '□'}${label}</span>`;

/** "2026 年 12 月 9 日". */
const ymd = (iso: string) => `${iso.slice(0, 4)} 年 ${Number(iso.slice(5, 7))} 月 ${Number(iso.slice(8, 10))} 日`;
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}（${WEEKDAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]}）`;

/** Taipei date and time of an ISO instant: { date: "2026-12-08", time: "09:05" }. */
function taipeiParts(iso: string): { date: string; time: string } {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Taipei',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const get = (t: string) => p.find((x) => x.type === t)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
}

/** "2026/12/08 09:05" Taipei. */
export function stamp(iso: string): string {
  const { date, time } = taipeiParts(iso);
  return `${date.replace(/-/g, '/')} ${time}`;
}

/** One signature box: every sign-off of that level, or a dash. */
/** 角色 + 姓名, or the full name alone once the page shows names for 店長 / 主管 (e.g. not 「小美 王小美」). */
function signer(t: SignOff): string {
  const role = personalize(t.role, currentTitleNames());
  return role !== t.role && t.name.includes(role) ? t.name : [role, t.name].filter(Boolean).join(' ');
}

function signBox(trail: SignOff[], level: SignOffLevel, empty = '—'): string {
  const lines = trail
    .filter((t) => t.level === level)
    .map(
      (t) => `<div class="pf-sign">
        <div><b>${esc(signer(t))}</b></div>
        <div>${stamp(t.at)}</div>
        <div class="pf-act">${esc(t.action)}</div>
        ${t.note ? `<div class="pf-note">原因：${esc(t.note)}</div>` : ''}
      </div>`,
    )
    .join('');
  return lines || `<div class="pf-empty">${empty}</div>`;
}

/** Small marks printed under the title (逾期、代填、拆單、不是最終狀態). */
function marks(f: { overdue: boolean; proxy: boolean; proxyBy?: Reviewer; status: string; statusLabel: string; splitFrom?: string | null }): string {
  const m = [
    f.status !== 'approved' ? `<span class="pf-status">狀態：${esc(f.statusLabel)}</span>` : '',
    f.overdue ? '<span>逾期申請</span>' : '',
    f.proxy ? `<span>${proxyLabel(f.proxyBy)}</span>` : '',
    f.splitFrom ? `<span>拆自 ${esc(f.splitFrom)}</span>` : '',
  ].filter(Boolean);
  return m.length ? `<div class="pf-marks">${m.join('')}</div>` : '';
}

const liveProofs = (proofs: ProofInfo[]) => proofs.filter((p) => !p.expired);

function proofLine(proofs: ProofInfo[], hasProof: boolean): string {
  const live = liveProofs(proofs).length;
  const expired = proofs.length - live;
  if (!hasProof && !proofs.length) return `${box(false, '有')} ${box(true, '無')}`;
  const what = [live ? `照片 ${live} 張（見下一頁）` : '', expired ? `${expired} 張已過保存年限刪除` : ''].filter(Boolean).join('，');
  return `${box(true, '有')}，隨附文件：${what || '照片'} ${box(false, '無')}`;
}

/** Order of the 假別 boxes on the paper form (休假 is 休假登記, never ticked here). */
const PAPER_KINDS: [LeaveKind | 'vacation', string][] = [
  ['business', '公差'],
  ['official', '公假'],
  ['vacation', '休假'],
  ['personal', '事假'],
  ['sick', '病假'],
  ['bereavement', '喪假'],
  ['marriage', '婚假'],
  ['maternity', '產假'],
  ['compTime', '補休'],
  ['special', '特休'],
  ['familyCare', '家庭照顧假'],
  ['menstrual', '生理假'],
  ['occupational', '公傷病假'],
  ['prenatal', '產檢假'],
  ['paternity', '陪產檢及陪產假'],
  ['pregnancyRest', '安胎休養'],
  ['other', '其他'],
];

/** Page 1 of a printed 員工請假單. */
export function leaveFormPage(f: LeaveFormView): string {
  const first = f.days[0].date;
  const last = f.days[f.days.length - 1].date;
  const subs = f.from
    ? '—（部分時數，班表不換人）'
    : f.days.some((d) => d.substitute)
      ? f.days.map((d) => `${md(d.date)} ${d.substitute ? esc(f.names[d.substitute] ?? d.substitute) : '無'}`).join('<br>')
      : '無';
  const kinds = PAPER_KINDS.map(([k, label]) => box(f.kind === k, label)).join(' ');
  const total = f.from ? `${f.dayCount} 日（${f.hours} 小時）` : `${f.dayCount} 日`;
  const detail = f.days.map((d) => `${md(d.date)} ${d.shifts.map((s) => SHIFT_NAME[s]).join('＋')}`).join('、');
  const pay = f.pay;
  const deduct = f.deductAttendance;
  return `<section class="pf-page">
    <h1 class="pf-title">員 工 請 假 單</h1>
    <div class="pf-head"><span>填表日期 ${ymd(taipeiParts(f.submittedAt).date)}</span><span class="pf-id">單號 ${esc(f.id)}</span></div>
    ${marks(f)}
    <table class="pf-table">
      <tr><th>請假人姓名</th><td>${esc(f.name)}</td><th>職務代理人姓名</th><td>${subs}</td></tr>
      <tr><th>假別</th><td colspan="3" class="pf-kinds">${kinds}</td></tr>
      <tr><th rowspan="3">請假日數</th><td colspan="2">自 ${ymd(first)} ${esc(f.print.from)}</td><td rowspan="2" class="pf-total">共計 ${total}</td></tr>
      <tr><td colspan="2">至 ${ymd(last)} ${esc(f.print.to)}</td></tr>
      <tr><td colspan="3" class="pf-small">班別：${detail}</td></tr>
      <tr><th>事由</th><td colspan="3" class="pf-reason">${esc(f.reason) || '—'}</td></tr>
      <tr><th>證明文件</th><td colspan="3">${proofLine(f.proofs, f.hasProof)}${f.proofSeen ? '　（店長已看過證明）' : ''}</td></tr>
    </table>
    <table class="pf-table pf-signs">
      <tr><th>申請人</th><th>店長</th><th>主管</th></tr>
      <tr><td>${signBox(f.print.trail, 'applicant')}</td><td>${signBox(f.print.trail, 'manager')}</td><td>${signBox(f.print.trail, 'owner')}</td></tr>
    </table>
    <table class="pf-table">
      <tr><th>工資給付</th><td>${box(pay === 'full', '工資發給')} ${box(pay === 'half', '折半發給')} ${box(pay === 'none', '不給工資')}</td></tr>
      <tr><th>全勤獎金</th><td>${box(deduct === false, '不扣全勤')} ${box(deduct === true, '扣全勤')}${deduct ? '（依天數比例扣）' : ''}</td></tr>
    </table>
    <p class="pf-foot">電子簽核，以上紀錄取代紙本簽名。列印 ${stamp(new Date().toISOString())}</p>
  </section>`;
}

const hm = (minutes: number) => `共計 ${Math.floor(minutes / 60)} 小時 ${minutes % 60} 分`;
const REASON_LABEL = { traffic: '交通', family: '家庭', health: '身體不適', other: '其他' } as const;

/** Who ticked 已看過證明: whoever approved (an approved form voided since keeps only the last decision). */
export const proofSeenBy = (f: Pick<AttendanceView, 'trail' | 'status'>): string =>
  (f.status === 'approved' && f.trail.find((t) => t.level !== 'applicant' && t.action.includes('核准'))?.role) || '審核人';

/** Page 1 of a printed 出勤異常（遲到／早退／補時數）申請表. */
export function attendanceFormPage(f: AttendanceView): string {
  const sent = taipeiParts(f.submittedAt);
  const [h, m] = sent.time.split(':');
  const row = (label: string, on: boolean, date: string | null, planned: string, actual: string, minutes: number) =>
    `<tr><th>${label}</th><td>${on && date ? md(date) : ''}</td><td>${on ? esc(planned) : ''}</td><td>${on ? esc(actual) : ''}</td><td>${on ? hm(minutes) : ''}</td></tr>`;
  const late = !!f.lateArrival;
  const early = !!f.earlyLeave;
  const makeup = !!f.makeupFrom;
  return `<section class="pf-page">
    <h1 class="pf-title">出勤異常（遲到／早退／補時數）申請表</h1>
    <div class="pf-head"><span></span><span class="pf-id">單號 ${esc(f.id)}</span></div>
    ${marks(f)}
    <table class="pf-table">
      <tr><th>員工姓名</th><td>${esc(f.name)}</td><th>員工編號</th><td>${esc(f.staffId)}</td></tr>
      <tr><th>申請日期</th><td>${ymd(sent.date)}</td><th>填表時間</th><td>${Number(h)} 時 ${m} 分</td></tr>
    </table>
    <h2 class="pf-h2">一、異常類別與時間</h2>
    <p>${box(late, '遲到')}　${box(early, '早退')}　${box(makeup, '申請補時數（補服工時）')}</p>
    <table class="pf-table pf-times">
      <tr><th>項目</th><th>日期</th><th>表定時間</th><th>實際／預計時間</th><th>累計影響時數</th></tr>
      ${row('遲到', late, f.date, f.shiftStart ?? '', f.lateArrival ?? '', f.lateMinutes)}
      ${row('早退', early, f.date, f.shiftEnd ?? '', f.earlyLeave ?? '', f.earlyMinutes)}
      ${row('預計補時（補班）', makeup, f.makeupDate, `${f.makeupFrom ?? ''} 至 ${f.makeupTo ?? ''}`, '', f.makeupMinutes)}
    </table>
    <p class="pf-small">當天班別：${f.shifts.length ? `${f.shifts.map((s) => SHIFT_NAME[s]).join('＋')}${f.shiftStart ? ` ${f.shiftStart}–${f.shiftEnd}` : ''}` : '未排班'}</p>
    <h2 class="pf-h2">二、具體事由說明</h2>
    <div class="pf-reason pf-boxed">${REASON_LABEL[f.reasonKind]}${f.reason ? `：${esc(f.reason)}` : ''}</div>
    <p>證明文件隨附：${proofLine(f.proofs, f.hasProof)}${f.proofSeen ? `　（${proofSeenBy(f)}已看過證明）` : ''}</p>
    <h2 class="pf-h2">三、簽核紀錄</h2>
    <table class="pf-table pf-signs">
      <tr><th>申請同仁</th><th>店長簽核</th><th>主管核准</th></tr>
      <tr><td>${signBox(f.trail, 'applicant')}</td><td>${signBox(f.trail, 'manager', f.trail.some((t) => t.level === 'owner') ? '—（由主管審核）' : undefined)}</td><td>${signBox(f.trail, 'owner', '—（主管於每日摘要查閱）')}</td></tr>
    </table>
    <p class="pf-foot">電子簽核，以上紀錄取代紙本簽名；核准即建檔，計入年度出勤統計。列印 ${stamp(new Date().toISOString())}</p>
  </section>`;
}

/** A form to print: its first page and the photos for the second. */
export interface PrintForm {
  title: string;
  page: string;
  proofs: ProofInfo[];
}

export const leavePrint = (f: LeaveFormView): PrintForm => ({ title: `${f.name} 請假單`, page: leaveFormPage(f), proofs: f.proofs });
export const attendancePrint = (f: AttendanceView): PrintForm => ({ title: `${f.name} 出勤異常申請表`, page: attendanceFormPage(f), proofs: f.proofs });

/** The photo page of one form (images as data URLs, or an error line per photo). */
export function photoPage(title: string, photos: (string | Error)[]): string {
  const items = photos
    .map((p, i) =>
      typeof p === 'string'
        ? `<figure class="pf-photo"><img src="${p}" alt="證明照片 ${i + 1}"><figcaption>證明照片 ${i + 1}</figcaption></figure>`
        : `<p class="pf-small">證明照片 ${i + 1}：${esc(p.message)}</p>`,
    )
    .join('');
  return `<section class="pf-page pf-photos"><h2 class="pf-h2">${esc(title)}・證明文件</h2>${items}</section>`;
}

/** Runs `fn` over `items` at most `limit` at a time, keeping order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/**
 * Prints the forms on A4 portrait, each form on its own page(s): the form,
 * then its photos when it has any. Fetches the photos first (`progress` tells
 * how far), then opens the browser's print dialog.
 */
export async function printForms(forms: PrintForm[], proofApi: ProofApi, progress: (done: number, total: number) => void = () => {}): Promise<void> {
  const jobs = forms.flatMap((f, fi) => liveProofs(f.proofs).map((p) => ({ fi, id: p.id })));
  let done = 0;
  progress(0, jobs.length);
  const got = await mapLimit(jobs, 4, async (j) => {
    try {
      const p = await proofApi.photo(j.id);
      return `data:${p.mimeType};base64,${p.base64}`;
    } catch (err) {
      return err instanceof Error ? err : new Error(String(err));
    } finally {
      progress(++done, jobs.length);
    }
  });
  const pages = forms.map((f, fi) => {
    const photos = got.filter((_, i) => jobs[i].fi === fi);
    return f.page + (photos.length ? photoPage(f.title, photos) : '');
  });

  document.getElementById('print-root')?.remove();
  document.getElementById('print-page')?.remove();
  const style = document.createElement('style');
  style.id = 'print-page';
  style.textContent = '@page { size: A4 portrait; margin: 12mm; }';
  const root = document.createElement('div');
  root.id = 'print-root';
  root.className = 'pf-root';
  root.innerHTML = pages.join('');
  document.head.append(style);
  document.body.append(root);
  const cleanup = () => {
    root.remove();
    style.remove();
    window.removeEventListener('afterprint', cleanup);
  };
  window.addEventListener('afterprint', cleanup);
  await Promise.all([...root.querySelectorAll('img')].map((img) => img.decode().catch(() => undefined)));
  applyTitleNames(root);
  window.print();
}

/** The 列印 link shown on every form line. */
export const printButton = (id: string) => `<button class="link" data-print-form="${esc(id)}">列印</button>`;

/** The 主管's 批次列印 button for a month's approved forms (a title-bar button; null when there is nothing to print). */
export const batchTool = (count: number): ToolButton | null =>
  count ? { attr: 'data-print-batch', label: `批次列印本月已核准（${count} 張）` } : null;

/**
 * Handles 列印 ([data-print-form]) and 批次列印 ([data-print-batch]) clicks on a
 * page. `say` shows progress and errors (null clears).
 */
export function bindFormPrint(
  app: HTMLElement,
  signal: AbortSignal,
  proofApi: ProofApi,
  opts: { find: (id: string) => PrintForm | undefined; batch?: () => PrintForm[]; say: (html: string | null) => void },
): void {
  let printing = false;
  const run = async (forms: PrintForm[]) => {
    if (printing || !forms.length) return;
    printing = true;
    try {
      await printForms(forms, proofApi, (done, total) =>
        opts.say(total ? `<p>準備列印 ${forms.length} 張…（照片 ${done}/${total}）</p>` : `<p>準備列印 ${forms.length} 張…</p>`),
      );
      opts.say(null);
    } catch (err) {
      opts.say(`<p class="error">${esc((err as Error).message)}</p>`);
    } finally {
      printing = false;
    }
  };
  app.addEventListener(
    'click',
    (e) => {
      const t = (e.target as HTMLElement).closest<HTMLElement>('button');
      if (!t) return;
      if (t.dataset.printForm) {
        const f = opts.find(t.dataset.printForm);
        if (f) void run([f]);
      } else if (t.hasAttribute('data-print-batch') && opts.batch) void run(opts.batch());
    },
    { signal },
  );
}

/** Batch order: by first day, then name. */
export function byDateThenName<T extends { date: string; name: string }>(a: T, b: T): number {
  return a.date.localeCompare(b.date) || a.name.localeCompare(b.name, 'zh-Hant');
}
