import nodemailer from 'nodemailer';
import logger from '../utils/logger';
import { escapeHtml } from '../utils/html';
import { publicUrl } from '../utils/publicUrl';
import { noteDone } from '../utils/whoseWork';
import { WAITING_TRANSACTION } from './changeThatWaits';
import { getSystemSettings } from './systemSettings';

/**
 * Email Service
 * SMTP-based email notifications
 * Gracefully degrades when SMTP is not configured
 */

/**
 * Check if SMTP environment variables are configured
 */
export function isSmtpConfigured(): boolean {
  return !!(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

/**
 * Create nodemailer transporter from environment variables
 */
function createTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: parseInt(process.env.SMTP_PORT || '587', 10),
    secure: process.env.SMTP_SECURE === 'true',
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

/**
 * How long sending an email may take. Ten seconds where an answer waits for it:
 * with the change made before it (beforeAnEmail) that ends within the thirty
 * the page gives a request. Longer where nobody waits, since some mail servers
 * keep a sender they do not know waiting on purpose.
 */
export const EMAIL_LIMITS = { answeredMs: 10_000, backgroundMs: 120_000 };

/** What a change of a request is given that an email is sent after, which the answer waits for: the page waits as long for the two as for one. */
export const beforeAnEmail = (): typeof WAITING_TRANSACTION => ({ ...WAITING_TRANSACTION, timeout: WAITING_TRANSACTION.timeout - EMAIL_LIMITS.answeredMs });

/** The mail server had not taken the email in the time it had. */
export class EmailTookTooLong extends Error {}

/** What an administrator is answered whose email with a new link did not go. */
export const LINK_NOT_SENT = {
  error: 'Email Delivery Failed',
  message: 'The email with the link could not be sent. Check your SMTP settings, then send it again: a link sent before does not work any more.',
} as const;

/** Send one email, and stop trying after `limitMs`: the mail library's own limits come to minutes, one after another. */
async function deliver(message: { to: string; subject: string; html: string }, limitMs = EMAIL_LIMITS.answeredMs): Promise<void> {
  const signal = AbortSignal.timeout(limitMs);
  noteDone();
  try {
    await createTransporter().sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, ...message, signal });
  } catch (error) {
    if (!signal.aborted) throw error;
    throw new EmailTookTooLong(`The mail server did not take the email within ${Math.ceil(limitMs / 1000)} seconds`, { cause: error });
  }
}

const DEFAULT_INSTANCE_NAME = 'CozyVTT';

/**
 * The instance's name, as emails show it: the name set in the setup wizard
 * or Admin → Settings. While that is empty or still the default, the
 * INSTANCE_NAME environment variable, which emails read before the stored
 * name was used, so an instance that set it keeps its name. Settings that
 * cannot be read do not stop an email.
 */
async function getInstanceName(): Promise<string> {
  let stored = '';
  try {
    stored = (await getSystemSettings()).instanceName.trim();
  } catch (err) {
    logger.warn('Could not read the instance name for an email; using the default', { err });
  }
  if (stored && stored !== DEFAULT_INSTANCE_NAME) return stored;
  return process.env.INSTANCE_NAME?.trim() || stored || DEFAULT_INSTANCE_NAME;
}

// ============================================
// Shared HTML email layout
// ============================================

/**
 * Wrap content in a styled CozyVTT email shell.
 * All styles are inlined for broad email client compatibility.
 */
function emailLayout(name: string, content: string, previewText?: string): string {
  const instanceName = escapeHtml(name);
  const preview = previewText
    ? `<div style="display:none;max-height:0;overflow:hidden;font-size:1px;color:#FDFAF4;">${escapeHtml(previewText)}&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;&nbsp;&zwnj;</div>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1.0">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<title>${instanceName}</title>
</head>
<body style="margin:0;padding:0;background-color:#F5EDD8;font-family:Georgia,'Times New Roman',serif;-webkit-font-smoothing:antialiased;">
${preview}
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#F5EDD8;padding:40px 16px;">
  <tr>
    <td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;width:100%;">

        <!-- Header -->
        <tr>
          <td style="background-color:#3D6B4F;border-radius:12px 12px 0 0;padding:28px 40px;text-align:center;">
            <div style="font-size:26px;font-weight:bold;color:#FDFAF4;letter-spacing:1px;">&#x2665; CozyVTT</div>
            ${name !== DEFAULT_INSTANCE_NAME ? `<div style="font-size:11px;color:#A8C8B0;margin-top:6px;letter-spacing:2px;text-transform:uppercase;">${instanceName}</div>` : ''}
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="background-color:#FDFAF4;border-left:1px solid #D4C5A9;border-right:1px solid #D4C5A9;padding:36px 40px;">
            ${content}
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="background-color:#EDE5D5;border:1px solid #D4C5A9;border-top:none;border-radius:0 0 12px 12px;padding:20px 40px;text-align:center;">
            <p style="margin:0 0 6px;font-size:12px;color:#8B7355;font-family:Georgia,'Times New Roman',serif;">
              ${instanceName} - Self-hosted Virtual Tabletop
            </p>
            <p style="margin:0;font-size:11px;color:#A09070;">
              If you did not expect this email, you can safely ignore it or contact your administrator.
            </p>
          </td>
        </tr>

      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/** Render a primary CTA button */
function ctaButton(text: string, href: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">
    <tr>
      <td style="border-radius:8px;background-color:#B45309;">
        <a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer"
           style="display:inline-block;padding:13px 28px;font-size:15px;font-weight:bold;color:#FDFAF4;text-decoration:none;border-radius:8px;font-family:Georgia,'Times New Roman',serif;letter-spacing:0.3px;">
          ${text}
        </a>
      </td>
    </tr>
  </table>`;
}

/** A highlighted info box (green accent) */
function infoBox(content: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0;">
    <tr>
      <td style="background-color:#F0EAD8;border:1px solid #C9B99A;border-left:4px solid #3D6B4F;border-radius:6px;padding:16px 20px;font-size:14px;color:#5C4A2A;font-family:Georgia,'Times New Roman',serif;line-height:1.6;">
        ${content}
      </td>
    </tr>
  </table>`;
}

/** A warning/caution box (amber accent) */
function warningBox(content: string): string {
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:20px 0;">
    <tr>
      <td style="background-color:#FFF8EB;border:1px solid #F5C76E;border-left:4px solid #D97706;border-radius:6px;padding:16px 20px;font-size:13px;color:#7C5A1A;font-family:Georgia,'Times New Roman',serif;line-height:1.6;">
        ${content}
      </td>
    </tr>
  </table>`;
}

const divider =
  `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:24px 0;">` +
  `<tr><td style="border-top:1px solid #D4C5A9;font-size:0;line-height:0;">&nbsp;</td></tr></table>`;

const p = (text: string) =>
  `<p style="margin:0 0 16px;font-size:15px;color:#3C3028;line-height:1.7;font-family:Georgia,'Times New Roman',serif;">${text}</p>`;

const h2 = (text: string) =>
  `<h2 style="margin:0 0 20px;font-size:22px;font-weight:bold;color:#3D6B4F;font-family:Georgia,'Times New Roman',serif;">${text}</h2>`;

// ============================================
// Email senders
// ============================================

/**
 * Send a test email to verify SMTP configuration
 */
export async function sendTestEmail(toEmail: string, toName: string): Promise<void> {
  const instanceName = await getInstanceName();

  const content =
    h2('SMTP Test Successful') +
    p(`Hello <strong>${escapeHtml(toName)}</strong>,`) +
    p(`This is a test email from ${escapeHtml(instanceName)}. If you received this, your SMTP configuration is working correctly.`) +
    divider +
    p('<em style="color:#8B7355;font-size:13px;">No action is required. This email was triggered from the Admin Panel.</em>');

  await deliver({
    to: toEmail,
    subject: `${instanceName} - SMTP Test`,
    html: emailLayout(instanceName, content, 'Your SMTP configuration is working correctly.'),
  });
  logger.info('Email sent', { type: 'smtp_test', to: toEmail });
}

/**
 * Send a welcome email when an admin creates a new user account
 */
export async function sendWelcomeEmail(
  toEmail: string,
  displayName: string,
  temporaryPassword: string
): Promise<void> {
  const appUrl = publicUrl();
  const instanceName = await getInstanceName();

  const content =
    h2(`Welcome to ${escapeHtml(instanceName)}!`) +
    p(`Hello <strong>${escapeHtml(displayName)}</strong>,`) +
    p(`An administrator has created an account for you on ${escapeHtml(instanceName)}. You can sign in using the credentials below.`) +
    infoBox(
      `<strong>Your login details</strong><br>` +
      `<span style="display:block;margin-top:8px;">Email: <code style="font-family:monospace;background:#E8DFCE;padding:1px 6px;border-radius:3px;">${escapeHtml(toEmail)}</code></span>` +
      `<span style="display:block;margin-top:4px;">Temporary password: <code style="font-family:monospace;background:#E8DFCE;padding:1px 6px;border-radius:3px;">${escapeHtml(temporaryPassword)}</code></span>`
    ) +
    warningBox('You will be required to choose a new password the first time you sign in. Do not share this temporary password with anyone.') +
    ctaButton('Sign In Now', `${appUrl}/auth/login`) +
    divider +
    p('<em style="color:#8B7355;font-size:13px;">If you did not expect this account, please contact your administrator immediately.</em>');

  await deliver({
    to: toEmail,
    subject: `Welcome to ${instanceName} - Your account is ready`,
    html: emailLayout(instanceName, content, `Your ${instanceName} account has been created.`),
  });
  logger.info('Email sent', { type: 'welcome', to: toEmail });
}

/**
 * Send an account invitation with a link to choose a password.
 *
 * Unlike the welcome email, no password exists yet — the account is created
 * without a usable one, and this link is the only way in. The admin who sent
 * the invitation never sees a credential.
 */
export async function sendInvitationEmail(
  toEmail: string,
  token: string,
  displayName: string,
  invitedByName: string,
  expiryDays: number
): Promise<void> {
  const appUrl = publicUrl();
  const instanceName = await getInstanceName();
  const inviteLink = `${appUrl}/accept-invite?token=${token}`;

  const content =
    h2(`You're invited to ${escapeHtml(instanceName)}`) +
    p(`Hello <strong>${escapeHtml(displayName)}</strong>,`) +
    p(`<strong>${escapeHtml(invitedByName)}</strong> has invited you to join ${escapeHtml(instanceName)}, a cozy virtual tabletop for online tabletop RPG campaigns. Click below to choose a password and finish setting up your account.`) +
    ctaButton('Accept Invitation', inviteLink) +
    infoBox(
      `Or copy and paste this link into your browser:<br>` +
      `<span style="word-break:break-all;font-family:monospace;font-size:12px;color:#5C4A2A;">${escapeHtml(inviteLink)}</span>`
    ) +
    warningBox(
      `<strong>This invitation expires in ${expiryDays} days.</strong> If it expires, ask ${escapeHtml(invitedByName)} to send a new one. ` +
      'If you were not expecting this invitation, you can safely ignore this email - no account can be used until someone sets a password with this link.'
    );

  await deliver({
    to: toEmail,
    subject: `${invitedByName} invited you to ${instanceName}`,
    html: emailLayout(instanceName, content, `Join ${instanceName} - set your password to get started.`),
  });
  logger.info('Email sent', { type: 'invitation', to: toEmail });
}

/**
 * Send a password reset email with a token link.
 * Used by both the self-service forgot-password flow and admin-initiated resets.
 * Nobody waits for the first, which gives it EMAIL_LIMITS.backgroundMs.
 */
export async function sendPasswordResetEmail(
  email: string,
  token: string,
  displayName: string,
  limitMs = EMAIL_LIMITS.answeredMs
): Promise<void> {
  const appUrl = publicUrl();
  const instanceName = await getInstanceName();
  const resetLink = `${appUrl}/reset-password?token=${token}`;

  const content =
    h2('Password Reset Request') +
    p(`Hello <strong>${escapeHtml(displayName)}</strong>,`) +
    p(`We received a request to reset the password for your ${escapeHtml(instanceName)} account. Click the button below to set a new password.`) +
    ctaButton('Reset My Password', resetLink) +
    infoBox(
      `Or copy and paste this link into your browser:<br>` +
      `<span style="word-break:break-all;font-family:monospace;font-size:12px;color:#5C4A2A;">${escapeHtml(resetLink)}</span>`
    ) +
    warningBox('<strong>This link expires in 1 hour.</strong> If you did not request a password reset, you can safely ignore this email - your password will not change.');

  await deliver({
    to: email,
    subject: `${instanceName} - Password Reset Request`,
    html: emailLayout(instanceName, content, `Reset your ${instanceName} password.`),
  }, limitMs);
  logger.info('Email sent', { type: 'password_reset', to: email });
}

/**
 * Tell an account's previous address that its email was changed.
 *
 * Reset links go to the account's address, so whoever changes it can reset the
 * password from then on. The old address is the one the owner still reads if
 * the change was not theirs, and this is what lets them know. The caller
 * decides whether SMTP is configured, must not fail the change if this throws,
 * and does not wait for it to answer.
 */
export async function sendEmailChangedNotice(
  oldEmail: string,
  newEmail: string,
  displayName: string
): Promise<void> {
  const instanceName = await getInstanceName();

  const content =
    h2('Your email address was changed') +
    p(`Hello <strong>${escapeHtml(displayName)}</strong>,`) +
    p(
      `The email address for your ${escapeHtml(instanceName)} account was changed from ` +
      `<strong>${escapeHtml(oldEmail)}</strong> to <strong>${escapeHtml(newEmail)}</strong>. ` +
      'Sign-in and password-reset emails now go to the new address.'
    ) +
    warningBox(
      '<strong>If you did not make this change, contact your administrator straight away.</strong> ' +
      'Whoever made it can now reset the password from the new address.'
    );

  await deliver({
    to: oldEmail,
    subject: `Your ${instanceName} email address was changed`,
    html: emailLayout(instanceName, content, `The email address for your ${instanceName} account was changed.`),
  }, EMAIL_LIMITS.backgroundMs);
  logger.info('Email sent', { type: 'email_changed', to: oldEmail });
}

/**
 * Send a campaign invitation email when a GM invites a player. `gmName` is
 * null when the GM's account could not be read; the email then names no one
 * as its sender.
 */
export async function sendCampaignInvitationEmail(
  toEmail: string,
  displayName: string,
  campaignName: string,
  gmName: string | null,
  campaignDescription: string | null
): Promise<void> {
  const appUrl = publicUrl();
  const instanceName = await getInstanceName();

  const descriptionBlock = campaignDescription
    ? infoBox(`<strong>About this campaign:</strong><br><em style="color:#6B5035;">${escapeHtml(campaignDescription)}</em>`)
    : '';

  const content =
    h2("You've Been Invited!") +
    p(`Hello <strong>${escapeHtml(displayName)}</strong>,`) +
    p(gmName === null
      ? `You have been invited to join a campaign on ${escapeHtml(instanceName)}:`
      : `<strong>${escapeHtml(gmName)}</strong> has invited you to join their campaign on ${escapeHtml(instanceName)}:`) +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:8px 0 20px;">
      <tr>
        <td style="background-color:#F0EAD8;border:1px solid #C9B99A;border-radius:8px;padding:20px 24px;text-align:center;">
          <div style="font-size:20px;font-weight:bold;color:#3D6B4F;font-family:Georgia,'Times New Roman',serif;">${escapeHtml(campaignName)}</div>
          ${gmName === null ? '' : `<div style="font-size:13px;color:#8B7355;margin-top:4px;font-family:Georgia,'Times New Roman',serif;">Game master: ${escapeHtml(gmName)}</div>`}
        </td>
      </tr>
    </table>` +
    descriptionBlock +
    p('Log in to your account to view and respond to this invitation from your Dashboard.') +
    ctaButton('View Invitation', `${appUrl}/dashboard`) +
    divider +
    p('<em style="color:#8B7355;font-size:13px;">You can accept or decline this invitation from your Dashboard. Invitations may expire if not responded to.</em>');

  // The subject and the inbox preview carry no text the GM chose. The
  // campaign name and the GM's display name are anyone's to set, and in a
  // subject line from the instance's own address they read as the instance
  // speaking. They appear in the body, escaped, beside who sent them.
  await deliver({
    to: toEmail,
    subject: `You have a new campaign invitation on ${instanceName}`,
    html: emailLayout(instanceName, content, `A game master on ${instanceName} has invited you to their campaign.`),
  });
  logger.info('Email sent', { type: 'campaign_invitation', to: toEmail, campaign: campaignName });
}
