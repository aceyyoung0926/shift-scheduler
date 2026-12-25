import { describe, expect, it, vi } from 'vitest';
import type { NavViewer } from '../web/src/navMenu';
import { canOpen, firstLoad, isComingBack, monthOf, ownerKey, parseRoute, routeToRestore, type PageKey } from '../web/src/routeMemory';

const staff: NavViewer = { staffId: 's1', isAdmin: false, isOwner: false };
const owner: NavViewer = { staffId: null, isAdmin: true, isOwner: true, approverId: 'a1' };
const me = ownerKey('a@example.com', null);
const saved = (page: PageKey, who = me) => parseRoute(JSON.stringify({ owner: who, page, view: { period: '2027-01-18' } }));
const now = { owner: me, comingBack: true, viewer: owner, wide: true };

describe('where a browser reload comes back to', () => {
  it('the same page with its period / tab', () => {
    expect(routeToRestore(saved('admin-roster'), now)).toEqual({ owner: me, page: 'admin-roster', view: { period: '2027-01-18' } });
  });

  it('home when the page is not in this person\'s menu (any more)', () => {
    expect(routeToRestore(saved('admin-roster'), { ...now, viewer: staff })).toBeNull();
    expect(routeToRestore(saved('appearance'), { ...now, viewer: { ...owner, isOwner: false } })).toBeNull();
    expect(routeToRestore(saved('leave'), { ...now, viewer: staff })).not.toBeNull();
    // 匯入班表 is the 主管's only (2026-12-25).
    expect(routeToRestore(saved('import'), { ...now, viewer: { ...owner, isOwner: false } })).toBeNull();
    expect(routeToRestore(saved('import'), now)).not.toBeNull();
  });

  it('home for another person, and when acting starts or ends', () => {
    expect(routeToRestore(saved('leave', ownerKey('b@example.com', null)), { ...now, viewer: staff })).toBeNull();
    expect(routeToRestore(saved('leave', ownerKey('a@example.com', 'a1')), { ...now, viewer: staff })).toBeNull();
  });

  it('home when a link was opened or Google sent the person back; only reloads restore', () => {
    expect(routeToRestore(saved('stats'), { ...now, comingBack: false })).toBeNull();
    expect(isComingBack('navigate')).toBe(false);
    expect(isComingBack(undefined)).toBe(false);
    expect(isComingBack('reload')).toBe(true);
    expect(isComingBack('back_forward')).toBe(true);
    expect(isComingBack('navigate', true)).toBe(true); // the browser had put the tab to sleep
  });

  it('the 模擬使用者 picker only for the real 主管', () => {
    expect(canOpen('act-as', owner, true)).toBe(false);
    expect(canOpen('act-as', owner, true, true)).toBe(true);
  });

  it('ignores anything unreadable', () => {
    for (const raw of [null, '', '{', '[]', '{"owner":1,"page":"leave"}', '{"owner":"x","page":"logout"}']) expect(parseRoute(raw)).toBeNull();
    expect(parseRoute('{"owner":"x","page":"leave","view":{"a":1,"b":"2"}}')?.view).toEqual({ b: '2' });
    expect(monthOf('2027-01')).toBe('2027-01');
    for (const m of [undefined, '2027-13', '2027-1', 'x']) expect(monthOf(m)).toBeUndefined();
  });

  it('a remembered period that is gone gives way to the default one; a plain failure is still an error', async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error('gone')).mockResolvedValueOnce(undefined);
    const forget = vi.fn();
    await firstLoad(load, true, forget);
    expect(forget).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledTimes(2);
    await expect(firstLoad(() => Promise.reject(new Error('down')), false, forget)).rejects.toThrow('down');
    expect(forget).toHaveBeenCalledOnce();
  });
});
