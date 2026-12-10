import { describe, expect, it } from 'vitest';
import type { Mail, Mailer } from '../src/app/ports';
import { namedMailer, personalize } from '../src/app/titleNames';

const names = { manager: '小美', owner: '大華' };

describe('personalize', () => {
  it('shows the names instead of the titles', () => {
    expect(personalize('待店長核准・主管已核准；店長本人的單送主管', names)).toBe('待小美核准・大華已核准；小美本人的單送大華');
  });

  it('keeps a title whose name is not set', () => {
    expect(personalize('店長・主管', { manager: '', owner: '大華' })).toBe('店長・大華');
    expect(personalize('店長・主管', { manager: '小美', owner: '' })).toBe('小美・主管');
  });
});

describe('namedMailer', () => {
  it('personalizes subject and body, reading the names when sending', () => {
    const sent: Mail[] = [];
    const inner: Mailer = { send: (m) => sent.push(m), remainingQuota: () => 7 };
    let current = { manager: '', owner: '' };
    const mailer = namedMailer(inner, () => current);
    current = names;
    mailer.send({ to: 'x@example.com', subject: '主管每日摘要', body: '主管你好：\n昨天店長核准的出勤異常' });
    expect(sent).toEqual([{ to: 'x@example.com', subject: '大華每日摘要', body: '大華你好：\n昨天小美核准的出勤異常' }]);
    expect(mailer.remainingQuota()).toBe(7);
  });
});

describe('personalize with a name that contains a title', () => {
  it('keeps the name as it is, so a second pass changes nothing', () => {
    const demo = { manager: '白熊', owner: '示範主管' };
    const once = personalize('主管：示範主管核准；店長', demo);
    expect(once).toBe('示範主管：示範主管核准；白熊');
    expect(personalize(once, demo)).toBe(once);
  });
});
