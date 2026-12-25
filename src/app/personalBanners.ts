import { weekdayIndex } from '../domain/dates';
import type { AttendanceForm, IsoDate, LeaveForm, PersonalNotice } from '../domain/types';
import { summarize as summarizeAttendance } from './attendance';
import type { Viewer } from './auth';
import type { Banner } from './banners';
import { summarize } from './leaveForms';
import type { Deps } from './ports';
import { visibleTo } from './visibility';

// The home-page side of personalNotices.ts: only the viewer's own rows, one message per subject, person and day, so a
// batch of changes is one message, and further changes the same day rewrite it instead of adding another.

const DAY_MS = 86_400_000;
/** How long a notice stays under 「公告」. */
const KEEP_DAYS = 14;
/** Changed and changed back within this time: nothing to tell. */
const SLIP_MS = 10 * 60_000;
/** Days written out in one message. */
const MAX_LINES = 10;
const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

const md = (date: IsoDate) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const mdw = (date: IsoDate) => `${md(date)}（${WEEKDAYS[weekdayIndex(date)]}）`;
const taipeiDate = (iso: string): IsoDate => new Date(Date.parse(iso) + 8 * 3_600_000).toISOString().slice(0, 10);

type Topic = 'leave' | 'shift' | 'formFiled' | 'formRejected' | 'formCancelled' | 'attendanceRejected' | 'attendanceVoided';
const topicOf = (n: PersonalNotice): Topic => (n.kind === 'leaveRejected' ? 'leave' : n.kind);
const OPENS: Record<Topic, Banner['opens']> = { leave: 'leave', shift: null, formFiled: 'leaveForms', formRejected: 'leaveForms', formCancelled: 'leaveForms', attendanceRejected: 'attendance', attendanceVoided: 'attendance' };

/** What happened to one day in the end; '' = nothing worth telling. `list` = its changes, oldest first. */
function dayLine(list: PersonalNotice[]): string {
  const first = list[0];
  const last = list[list.length - 1];
  const from = first.kind === 'leaveRejected' ? '' : first.from;
  const day = mdw(first.date);
  if (last.kind === 'leaveRejected') return `${day}退回${last.from}申請`;
  const slip = Date.parse(last.at) - Date.parse(first.at) <= SLIP_MS;
  if (last.kind === 'shift') {
    if (from === last.to) return slip ? '' : `${day}改過又改回${last.to || '沒有班'}`;
    if (!from) return `${day}換上${last.to}`;
    return last.to ? `${day}${from} → ${last.to}` : `${day}${from}換下，這天沒有班`;
  }
  if (from === last.to) return slip ? '' : last.to ? `${day}改過又改回${last.to}` : `${day}登記後又取消`;
  if (!from) return `${day}登記${last.to}`;
  return last.to ? `${day}${from} → ${last.to}` : `${day}取消${from}`;
}

function dayLines(list: PersonalNotice[]): string[] {
  const days = new Map<IsoDate, PersonalNotice[]>();
  for (const n of list) days.set(n.date, [...(days.get(n.date) ?? []), n]);
  return [...days].sort(([a], [b]) => a.localeCompare(b)).map(([, l]) => dayLine(l)).filter(Boolean);
}

const HEAD: Record<Topic, string> = { leave: '改了你的休假登記', shift: '改了你的班表', formFiled: '代填了你的請假單', formRejected: '駁回你的請假單', formCancelled: '取消你的請假', attendanceRejected: '駁回你的出勤異常申請', attendanceVoided: '作廢你的出勤異常申請' };
const isAttendance = (n: PersonalNotice): boolean => n.kind === 'attendanceRejected' || n.kind === 'attendanceVoided';

/** One line per form; the reason comes from the form itself and is shown to its applicant only. */
function formLines(topic: Topic, list: PersonalNotice[], forms: Map<string, LeaveForm>): string[] {
  return list.flatMap((n) => {
    const f = forms.get(n.formId);
    if (!f || (topic === 'formRejected' && f.status !== 'rejected')) return [];
    const reason = topic !== 'formFiled' && f.note ? `，原因：${f.note}` : '';
    return [`${summarize(f)}${reason}${n.to ? `，班表改回 ${n.to}` : ''}`];
  });
}

function attendanceLines(topic: Topic, list: PersonalNotice[], forms: Map<string, AttendanceForm>): string[] {
  return list.flatMap((n) => {
    const f = forms.get(n.formId);
    if (!f || f.status !== (topic === 'attendanceVoided' ? 'voided' : 'rejected')) return [];
    return [`${summarizeAttendance(f)}${f.note ? `，原因：${f.note}` : ''}`];
  });
}

/** What the 店長 / the 主管 changed for the viewer in the last days, newest message first. */
export function personalBanners(deps: Deps, viewer: Viewer): Banner[] {
  const me = viewer.staffId;
  if (!me) return [];
  const since = new Date(deps.clock.now() - KEEP_DAYS * DAY_MS).toISOString();
  const recent = deps.repo.listPersonalNotices(me).filter((n) => n.at >= since);
  if (!recent.length) return [];

  const published = deps.repo.listPeriods().filter((p) => p.status === 'published');
  const shown = recent
    .filter((n) => {
      const topic = topicOf(n);
      if (topic === 'leave') return visibleTo(deps, viewer, n.date, 'leave');
      // A period taken back to a draft is a draft: its shifts are nobody's business until it is out again.
      if (topic === 'shift') return visibleTo(deps, viewer, n.date, 'roster') && published.some((p) => p.startDate <= n.date && n.date <= p.endDate);
      return visibleTo(deps, viewer, n.date);
    })
    .sort((a, b) => a.at.localeCompare(b.at));
  const withForm = shown.filter((n) => n.formId && !isAttendance(n));
  const forms = new Map<string, LeaveForm>();
  if (withForm.length) {
    const dates = withForm.map((n) => n.date).sort();
    for (const f of deps.repo.listLeaveForms(dates[0], dates[dates.length - 1])) if (f.staffId === me) forms.set(f.id, f);
  }

  const attendance = new Map<string, AttendanceForm>();
  const attDates = shown.filter(isAttendance).map((n) => n.date).sort();
  if (attDates.length) {
    for (const f of deps.repo.listAttendance(attDates[0], attDates[attDates.length - 1])) if (f.staffId === me) attendance.set(f.id, f);
  }

  const groups = new Map<string, PersonalNotice[]>();
  for (const n of shown) {
    const key = `${topicOf(n)}|${n.by}|${taipeiDate(n.at)}`;
    groups.set(key, [...(groups.get(key) ?? []), n]);
  }
  return [...groups.values()]
    .sort((a, b) => b[b.length - 1].at.localeCompare(a[a.length - 1].at))
    .flatMap((list): Banner[] => {
      const topic = topicOf(list[0]);
      const lines = topic === 'leave' || topic === 'shift' ? dayLines(list) : isAttendance(list[0]) ? attendanceLines(topic, list, attendance) : formLines(topic, list, forms);
      if (!lines.length) return [];
      const more = lines.length > MAX_LINES ? `；還有 ${lines.length - MAX_LINES} 天也有改` : '';
      const head = `${list[0].by === 'owner' ? '主管' : '店長'} ${md(taipeiDate(list[0].at))} ${HEAD[topic]}`;
      return [{ kind: 'personal', text: `${head}：${lines.slice(0, MAX_LINES).join('；')}${more}`, opens: OPENS[topic] }];
    });
}
