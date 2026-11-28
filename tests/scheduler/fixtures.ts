import { addDays } from '../../src/domain/dates';
import type { LeaveRequest, Role, ShiftCode, Staff } from '../../src/domain/types';
import type { Requirements, SchedulerInput } from '../../src/scheduler/types';

/** Headcounts from the plan (§3.3). */
export const PLAN_REQUIREMENTS: Requirements = {
  weekday: {
    early: { pharmacist: { min: 1, ideal: 1 }, assistant: { min: 3, ideal: 4 } },
    late: { pharmacist: { min: 1, ideal: 1 }, assistant: { min: 2, ideal: 3 } },
  },
  saturday: {
    early: { pharmacist: { min: 1, ideal: 1 }, assistant: { min: 2, ideal: 3 } },
    late: { pharmacist: { min: 1, ideal: 1 }, assistant: { min: 2, ideal: 2 } },
  },
  sunday: {
    early: { pharmacist: { min: 1, ideal: 1 }, assistant: { min: 2, ideal: 2 } },
    late: { pharmacist: { min: 1, ideal: 1 }, assistant: { min: 2, ideal: 2 } },
  },
};

export function requirementsOf(early: [number, number], late: [number, number]): Requirements {
  const day = {
    early: { pharmacist: { min: early[0], ideal: early[0] }, assistant: { min: early[1], ideal: early[1] } },
    late: { pharmacist: { min: late[0], ideal: late[0] }, assistant: { min: late[1], ideal: late[1] } },
  };
  return { weekday: day, saturday: day, sunday: day };
}

export function person(id: string, role: Role, allowed: ShiftCode[] = ['early', 'late'], extra: Partial<Staff> = {}): Staff {
  return {
    id,
    name: id.toUpperCase(),
    shortName: id[0],
    role,
    allowedShifts: allowed,
    email: '',
    startDate: null,
    endDate: null,
    ...extra,
  };
}

/** A team shaped like the real one: 3 pharmacists, 9 assistants (4 early-only, 2 late-only). */
export const TEAM: Staff[] = [
  person('p1', 'pharmacist'),
  person('p2', 'pharmacist'),
  person('p3', 'pharmacist'),
  person('a1', 'assistant', ['early']),
  person('a2', 'assistant', ['early']),
  person('a3', 'assistant', ['early']),
  person('a4', 'assistant', ['early']),
  person('a5', 'assistant', ['late']),
  person('a6', 'assistant', ['late']),
  person('a7', 'assistant'),
  person('a8', 'assistant'),
  person('a9', 'assistant'),
];

export const MONDAY = '2027-03-01';

export function input(over: Partial<SchedulerInput> = {}): SchedulerInput {
  return {
    startDate: MONDAY,
    days: 42,
    staff: TEAM,
    requirements: PLAN_REQUIREMENTS,
    leaves: [],
    unavailability: [],
    rules: { maxDaysPerWeek: 6, maxConsecutiveDays: 6, targetDaysPerWeek: 5 },
    history: [],
    seed: 1,
    ...over,
  };
}

export function leave(staffId: string, date: string, status: LeaveRequest['status'] = 'approved'): LeaveRequest {
  return { id: `${staffId}-${date}`, periodId: 'P', staffId, date, type: 'designated', status, submittedAt: '', cancelledAt: null };
}

/** `staffId` worked `shift` on each of the `n` days right before `MONDAY`. */
export function workedBefore(staffId: string, n: number, shift: ShiftCode = 'early') {
  return Array.from({ length: n }, (_, i) => ({ date: addDays(MONDAY, -n + i), shift, staffId }));
}
