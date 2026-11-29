import type { Role, ShiftCode } from '../domain/types';
import type { DayType, Requirements } from '../scheduler/types';
import type { Repository, RequirementRow } from './ports';

// Headcounts per day type × shift × role live in the Requirements tab
// (日別 / 班別 / 職務 / 最少 / 理想). These are the plan's numbers (§3.3), used
// for any row the tab does not have; setupSheets writes them into the tab.

const DAY = (early: [number, number, number, number], late: [number, number, number, number]) => ({
  early: { pharmacist: { min: early[0], ideal: early[1] }, assistant: { min: early[2], ideal: early[3] } },
  late: { pharmacist: { min: late[0], ideal: late[1] }, assistant: { min: late[2], ideal: late[3] } },
});

export const DEFAULT_REQUIREMENTS: Requirements = {
  weekday: DAY([1, 1, 3, 4], [1, 1, 2, 3]),
  saturday: DAY([1, 1, 2, 3], [1, 1, 2, 2]),
  sunday: DAY([1, 1, 2, 2], [1, 1, 2, 2]),
};

const DAY_TYPES: readonly DayType[] = ['weekday', 'saturday', 'sunday'];
const SHIFTS: readonly ShiftCode[] = ['early', 'late'];
const ROLES: readonly Role[] = ['pharmacist', 'assistant'];

/** Every row of the defaults, in the order setupSheets writes them. */
export function defaultRequirementRows(): RequirementRow[] {
  return DAY_TYPES.flatMap((dayType) =>
    SHIFTS.flatMap((shift) => ROLES.map((role) => ({ dayType, shift, role, ...DEFAULT_REQUIREMENTS[dayType][shift][role] }))),
  );
}

/** Requirements tab merged over the defaults; a bad row (ideal below min) keeps min as ideal. */
export function loadRequirements(repo: Repository): Requirements {
  const out = JSON.parse(JSON.stringify(DEFAULT_REQUIREMENTS)) as Requirements;
  for (const r of repo.listRequirements()) {
    const min = Math.max(0, Math.round(r.min));
    out[r.dayType][r.shift][r.role] = { min, ideal: Math.max(min, Math.round(r.ideal)) };
  }
  return out;
}
