// What people see instead of the titles 店長 / 主管: the persons' names.
// The code, the Sheet columns and stored values keep the titles; only text
// shown to people (pages, printed forms, emails) is personalized. The names
// live in the private Sheet, never in this public repo.
import type { Mailer, Repository } from './ports';
import { loadRules } from './rules';
import { managerStaffId } from './forms';

export interface TitleNames {
  /** Shown for 店長: Rules 店長姓名, else the Staff name of Rules 店長本人 ('' = keep the title). */
  manager: string;
  /** Shown for 主管: Rules 主管姓名 ('' = keep the title). */
  owner: string;
}

export const NO_NAMES: TitleNames = { manager: '', owner: '' };

export function titleNames(repo: Repository): TitleNames {
  const rules = loadRules(repo);
  const id = managerStaffId(rules);
  const manager = rules.text('店長姓名').trim() || (id ? (repo.listStaff().find((s) => s.id === id)?.name ?? '') : '');
  return { manager: manager.trim(), owner: rules.text('主管姓名').trim() };
}

/**
 * Replaces the titles 店長 / 主管 in text shown to people with the names (when
 * set). A name already in the text is kept as it is, even one that contains a
 * title (e.g. 示範主管), so personalizing twice changes nothing.
 */
export function personalize(text: string, names: TitleNames): string {
  const swaps: [string, string][] = [];
  if (names.manager) swaps.push(['店長', names.manager]);
  if (names.owner) swaps.push(['主管', names.owner]);
  if (!swaps.length) return text;
  const keep = swaps.map(([, name]) => name).sort((a, b) => b.length - a.length);
  const pattern = new RegExp(`(${keep.map(escapeRegExp).join('|')})`);
  return text
    .split(pattern)
    .map((part, i) => (i % 2 ? part : swaps.reduce((t, [title, name]) => t.split(title).join(name), part)))
    .join('');
}

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A Mailer whose subjects and bodies say the names instead of the titles. */
export function namedMailer(mailer: Mailer, names: () => TitleNames): Mailer {
  return {
    send: (mail) => {
      const n = names();
      mailer.send({ ...mail, subject: personalize(mail.subject, n), body: personalize(mail.body, n) });
    },
    remainingQuota: () => mailer.remainingQuota(),
  };
}
