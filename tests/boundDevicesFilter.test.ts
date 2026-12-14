import { describe, expect, it } from 'vitest';
import type { BoundDeviceRow } from '../src/app/bindingApproval';
import { filterDevices } from '../web/src/bindingApprovalPage';

const row = (name: string): BoundDeviceRow => ({ deviceId: name, staffId: name, name, deviceSummary: 'x', boundAt: '', approvedBy: '', unlimited: false, removing: false, canRemove: true });

describe('filterDevices', () => {
  it('matches part of the name, case-insensitively; blank shows all', () => {
    const all = [row('Alice'), row('Bob'), row('小明')];
    expect(filterDevices(all, '').length).toBe(3);
    expect(filterDevices(all, ' ali ').map((d) => d.name)).toEqual(['Alice']);
    expect(filterDevices(all, '明').map((d) => d.name)).toEqual(['小明']);
    expect(filterDevices(all, 'zzz')).toEqual([]);
  });
});
