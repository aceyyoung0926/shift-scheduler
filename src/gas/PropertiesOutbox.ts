import type { MailOutbox, QueuedMail } from '../app/ports';

const PREFIX = 'outbox:';

/**
 * Form notices waiting to be sent, one Script Property per mail (`outbox:<id>`),
 * so concurrent requests never overwrite each other's and no lock is needed
 * to queue. A property holds at most 9 KB, far more than one notice.
 */
export class PropertiesOutbox implements MailOutbox {
  private readonly props = PropertiesService.getScriptProperties();

  push(items: QueuedMail[]): void {
    if (!items.length) return;
    const stamp = Date.now().toString(36);
    const values: Record<string, string> = {};
    items.forEach((item, i) => {
      values[`${PREFIX}${stamp}-${Utilities.getUuid().slice(0, 8)}-${i}`] = JSON.stringify(item);
    });
    this.props.setProperties(values);
  }

  list(): { id: string; item: QueuedMail }[] {
    return Object.entries(this.props.getProperties())
      .filter(([key]) => key.startsWith(PREFIX))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .flatMap(([id, raw]) => {
        try {
          return [{ id, item: JSON.parse(raw) as QueuedMail }];
        } catch {
          return [];
        }
      });
  }

  remove(ids: string[]): void {
    for (const id of ids) this.props.deleteProperty(id);
  }
}
