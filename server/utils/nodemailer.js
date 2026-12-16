import nodemailer from 'nodemailer';

/**
 * @import {SendMailOptions as MailOptions} from 'nodemailer';
 */

/**
 * Build a nodemailer transporter from the `smtp` runtime config block.
 *
 * The transport is configured from the private runtime config `smtp`,
 * which is populated via the NUXT_SMTP_* environment variables:
 *   NUXT_SMTP_FROM, NUXT_SMTP_HOST, NUXT_SMTP_PORT, NUXT_SMTP_SECURE,
 *   NUXT_SMTP_USER, NUXT_SMTP_PASS
 *
 * @returns {Promise<import('nodemailer').Transporter>}
 */
const useSmtpTransporter = async () => {
  const { from, host, port, secure, user, pass } = useRuntimeConfig().smtp;
  if (!host) {
    // Without a host, nodemailer silently falls back to localhost
    throw new Error('SMTP host not configured (NUXT_SMTP_HOST)');
  }

  return nodemailer.createTransport(
    {
      host,
      port: Number(port),
      secure: Boolean(secure),
      auth: user ? { user, pass } : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 30000,
    },
    {
      from,
    },
  );
};

/**
 * Send an email using the configured SMTP transport.
 *
 * @param {MailOptions & { from?: string }} options - The mail options. The
 * `from` address defaults to the configured `smtp.from` when not specified.
 * @returns {Promise<import('nodemailer').SentMessageInfo>}
 */
export const sendMail = async (options) => {
  const transporter = await useSmtpTransporter();
  const { from, ...rest } = options;

  return transporter.sendMail({
    from: from || useRuntimeConfig().smtp.from,
    ...rest,
  });
};
