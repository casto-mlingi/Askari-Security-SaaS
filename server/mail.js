import nodemailer from 'nodemailer';

const transport = process.env.EMAIL_HOST ? nodemailer.createTransport({
  host: process.env.EMAIL_HOST, port: Number(process.env.EMAIL_PORT) || 587, secure: String(process.env.EMAIL_SECURE || '').toLowerCase() === 'true',
  auth: process.env.EMAIL_USER ? { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS } : undefined,
}) : null;
export const mailReady = !!transport;
/** To one person, such as a password code. */
export const mailTo = (address, subject, body) => { if (transport && address) transport.sendMail({ to: address, from, subject, text: body }).catch(e => console.warn('[mail]', e.message)); };
const to = process.env.ALERT_EMAIL;
const from = process.env.EMAIL_FROM || process.env.EMAIL_USER || 'no-reply@amini.co.tz';
const last = new Map();

/** Sends in the background. The same subject goes out at most once every ten minutes. */
export function sendMail(subject, body) {
  if (!transport || !to || Date.now() - (last.get(subject) || 0) < 600000) return;
  last.set(subject, Date.now());
  if (last.size > 500) last.clear();
  transport.sendMail({ to, from, subject, text: body }).catch(e => console.warn('[mail]', e.message));
}
export const sendAlertEmail = (who, report, score) => sendMail(`Incident recorded: ${who}`, `${who}\n\n${report}${score == null ? '' : `\n\nScore now: ${score}%`}`);
