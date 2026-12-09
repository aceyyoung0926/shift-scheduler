import type { ShiftCode } from '../../src/domain/types';

const NAME: Record<ShiftCode, string> = { early: '早班', late: '晚班' };
/** Built-in default group, for grids cached before the server sent `times`. */
const DEFAULT_TIMES: Record<ShiftCode, string> = { early: '07:30–16:00', late: '15:00–23:00' };

/** "早班 07:30–16:00／08:00–16:30": every time group on the table. */
export function shiftTitle(shift: ShiftCode, times: string[] | undefined): string {
  return `${NAME[shift]} ${times?.length ? times.join('／') : DEFAULT_TIMES[shift]}`;
}
