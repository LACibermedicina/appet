// E-mail transacional (Hostinger/SMTP). Sem SMTP configurado, as funções apenas não enviam.
import nodemailer from 'nodemailer';
const env = process.env;
export const mailer = env.SMTP_HOST && env.SMTP_USER ? nodemailer.createTransport({
  host: env.SMTP_HOST, port: Number(env.SMTP_PORT || 465), secure: env.SMTP_SECURE !== 'false',
  auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
}) : null;
export const mailReady = () => !!mailer;
export async function sendMail(to, subject, text) {
  if (!mailer || !to) return false;
  await mailer.sendMail({ from: env.MAIL_FROM || `APPET <${env.SMTP_USER}>`, to, subject, text: text + '\n\n— APPET · appet.m3d.pro\nVocê recebeu esta mensagem porque tem uma conta no APPET.' });
  return true;
}
