import { isIsoDate } from '../domain/dates';
import {
  BLOCKING_LEAVE_STATUSES,
  isRostered,
  type Coordination,
  type CoordinationAnswer,
  type CoordinationAsk,
  type CoordinationReason,
  type CoordinationStatus,
  type IsoDate,
  type LeaveRequest,
  type LeaveStatus,
  type LeaveType,
  type Role,
  type Staff,
} from '../domain/types';
import type { Viewer } from './auth';
import { mailAsked, unreached } from './coordinationMail';
import { AppError } from './errors';
import { currentWindow, dailyCap, LeaveTx, placesTaken, windowsAround, type RegistrationWindow } from './leave';
import type { AuditEntry, Deps } from './ports';
import { coordinationHours, loadRules, type Rules } from './rules';
import { shownKind } from './shownLeave';
import { requireVisibleDate } from './visibility';

// 額滿協調 (owner 2026-12-25; docs/leave-coordination.md): on a day whose leave places are all taken a colleague
// cannot turn to the 店長 directly. They ask everyone of their role who holds a place; one agrees = the day changes
// hands; nobody does (all refuse, time is up, nobody left to ask) = the 店長 / 主管 decide.
//
// Time and other people's changes move a request on. `settle` works that out from the data whenever a request is
// read, so nothing depends on a trigger having run; every write, and the 10-minute trigger, stores it with an
// AuditLog row. The existing leave / roster / publishing code knows nothing about 協調.

const SYSTEM = '系統（額滿協調）';
const MAX_MESSAGE = 100;
/** The applicant sees a result this long. */
const RESULT_MS = 3 * 86_400_000;

const isoSeconds = (ms: number) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const md = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
const isOngoing = (c: Coordination) => c.status === 'asking' || c.status === 'escalated';
const holds = (l: LeaveRequest) => BLOCKING_LEAVE_STATUSES.includes(l.status);

const REASON_TEXT: Record<CoordinationReason, string> = {
  nobody: '沒有可以詢問的同事',
  refused: '同事都不同意',
  expired: '時限內沒有人同意',
  gone: '被詢問的同事已不佔名額',
  registered: '申請人已登記',
  published: '班表已公佈',
  past: '日期已過',
};

/** Every request as it stands now, and what is needed to judge it. */
class Board {
  readonly rules: Rules;
  readonly staff: Map<string, Staff>;
  readonly windows: RegistrationWindow[];
  readonly items: Coordination[];
  /** As stored, before `settle`. */
  private readonly stored: Map<string, Coordination>;
  private readonly leaves: LeaveRequest[];
  private readonly published: Set<string>;
  private readonly now: number;

  constructor(private readonly deps: Deps) {
    const { repo, clock } = deps;
    const rows = repo.listCoordinations();
    this.stored = new Map(rows.map((c) => [c.id, c]));
    this.now = clock.now();
    this.rules = loadRules(repo);
    const live = rows.filter(isOngoing).map((c) => c.date).sort();
    // Nothing under way (or no tab yet): no other tab is read.
    this.staff = new Map(rows.length ? repo.listStaff().map((s) => [s.id, s]) : []);
    this.leaves = live.length ? repo.listLeaves(live[0], live[live.length - 1]) : [];
    this.published = new Set(live.length ? repo.listPeriods().filter((p) => p.status === 'published').map((p) => p.id) : []);
    this.windows = live.length ? windowsAround(deps, this.rules) : [];
    this.items = rows.map((c) => (isOngoing(c) ? this.settle(c) : c));
  }

  window(periodId: string): RegistrationWindow | undefined {
    return this.windows.find((w) => w.periodId === periodId);
  }

  settle(c: Coordination): Coordination {
    const end = (reason: CoordinationReason): Coordination => ({
      ...c,
      asks: c.asks.map((a) => (a.answer === 'waiting' ? { ...a, answer: 'closed' as const } : a)),
      status: 'ended',
      reason,
      decidedAt: isoSeconds(this.now),
    });
    // They took a place themself, or the 店長 registered them (also when that leave was cancelled again since).
    if (this.leaves.some((l) => l.staffId === c.staffId && l.date === c.date && (holds(l) || l.submittedAt > c.submittedAt))) return end('registered');
    if (this.published.has(c.periodId)) return end('published');
    if (c.date < this.deps.clock.today()) return end('past');
    if (c.status !== 'asking') return c;

    const closesAt = this.window(c.periodId)?.closesAt ?? Infinity;
    const late = this.now >= Math.min(Date.parse(c.expiresAt), closesAt);
    const asks = c.asks.map((a): CoordinationAsk => {
      if (a.answer !== 'waiting') return a;
      if (!this.leaves.some((l) => l.id === a.leaveId && holds(l))) return { ...a, answer: 'gone' };
      return late ? { ...a, answer: 'expired' } : a;
    });
    const some = (answer: CoordinationAnswer) => asks.some((a) => a.answer === answer);
    if (some('waiting')) return { ...c, asks };
    return { ...c, asks, status: 'escalated', reason: !asks.length ? 'nobody' : some('expired') ? 'expired' : some('refused') ? 'refused' : 'gone' };
  }

  taken(role: Role, date: IsoDate): number {
    return placesTaken(this.leaves, this.staff, role, date).length;
  }

  cap(c: Coordination): { role: Role; taken: number; cap: number } {
    const role = this.staff.get(c.staffId)?.role ?? 'assistant';
    return { role, taken: this.taken(role, c.date), cap: dailyCap(this.rules, role, c.date) };
  }

  /** A place came free meanwhile and can still be taken by registering. */
  isFree(c: Coordination): boolean {
    const { taken, cap } = this.cap(c);
    return isOngoing(c) && this.window(c.periodId)?.state === 'open' && taken < cap;
  }

  /** Stores `next`; a step the clock or other people caused gets its own AuditLog row. */
  save(next: Coordination[], audits: AuditEntry[] = []): void {
    const changed = next.filter((c) => JSON.stringify(c) !== JSON.stringify(this.stored.get(c.id)));
    if (changed.length) this.deps.repo.updateCoordinations(changed);
    if (audits.length) this.deps.repo.appendAudits(audits);
  }

  /** The step from `from` to escalated / ended, if there was one. */
  systemAudit(from: Coordination | undefined, c: Coordination): AuditEntry[] {
    if (from?.status === c.status || (c.status !== 'escalated' && c.status !== 'ended')) return [];
    return [this.audit(SYSTEM, c.status === 'escalated' ? '協調：轉店長／主管' : '協調：結束', c, REASON_TEXT[c.reason!])];
  }

  storedOf(c: Coordination): Coordination | undefined {
    return this.stored.get(c.id);
  }

  audit(actor: string, action: string, c: Coordination, detail: string): AuditEntry {
    return { at: isoSeconds(this.now), actor, action, target: `${c.staffId} ${c.date}`, detail: `${detail}（${c.id}）` };
  }
}

/** Reads everything again under the lock and hands over the request as it stands now. */
function change<T>(deps: Deps, id: string | undefined, work: (board: Board, c: Coordination) => T): T {
  return deps.repo.runExclusive(() => {
    const board = new Board(deps);
    const c = board.items.find((x) => x.id === id);
    if (!c) throw new AppError('NOT_FOUND', '找不到這筆協調需求');
    return work(board, c);
  });
}

function requireStaff(viewer: Viewer): string {
  if (!viewer.staffId) throw new AppError('FORBIDDEN', '只有同事可以使用協調需求');
  return viewer.staffId;
}

export interface CoordinationResult {
  status: CoordinationStatus;
  /** How many colleagues were asked (request only). */
  asked?: number;
  /** Names of the asked colleagues who got no Email (request only): the applicant should remind them. */
  unreached?: string[];
  /** The leave now registered, when there is one. */
  leaveStatus?: LeaveStatus;
}

/** A colleague asks for a full day. Nobody to ask (only 自動分配年假, or a cap of 0) = straight to the 店長 / 主管. */
export function requestCoordination(deps: Deps, viewer: Viewer, input: { date?: string; type: LeaveType; message?: string }): CoordinationResult {
  const me = requireStaff(viewer);
  const sent = deps.repo.runExclusive(() => {
    const window = currentWindow(deps);
    if (window.state !== 'open') throw new AppError('CLOSED', '現在不是登記期間');
    const { date } = input;
    if (!date || !isIsoDate(date) || date < window.startDate || date > window.endDate) throw new AppError('INVALID_DATE', `${date ?? ''} 不在這一期`);
    requireVisibleDate(deps, viewer, date, 'leave');
    if (deps.repo.listSpecialDays(date, date).some((d) => d.kind === 'overtime')) throw new AppError('INVALID_DATE', `${md(date)} 是加班日，不用請假`);
    const staff = new Map(deps.repo.listStaff().map((s) => [s.id, s]));
    const person = staff.get(me);
    if (!person) throw new AppError('NOT_FOUND', '名單上沒有這個人');
    const leaves = deps.repo.listLeaves(date, date).filter((l) => l.periodId === window.periodId && holds(l));
    if (leaves.some((l) => l.staffId === me)) throw new AppError('ALREADY', `${md(date)} 你已經登記過了`);
    const rules = loadRules(deps.repo);
    const taking = placesTaken(leaves, staff, person.role, date);
    if (!isRostered(person) || taking.length < dailyCap(rules, person.role, date)) {
      throw new AppError('INVALID_INPUT', `${md(date)} 還有名額，可以直接登記，不用協調`);
    }

    const board = new Board(deps);
    if (board.items.some((c) => c.staffId === me && c.date === date && isOngoing(c))) throw new AppError('ALREADY', `${md(date)} 你已經有一筆進行中的協調需求`);

    const now = deps.clock.now();
    const nth = board.items.filter((c) => c.staffId === me && c.date === date).length + 1;
    const sent: Coordination = {
      id: `CO-${date}-${me}-${now}-${nth}`,
      periodId: window.periodId,
      staffId: me,
      date,
      type: input.type,
      // A leading "=" would be read as a formula by the Sheet.
      message: (input.message ?? '').replace(/\s+/g, ' ').replace(/^[=\s]+/, '').trim().slice(0, MAX_MESSAGE),
      status: 'asking',
      reason: null,
      submittedAt: isoSeconds(now),
      expiresAt: isoSeconds(Math.min(now + coordinationHours(rules) * 3_600_000, window.closesAt)),
      asks: taking.filter((l) => !l.auto).map((l) => ({ staffId: l.staffId, leaveId: l.id, answer: 'waiting', at: null })),
      decidedBy: null,
      decidedAt: null,
    };
    const next: Coordination = sent.asks.length ? sent : { ...sent, status: 'escalated', reason: 'nobody' };
    deps.repo.addCoordination(next);
    deps.repo.appendAudits([
      board.audit(viewer.email, '協調：發出需求', next, `詢問 ${next.asks.map((a) => a.staffId).join('、') || '（無）'}`),
      ...board.systemAudit(sent, next),
    ]);
    return next;
  });
  // Stored by now: whatever happens to the mail, the request stands.
  mailAsked(deps, viewer, sent);
  const done: CoordinationResult = { status: sent.status, asked: sent.asks.length };
  try {
    return { ...done, unreached: unreachedNames(deps, [sent])(sent) };
  } catch (err) {
    console.error(`coordination ${sent.id}: who was mailed is unknown:`, err instanceof Error ? err.message : err);
    return done;
  }
}

/** Who got no mail, per request still asking. The tabs are read only when there is one. */
function unreachedNames(deps: Deps, items: Coordination[]): (c: Coordination) => string[] {
  if (!items.some((c) => c.status === 'asking')) return () => [];
  const keys = new Set(deps.repo.listNoticeKeys());
  const staff = new Map(deps.repo.listStaff().map((s) => [s.id, s]));
  return (c) => (c.status === 'asking' ? unreached(c, staff, keys) : []);
}

/** An asked colleague answers. Agreeing cancels their own leave and registers the applicant, in one transaction. */
export function answerCoordination(deps: Deps, viewer: Viewer, id: string | undefined, answer: string | undefined): CoordinationResult {
  const me = requireStaff(viewer);
  if (answer !== 'agree' && answer !== 'refuse') throw new AppError('INVALID_INPUT', '請選擇同意或不同意');
  return change(deps, id, (board, c) => {
    const ask = c.asks.find((a) => a.staffId === me);
    if (!ask) throw new AppError('FORBIDDEN', '這筆協調需求沒有詢問你');
    if (ask.answer === 'gone') throw new AppError('CLOSED', '你這天已經沒有休假，不用回覆了');
    if (ask.answer === 'agreed' || ask.answer === 'refused') throw new AppError('ALREADY', '你已經回覆過了');
    if (c.status !== 'asking' || ask.answer !== 'waiting') throw new AppError('CLOSED', '這筆協調需求已經結束，或已超過回覆時間');

    const at = isoSeconds(deps.clock.now());
    const answered = (rest: CoordinationAnswer): CoordinationAsk[] =>
      c.asks.map((a) =>
        a === ask ? { ...a, answer: answer === 'agree' ? 'agreed' : 'refused', at } : a.answer === 'waiting' ? { ...a, answer: rest } : a,
      );
    if (answer === 'refuse') {
      const refused = { ...c, asks: answered('waiting') };
      const next = board.settle(refused);
      board.save([next], [board.audit(viewer.email, '協調：不同意', c, me), ...board.systemAudit(refused, next)]);
      return { status: next.status };
    }

    const window = board.window(c.periodId);
    if (!window) throw new AppError('CLOSED', '現在不是登記期間');
    const tx = new LeaveTx(deps, viewer, window);
    const leave = tx.exchange(ask.leaveId, c.staffId, c.type);
    tx.commit();
    board.save(
      [{ ...c, asks: answered('closed'), status: 'agreed', decidedBy: viewer.email, decidedAt: at }],
      [board.audit(viewer.email, '協調：同意', c, me)],
    );
    return { status: 'agreed', leaveStatus: leave.status };
  });
}

export function withdrawCoordination(deps: Deps, viewer: Viewer, id: string | undefined): CoordinationResult {
  const me = requireStaff(viewer);
  return change(deps, id, (board, c) => {
    if (c.staffId !== me) throw new AppError('FORBIDDEN', '只有申請人可以撤回');
    if (!isOngoing(c)) throw new AppError('CLOSED', '這筆協調需求已經結束了');
    const asks = c.asks.map((a) => (a.answer === 'waiting' ? { ...a, answer: 'closed' as const } : a));
    board.save(
      [{ ...c, asks, status: 'withdrawn', decidedBy: viewer.email, decidedAt: isoSeconds(deps.clock.now()) }],
      [...board.systemAudit(board.storedOf(c), c), board.audit(viewer.email, '協調：撤回', c, me)],
    );
    return { status: 'withdrawn' };
  });
}

/** The 店長 or the 主管 decides what the colleagues could not settle; approving = 店長代登記, past the cap. */
export function decideCoordination(deps: Deps, viewer: Viewer, id: string | undefined, decision: string | undefined): CoordinationResult {
  if (decision !== 'approve' && decision !== 'decline') throw new AppError('INVALID_INPUT', '請選擇同意或不同意');
  return change(deps, id, (board, c) => {
    if (c.staffId === viewer.staffId) throw new AppError('FORBIDDEN', '自己的協調需求要由主管決定');
    if (c.status === 'asking') throw new AppError('INVALID_INPUT', '還在詢問同事，還不用處理');
    if (c.status !== 'escalated') throw new AppError('CLOSED', '這筆協調需求已經結束了');
    let leaveStatus: LeaveStatus | undefined;
    if (decision === 'approve') {
      const window = board.window(c.periodId);
      if (!window) throw new AppError('CLOSED', '這一期已經不能登記了');
      const tx = new LeaveTx(deps, viewer, window);
      leaveStatus = tx.register(c.staffId, c.date, c.type, true).status;
      tx.commit({ tell: false });
    }
    const status = decision === 'approve' ? 'approved' : 'declined';
    board.save(
      [{ ...c, status, decidedBy: viewer.email, decidedAt: isoSeconds(deps.clock.now()) }],
      [
        ...board.systemAudit(board.storedOf(c), c),
        board.audit(viewer.email, decision === 'approve' ? '協調：店長／主管同意' : '協調：店長／主管不同意', c, REASON_TEXT[c.reason ?? 'refused']),
      ],
    );
    return { status, ...(leaveStatus ? { leaveStatus } : {}) };
  });
}

/** Time-driven: stores (and audits) the steps the clock caused. Takes the lock only when there is one. */
export function settleCoordinations(deps: Deps): number {
  const moved = (b: Board) => b.items.filter((c) => b.storedOf(c)?.status !== c.status);
  if (!moved(new Board(deps)).length) return 0;
  return deps.repo.runExclusive(() => {
    const board = new Board(deps);
    const items = moved(board);
    board.save(items, items.flatMap((c) => board.systemAudit(board.storedOf(c), c)));
    return items.length;
  });
}

// ---- what each person sees ----

/** The applicant's own request. Numbers only: who refused is not told. */
export interface MyCoordination {
  id: string;
  date: IsoDate;
  type: LeaveType;
  status: CoordinationStatus;
  reason: CoordinationReason | null;
  expiresAt: string;
  asked: number;
  refused: number;
  waiting: number;
  /** Names of those who got no Email about it, while they are being asked. */
  unreached: string[];
  /** A place is free now: they can simply register. */
  free: boolean;
}

/** A request the viewer is asked about: who, which day, the kind of leave, their words. */
export interface AskedCoordination {
  id: string;
  date: IsoDate;
  name: string;
  /** The rule of rosters (shownLeave.ts): null = a kind colleagues may not read. Missing = an older server. */
  type?: LeaveType | null;
  message: string;
  expiresAt: string;
  /** A place is free now: nobody has to give up their day. */
  free: boolean;
}

export interface CoordinationView {
  /** Hours a colleague has to answer. */
  hours: number;
  mine: MyCoordination[];
  asked: AskedCoordination[];
}

const byDate = <T extends { date: IsoDate }>(items: T[]): T[] => items.sort((a, b) => a.date.localeCompare(b.date));

function mineOf(deps: Deps, board: Board, staffId: string): Coordination[] {
  const since = isoSeconds(deps.clock.now() - RESULT_MS);
  return board.items.filter(
    (c) =>
      c.staffId === staffId &&
      (isOngoing(c) ||
        (c.status !== 'withdrawn' && !(c.status === 'ended' && c.reason !== 'published') && (c.decidedAt ?? '') >= since && c.date >= deps.clock.today())),
  );
}

const askedOf = (board: Board, staffId: string): Coordination[] =>
  board.items.filter((c) => c.status === 'asking' && c.asks.some((a) => a.staffId === staffId && a.answer === 'waiting'));

/** The 店長本人's own request is the 主管's to decide. */
const escalatedFor = (board: Board, viewer: Viewer): Coordination[] =>
  viewer.isAdmin ? board.items.filter((c) => c.status === 'escalated' && c.staffId !== viewer.staffId) : [];

export function getCoordinations(deps: Deps, viewer: Viewer): CoordinationView {
  const board = new Board(deps);
  const me = viewer.staffId;
  const mine = me ? mineOf(deps, board, me) : [];
  const noMail = unreachedNames(deps, mine);
  const count = (c: Coordination, answer: CoordinationAnswer) => c.asks.filter((a) => a.answer === answer).length;
  return {
    hours: coordinationHours(board.rules),
    mine: byDate(
      mine.map((c) => ({
        id: c.id, date: c.date, type: c.type, status: c.status, reason: c.reason, expiresAt: c.expiresAt,
        asked: c.asks.length, refused: count(c, 'refused'), waiting: count(c, 'waiting'), unreached: noMail(c), free: board.isFree(c),
      })),
    ),
    asked: me
      ? byDate(
          askedOf(board, me).map((c) => ({
            id: c.id, date: c.date, name: board.staff.get(c.staffId)?.name ?? c.staffId, type: shownKind(c.type, false),
            message: c.message, expiresAt: c.expiresAt, free: board.isFree(c),
          })),
        )
      : [],
  };
}

/** What the 店長 / 主管 see of a request nobody agreed to. */
export interface EscalatedCoordination {
  id: string;
  date: IsoDate;
  staffId: string;
  name: string;
  role: Role;
  type: LeaveType;
  message: string;
  reason: string;
  answers: { name: string; answer: CoordinationAnswer }[];
  taken: number;
  cap: number;
  submittedAt: string;
  /** The draft roster has the applicant working that day: approving needs a roster change too. */
  onRoster: boolean;
}

export function getEscalated(deps: Deps, viewer: Viewer): EscalatedCoordination[] {
  const board = new Board(deps);
  const name = (id: string) => board.staff.get(id)?.name ?? id;
  return byDate(
    escalatedFor(board, viewer).map((c) => ({
      id: c.id,
      date: c.date,
      staffId: c.staffId,
      name: name(c.staffId),
      type: c.type,
      message: c.message,
      reason: REASON_TEXT[c.reason ?? 'refused'],
      answers: c.asks.map((a) => ({ name: name(a.staffId), answer: a.answer })),
      submittedAt: c.submittedAt,
      onRoster: deps.repo.listRoster(c.date, c.date).some((e) => e.staffId === c.staffId),
      ...board.cap(c),
    })),
  );
}

/** The reminders of the home page. */
export function coordinationNotices(deps: Deps, viewer: Viewer): { toAnswer: number; toDecide: number; results: string[] } {
  const board = new Board(deps);
  const me = viewer.staffId;
  const text = (c: Coordination): string | null => {
    if (board.isFree(c)) return `${md(c.date)} 休假協調：現在有空名額，可以直接登記`;
    switch (c.status) {
      case 'agreed': {
        const waits = deps.repo.listLeaves(c.date, c.date).some((l) => l.staffId === c.staffId && l.status === 'pending');
        return `${md(c.date)} 休假協調：有同事同意，已幫你登記${waits ? '，還要店長核准' : ''}`;
      }
      case 'approved':
        return `${md(c.date)} 休假協調：店長／主管同意，已幫你登記`;
      case 'declined':
        return `${md(c.date)} 休假協調：店長／主管不同意，沒有登記`;
      case 'escalated':
        return `${md(c.date)} 休假協調：${REASON_TEXT[c.reason ?? 'refused']}，已轉給店長／主管處理`;
      case 'ended':
        return `${md(c.date)} 休假協調：班表已公佈，需求已結束，沒有登記`;
      default:
        return null;
    }
  };
  return {
    toAnswer: me ? askedOf(board, me).length : 0,
    toDecide: escalatedFor(board, viewer).length,
    results: me ? byDate(mineOf(deps, board, me)).flatMap((c) => text(c) ?? []) : [],
  };
}
