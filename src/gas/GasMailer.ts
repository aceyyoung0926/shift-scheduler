import type { Mail, Mailer } from '../app/ports';

/** Mailer over Apps Script MailApp (sent from the deploying account). */
export class GasMailer implements Mailer {
  send(mail: Mail): void {
    MailApp.sendEmail({ to: mail.to, subject: mail.subject, body: mail.body, name: '藥局排班' });
  }

  remainingQuota(): number {
    return MailApp.getRemainingDailyQuota();
  }
}
