import { describe, expect, it } from 'vitest';
import type { Banner } from '../src/app/banners';
import { Announcements, announcementButtonHtml, announcementOf, needsAction, pageNoteHtml, type PageNote } from '../web/src/announcements';

const reg = (left: string): Banner => ({ kind: 'registering', text: `下期（1/11 起）休假登記開放中，${left}（12/28（一）13:00）`, opens: 'leave' });
const phones = (n: number): Banner => ({ kind: 'approval', text: `有 ${n} 筆打卡手機待核准`, opens: 'bindingApproval' });
const due: Banner = { kind: 'confirming', text: '下期（1/11 起）班表尚未發佈，12/29（二）13:00 自動公佈', opens: 'adminRoster' };
const blocked: Banner = { ...due, text: '下期（1/11 起）班表尚未發佈，沒有自動公佈：示範甲 1/16（六）早班：這天已登記指定休假' };
const low = (min: number): Banner => ({ kind: 'timeBank', text: `預存時數剩 ${min} 分鐘，請和店長安排補班`, opens: 'timeBank' });

function memory() {
  const data = new Map<string, string>();
  return { data, getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v) };
}
const idOf = (b: Banner) => announcementOf(b).id;
function open(store: ReturnType<typeof memory> | null, owner = 'a@example.com|', list: Banner[] = []) {
  const a = new Announcements(() => store);
  a.setOwner(owner);
  a.setList(list);
  return a;
}

describe('which announcement is which', () => {
  it('the countdown and the minutes of 預存時數 are not news', () => {
    expect(idOf(reg('剩 4 天截止'))).toBe(idOf(reg('今天截止')));
    expect(idOf(low(50))).toBe(idOf(low(20)));
    expect(idOf({ ...low(5), text: '預存時數欠 5 分鐘，請和店長安排補班' })).not.toBe(idOf(low(5)));
  });
  it('another deadline, period or state is', () => {
    expect(idOf({ ...reg('剩 4 天截止'), text: '下期（1/11 起）休假登記開放中，剩 4 天截止（12/30（三）13:00）' })).not.toBe(idOf(reg('剩 4 天截止')));
    expect(idOf(due)).not.toBe(idOf(blocked));
  });
});

describe('Announcements', () => {
  it('in full until seen, stays during that visit, folded after the next page change', () => {
    const a = open(memory(), 'x|', [due, phones(1)]);
    expect(a.inFull()).toEqual([due, phones(1)]);
    a.markSeen(idOf(due));
    expect(a.inFull()).toEqual([due, phones(1)]);
    a.settle();
    expect(a.inFull()).toEqual([phones(1)]); // never on screen yet
    expect(a.list).toHaveLength(2);
    expect(a.hasNews()).toBe(true);
    a.markSeen(idOf(phones(1)));
    expect(a.hasNews()).toBe(false);
  });

  it('stays folded on the next opening of the app, also the day after', () => {
    const store = memory();
    open(store, 'x|', [reg('剩 4 天截止')]).markSeen(idOf(reg('')));
    const seenOne = open(store, 'x|', [reg('剩 4 天截止')]);
    seenOne.markSeen(idOf(reg('剩 4 天截止')));
    expect(open(store, 'x|', [reg('剩 3 天截止')]).inFull()).toEqual([]);
  });

  it('a changed one and a higher count come back once, a lower count does not', () => {
    const store = memory();
    const a = open(store, 'x|', [due, phones(2)]);
    a.markSeen(idOf(due));
    a.markSeen(idOf(phones(2)));
    a.settle();
    a.setList([blocked, phones(1)]);
    expect(a.inFull()).toEqual([blocked]);
    a.setList([blocked, phones(2)]); // one done, another came in
    expect(a.inFull()).toEqual([blocked, phones(2)]);
  });

  it('one that was over and comes back is news', () => {
    const a = open(memory(), 'x|', [phones(1)]);
    a.markSeen(idOf(phones(1)));
    a.settle();
    a.setList([]);
    a.setList([phones(1)]);
    expect(a.inFull()).toEqual([phones(1)]);
  });

  it('is kept per person: 變身 and another account do not share it, and nothing of the one before is shown', () => {
    const store = memory();
    const a = open(store, 'owner@example.com|', [due]);
    a.markSeen(idOf(due));
    a.setOwner('owner@example.com|a1');
    expect(a.list).toEqual([]);
    a.setList([due]);
    expect(a.inFull()).toEqual([due]);
    a.setOwner('owner@example.com|');
    a.setList([due]);
    expect(a.inFull()).toEqual([]);
  });

  it('works for this visit when storage throws, is missing or holds rubbish', () => {
    const broken = () => { throw new Error('blocked'); };
    for (const store of [broken, () => null, () => ({ getItem: () => '{oops', setItem: broken }), () => ({ getItem: () => '[1,null]', setItem: broken })]) {
      const a = new Announcements(store as () => null);
      a.setOwner('x|');
      a.setList([due]);
      expect(a.inFull()).toEqual([due]);
      a.markSeen(idOf(due));
      a.settle();
      expect(a.inFull()).toEqual([]);
    }
  });
});

const missing = (...days: string[]): PageNote => ({ kind: 'reminder', parts: days.map((id) => ({ id })), html: `<p>${days.join('、')}</p>`, tone: 'warn' });
const waiting = (n: number): PageNote => ({ kind: 'pendingLeaves', parts: [{ id: '', n }], html: `<p>${n}</p>`, todo: true });
const shown = (a: Announcements) => a.notesInFull().map((n) => n.kind);

describe('notes of the open page', () => {
  it('fold like the others, per period, and stay folded on the next opening', () => {
    const store = memory();
    const a = open(store, 'x|', [due]);
    a.setNotes('r|1', [missing('2/6'), waiting(1)]);
    expect(shown(a)).toEqual(['reminder', 'pendingLeaves']);
    a.markSeen(a.notes[0].id);
    expect(shown(a)).toEqual(['reminder', 'pendingLeaves']); // stays during this visit
    a.settle();
    expect(shown(a)).toEqual(['pendingLeaves']);
    a.setNotes('r|2', [missing('2/6')]);
    expect(shown(a)).toEqual(['reminder']); // another period
    const later = open(store, 'x|', [due]);
    later.setNotes('r|1', [missing('2/6')]);
    expect(shown(later)).toEqual([]);
  });

  it('✕ folds at once, and only that one', () => {
    const a = open(memory(), 'x|');
    a.setNotes('r|1', [missing('2/6'), waiting(1)]);
    a.markAllSeen();
    a.dismiss(a.notes[0].id);
    expect(shown(a)).toEqual(['pendingLeaves']);
    expect(a.notes).toHaveLength(2); // still in the list
  });

  it('something more is news, something less is not, something that came back is', () => {
    const a = open(memory(), 'x|');
    const see = (...notes: PageNote[]) => (a.setNotes('r|1', notes), shown(a));
    see(missing('2/6'), waiting(2));
    a.markAllSeen();
    a.settle();
    expect(see(missing('2/6', '2/7'), waiting(2))).toEqual(['reminder']);
    a.markAllSeen();
    a.settle();
    expect(see(missing('2/7'), waiting(1))).toEqual([]);
    expect(see(missing('2/6', '2/7'), waiting(1))).toEqual(['reminder']);
    expect(see(missing('2/7'), waiting(2))).toEqual(['pendingLeaves']);
  });

  it('do not disturb what is known of the banners, and the other way round', () => {
    const a = open(memory(), 'x|', [due]);
    a.setNotes('r|1', [missing('2/6')]);
    a.markAllSeen();
    a.settle();
    a.setList([due]);
    a.setNotes('r|1', [missing('2/6')]);
    expect([a.inFull(), shown(a)]).toEqual([[], []]);
  });

  it('are gone with the page and with the person; one that is the same everywhere is seen once', () => {
    const a = open(memory(), 'x|');
    const role: PageNote = { kind: 'role', parts: [{ id: '' }], html: '<p>r</p>', everywhere: true };
    a.setNotes('r|1', [role]);
    a.markAllSeen();
    a.settle();
    a.setNotes('r|2', []);
    a.setNotes('r|3', [role]);
    expect(shown(a)).toEqual([]);
    a.clearNotes();
    expect(a.notes).toEqual([]);
    a.setNotes('r|1', [waiting(1)]);
    a.setOwner('y|');
    expect([a.notes, a.hasNews()]).toEqual([[], false]);
  });

  it('mark the button while folded, listed with the to-do ones first', () => {
    const html = announcementButtonHtml([due], false, false, 'admin-roster', [missing('2/6'), waiting(1)]);
    expect(html).toContain('class="ann urgent"');
    expect(html).toContain('<span class="ann-count">3!</span>');
    expect(html.indexOf('<p>1</p>')).toBeLessThan(html.indexOf('<p>2/6</p>'));
    expect(announcementButtonHtml([], false, false, '', [missing('2/6')])).toContain('class="ann"');
  });

  it('in full: a real close button, the id escaped', () => {
    const html = pageNoteHtml({ ...missing('2/6'), id: 'a"b' });
    expect(html).toContain('data-ann="a&quot;b"');
    expect(html).toMatch(/<button type="button" class="ann-close" data-ann-close aria-label="[^"]+"/);
    expect(pageNoteHtml({ ...missing('2/6'), id: 'x', tone: 'result' })).toMatch(/^<section class="panel result closable"/);
  });
});

describe('the 公告 button', () => {
  it('is absent without announcements, else shows how many and lists all, links kept', () => {
    expect(announcementButtonHtml([], false, false)).toBe('');
    const html = announcementButtonHtml([due, reg('今天截止')], false, false);
    expect(html).toContain('<span class="ann-count">2</span>');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/class="ann-panel"[^>]* hidden>/);
    expect(html).toContain('data-nav="admin-roster"');
    expect(html).toContain('data-nav="leave"');
    expect(announcementButtonHtml([due], false, true)).not.toContain(' hidden');
  });

  it('is marked while something waits for the person', () => {
    expect([phones(1), blocked].every(needsAction)).toBe(true);
    expect([due, reg('今天截止'), low(5)].some(needsAction)).toBe(false);
    expect(announcementButtonHtml([due, phones(1)], false, false)).toContain('class="ann urgent"');
    expect(announcementButtonHtml([due], false, false)).toContain('class="ann"');
  });

  it('the entry of the page on screen leads nowhere, and text is escaped', () => {
    expect(announcementButtonHtml([due], false, true, 'admin-roster')).toContain('data-nav="admin-roster" aria-current="page"');
    expect(announcementButtonHtml([{ ...due, text: '<b>' }], false, true)).toContain('&lt;b&gt;');
  });
});
