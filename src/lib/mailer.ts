import nodemailer from 'nodemailer';
import { logPm2 } from './logger.ts';

export function isSmtpConfigured(): boolean {
  return Boolean(
    process.env['SMTP_HOST']?.trim() &&
      process.env['SMTP_USER']?.trim() &&
      process.env['SMTP_PASS']?.trim()
  );
}

export async function sendPasswordResetEmail(params: {
  toEmail: string;
  displayName: string;
  code: string;
  expiresMinutes: number;
}): Promise<boolean> {
  if (!isSmtpConfigured()) {
    return false;
  }

  const host = process.env['SMTP_HOST']!.trim();
  const port = Number(process.env['SMTP_PORT']) || 587;
  const secure = process.env['SMTP_SECURE'] === 'true' || port === 465;
  const user = process.env['SMTP_USER']!.trim();
  const pass = process.env['SMTP_PASS']!;
  const from = process.env['SMTP_FROM']?.trim() || user;

  const transporter = nodemailer.createTransport({
    host,
    port,
    secure,
    auth: { user, pass },
  });

  const safeName = params.displayName || 'there';
  const textBody = [
    `Hi ${safeName},`,
    '',
    `You requested a password reset for your SnapCarb account.`,
    `Your single-use password reset code is: ${params.code}`,
    '',
    `This code expires in ${params.expiresMinutes} minutes.`,
    `If you did not request this, you can safely ignore this email.`,
  ].join('\n');

  try {
    await transporter.sendMail({
      from,
      to: params.toEmail,
      subject: 'SnapCarb Password Reset Code',
      text: textBody,
    });
    logPm2('INFO', 'AUTH', `Password reset email sent to ${params.toEmail}`);
    return true;
  } catch (err) {
    logPm2('WARN', 'AUTH', `Failed to send password reset email to ${params.toEmail}`, {
      error: err instanceof Error ? err.message : String(err),
    });
    return false;
  }
}
