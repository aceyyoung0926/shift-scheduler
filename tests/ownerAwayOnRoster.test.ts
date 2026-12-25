import { describe, expect, it } from 'vitest';
import { FakeIdentityVerifier, FixedClock, InMemoryRepository, MemoryTokenService } from '../src/adapters/memory/InMemoryRepository';
import { handleRequest } from '../src/app/api';
import { MANAGER_EMAIL_RULE, OWNER_EMAIL_RULE, type LoginResult } from '../src/app/auth';
import type { PeriodGrid } from '../src/app/getPeriodGrid';
import type { WeekRoster } from '../src/app/getWeekRoster';
import { addDays, datesFrom } from '../src/domain/dates';
import type { OwnerAway, Staff } from '../src/domain/types';
import { gridHtml, gridTableHtml } from '../web/src/grid';
import { ownerAwayDayHtml, ownerAwayTodayHtml } from '../web/src/ownerAwayTag';
import { buildRosterSheet } from '../web/src/printSheet';

// 主管不在 is told to everybody (owner 2026-12-25): the date and the time, nothing else.
// NOW is published, NEXT is being registered. Today is Tue 2026-12-08.
const NOW = '2026-11-30';
const NEXT = '2027-01-11';
const TODAY = '2026-12-08';
const WED = '2026-12-09';
const NEXT_WED = '2027-01-13';
const EVERYONE = ['a1', 'boss', 'owner'];

const person = (id: string, role: Staff['role']): Staff => ({
  id, name: id.toUpperCase(), shortName: id[0], role, allowedShifts: ['early', 'late'], email: `${id}@example.com`, startDate: null, endDate: null,
});
/** Whatever only the 主管 may read carries the word SECRET. */
const away = (date: string, from: string | null = null, to: string | null = null, n = 1): OwnerAway => ({
  id: `SECRET-${date}-${n}`, date, from, to, note: 'SECRET note', updatedAt: 'SECRET stamp',
});
const AWAY = [away(TODAY, '14:00', '17:30', 2), away(TODAY, '09:00', '12:00'), away(WED), away(NEXT_WED, '10:00', '11:00')];

function setup(ownerAway: OwnerAway[] = AWAY, rules: Record<string, string> = {}) {
  const repo = new InMemoryRepository({
    staff: [person('p1', 'pharmacist'), person('a1', 'assistant')],
    periods: [{ id: NOW, startDate: NOW, endDate: addDays(NOW, 41), status: 'published' }, { id: NEXT, startDate: NEXT, endDate: addDays(NEXT, 41), status: 'scheduling' }],
    roster: datesFrom(NOW, 42).map((date) => ({ periodId: NOW, date, shift: 'early' as const, staffId: 'a1', source: 'auto' as const })),
    ownerAway,
    rules: { [MANAGER_EMAIL_RULE]: 'boss@example.com', [OWNER_EMAIL_RULE]: 'owner@example.com', ...rules },
  });
  const clock = new FixedClock(TODAY);
  clock.at(`${TODAY}T09:00:00+08:00`);
  const deps = { repo, clock, identity: new FakeIdentityVerifier(), tokens: new MemoryTokenService() };
  const call = (who: string, action: string, params: Record<string, string> = {}) => {
    const login = handleRequest(deps, { action: 'login', idToken: `${who}@example.com` });
    if (!login.ok) throw new Error(login.error.message);
    return handleRequest(deps, { action, token: (login.data as LoginResult).token, ...params });
  };
  const get = <T>(who: string, action: string, params: Record<string, string> = {}): T => {
    const res = call(who, action, params);
    if (!res.ok) throw new Error(res.error.code);
    return res.data as T;
  };
  const week = (who: string, date = TODAY) => get<WeekRoster>(who, 'weekRoster', { upcoming: '1', week: date });
  const grid = (who: string, periodId = NOW) => get<PeriodGrid>(who, 'periodGrid', { upcoming: '1', forms: '1', periodId });
  return { call, get, week, grid };
}

const TWO = [{ from: '09:00', to: '12:00' }, { from: '14:00', to: '17:30' }];
const WHOLE = [{ from: null, to: null }];
const told = (days: { date: string; ownerAway?: unknown }[]) => days.filter((d) => d.ownerAway).map((d) => [d.date, d.ownerAway]);

describe('主管不在 on the rosters', () => {
  const s = setup();

  it('tells everybody the days and times, earliest first, in the week and in the period', () => {
    for (const who of EVERYONE) {
      expect(told(s.week(who).days)).toEqual([[TODAY, TWO], [WED, WHOLE]]);
      expect(told(s.grid(who).dates)).toEqual([[TODAY, TWO], [WED, WHOLE]]);
    }
  });

  it('also on days whose roster is not published, and to an app that does not ask for those', () => {
    for (const who of EVERYONE) {
      expect(told(s.week(who, NEXT).days)).toEqual([[NEXT_WED, [{ from: '10:00', to: '11:00' }]]]);
      expect(told(s.grid(who, NEXT).dates)).toEqual([[NEXT_WED, [{ from: '10:00', to: '11:00' }]]]);
    }
    expect(told(s.get<WeekRoster>('a1', 'weekRoster', { week: TODAY }).days)).toHaveLength(2);
  });

  it('nobody but the 主管 is sent the note, the id or when it was entered', () => {
    for (const who of ['a1', 'boss']) {
      const answers = [
        s.week(who), s.week(who, NEXT), s.grid(who), s.grid(who, NEXT), s.get(who, 'weekRoster'), s.get(who, 'periodGrid'), s.get(who, 'banners'), s.get(who, 'yearStats'),
        ...(who === 'boss' ? [s.get(who, 'adminDraft', { periodId: NEXT })] : [s.get(who, 'registration')]),
      ];
      expect(JSON.stringify(answers)).not.toContain('SECRET');
    }
    // On the rosters the 主管 gets the same as everybody; the notes stay on the 主管's own page.
    expect(JSON.stringify([s.week('owner'), s.grid('owner')])).not.toContain('SECRET');
    expect(JSON.stringify(s.get('owner', 'ownerAway'))).toContain('SECRET note');
  });

  it('the page and its changes stay the 主管\'s alone', () => {
    for (const who of ['a1', 'boss']) {
      expect(s.call(who, 'ownerAway')).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(s.call(who, 'saveOwnerAway', { date: WED })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
      expect(s.call(who, 'deleteOwnerAway', { id: AWAY[0].id })).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    }
  });

  it('is not roster or leave data: the colleagues\' cutoffs do not hide it, and still hide the rest', () => {
    const cut = setup(AWAY, { 員工可見班表起日: NEXT, 員工可見請假起日: NEXT });
    const week = cut.week('a1');
    expect(told(week.days)).toEqual([[TODAY, TWO], [WED, WHOLE]]);
    expect(week.days.every((d) => d.hidden && !d.early.length && !d.late.length)).toBe(true);
    // The grid has no days before the cutoff; today is still told above it.
    expect(cut.grid('a1', NEXT).ownerAwayToday).toEqual({ date: TODAY, spans: TWO });
  });

  it('changes nothing else: people, head counts and statistics are the same without it', () => {
    const none = setup([]);
    for (const who of EVERYONE) {
      const { ownerAwayToday, ...grid } = s.grid(who);
      expect(ownerAwayToday).toBeDefined();
      expect({ ...grid, dates: grid.dates.map(({ ownerAway: _, ...d }) => d) }).toEqual(none.grid(who));
      const week = s.week(who);
      expect({ ...week, days: week.days.map(({ ownerAway: _, ...d }) => d) }).toEqual(none.week(who));
      expect(s.get(who, 'yearStats')).toEqual(none.get(who, 'yearStats'));
    }
  });
});

describe('主管不在 on the screen', () => {
  const g = setup().grid('a1');

  it('phone: one line under the date', () => {
    expect(ownerAwayDayHtml(TWO)).toBe('<p class="owner-away">主管不在　09:00–12:00、14:00–17:30</p>');
    expect(ownerAwayDayHtml(WHOLE)).toBe('<p class="owner-away">主管不在　整天</p>');
    expect(ownerAwayDayHtml(undefined)).toBe('');
  });

  it('grid: one row, in the upper table only, and none when nobody is out', () => {
    const html = gridTableHtml(g);
    expect(html.match(/hd-away/g)).toHaveLength(1);
    expect(html).toContain('<span>14:00<br>17:30</span>');
    expect(html).toContain('<span>整天</span>');
    expect(gridTableHtml(setup([]).grid('a1'))).not.toContain('主管不在');
  });

  it('grid: a line for today, not from a copy stored on another day', () => {
    expect(gridHtml(g, '', TODAY)).toContain('今天主管不在　09:00–12:00、14:00–17:30');
    expect(ownerAwayTodayHtml(g, WED)).toBe('');
    expect(ownerAwayTodayHtml(setup([away(WED)]).grid('a1'), TODAY)).toBe('');
  });

  it('is not on the printed sheet or the downloaded image', () => {
    const sheet = (grid: PeriodGrid) => JSON.stringify(buildRosterSheet(grid, { draft: false, printedAt: '' }));
    expect(sheet(g)).toBe(sheet(setup([]).grid('a1')));
    expect(sheet(g)).not.toContain('不在');
  });
});
