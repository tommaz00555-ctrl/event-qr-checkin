const nodemailer = require('nodemailer');

let transporter = null;
let resendClient = null;

/* -------------------------------------------------------------------------- */
/* SMTP transport (local dev / any host that allows outbound SMTP)            */
/* -------------------------------------------------------------------------- */

function getTransporter() {
  if (transporter) return transporter;

  const { SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS } = process.env;
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) {
    return null;
  }

  const port = Number(SMTP_PORT || 587);
  const secure = String(SMTP_SECURE).toLowerCase() === 'true' || port === 465;

  transporter = nodemailer.createTransport({
    host: SMTP_HOST,
    port,
    secure,
    auth: { user: SMTP_USER, pass: SMTP_PASS },
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 12000
  });

  return transporter;
}

/* -------------------------------------------------------------------------- */
/* Resend HTTP API transport (works on Railway Free/Hobby)                    */
/* -------------------------------------------------------------------------- */

function getResendClient() {
  if (resendClient) return resendClient;
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) return null;

  // Lazy-require so local dev without `resend` installed still works.
  try {
    const { Resend } = require('resend');
    resendClient = new Resend(apiKey);
    return resendClient;
  } catch (err) {
    console.warn('[Mailer] RESEND_API_KEY is set but `resend` package is not installed. Run: npm install resend');
    return null;
  }
}

async function verifyTransport() {
  const smtp = getTransporter();
  const resend = getResendClient();

  const smtpResult = smtp
    ? await (async () => {
        try {
          await smtp.verify();
          console.log('[Mailer] SMTP connection verified.');
          return { ok: true, transport: 'smtp' };
        } catch (err) {
          console.error('[Mailer] SMTP verify failed:', err.code, err.message);
          return { ok: false, transport: 'smtp', reason: 'smtp_verify_failed', error: err.message };
        }
      })()
    : { ok: false, transport: 'smtp', reason: 'smtp_unconfigured' };

  if (smtpResult.ok) return smtpResult;

  if (resend) {
    console.log('[Mailer] Falling back to Resend HTTP API.');
    return { ok: true, transport: 'resend' };
  }

  if (!smtp && !resend) {
    console.warn('[Mailer] No mail transport configured (need SMTP_* or RESEND_API_KEY).');
    return { ok: false, reason: 'no_transport_configured' };
  }

  return smtpResult;
}

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeHeader(value) {
  return String(value ?? '').replace(/[\r\n]+/g, ' ').trim();
}

function stripDataUrlPrefix(dataUrl) {
  const s = String(dataUrl || '');
  const idx = s.indexOf('base64,');
  if (idx === -1) return '';
  return s.slice(idx + 'base64,'.length);
}

function isValidBase64(str) {
  if (!str) return false;
  return /^[A-Za-z0-9+/=\s]+$/.test(str);
}

/* -------------------------------------------------------------------------- */
/* SMTP send                                                                  */
/* -------------------------------------------------------------------------- */

async function sendViaSmtp({ to, subject, text, html, attachments }) {
  const client = getTransporter();
  if (!client) return { attempted: false, reason: 'smtp_unconfigured' };

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  if (!from) return { attempted: false, reason: 'missing_from_address' };

  try {
    const info = await client.sendMail({ from, to, subject, text, html, attachments });
    const accepted = (info.accepted || []).map(String);
    const rejected = (info.rejected || []).map(String);
    if (accepted.length === 0) {
      return { attempted: true, ok: false, reason: 'no_recipients_accepted', rejected, messageId: info.messageId };
    }
    return { attempted: true, ok: true, messageId: info.messageId, accepted, rejected, transport: 'smtp' };
  } catch (err) {
    // Common Railway blockers: ETIMEDOUT, ESOCKET, ECONNECTION, EHOSTUNREACH.
    // Treat these as "SMTP blocked" so we can fall back to Resend.
    const blocked =
      err.code === 'ETIMEDOUT' ||
      err.code === 'ESOCKET' ||
      err.code === 'ECONNECTION' ||
      err.code === 'EHOSTUNREACH' ||
      err.code === 'ENETUNREACH';

    console.error(
      `[Mailer] SMTP sendMail failed (${blocked ? 'network-blocked' : 'rejected'}):`,
      err.code || '',
      err.response || '',
      err.message
    );

    return {
      attempted: true,
      ok: false,
      reason: blocked ? 'smtp_blocked' : 'smtp_send_failed',
      error: err.message,
      code: err.code
    };
  }
}

/* -------------------------------------------------------------------------- */
/* Resend send                                                                */
/* -------------------------------------------------------------------------- */

async function sendViaResend({ to, subject, text, html, attachments }) {
  const client = getResendClient();
  if (!client) return { attempted: false, reason: 'resend_unconfigured' };

  const from = process.env.RESEND_FROM || 'CubeTech Events <onboarding@resend.dev>';

  try {
    const payload = {
      from,
      to,
      subject,
      text,
      html,
      attachments: (attachments || []).map((a) => ({
        filename: a.filename,
        content: Buffer.isBuffer(a.content)
          ? a.content.toString('base64')
          : Buffer.from(String(a.content), 'base64').toString('base64'),
        // Resend uses `content_id` for inline CIDs (not `cid`).
        content_id: a.cid || undefined
      }))
    };

    const { data, error } = await client.emails.send(payload);

    if (error) {
      console.error('[Mailer] Resend API error:', error.name, error.message);
      return { attempted: true, ok: false, reason: 'resend_api_error', error: error.message };
    }

    console.log(`[Mailer] Resend email sent to ${to}: ${data.id}`);
    return { attempted: true, ok: true, messageId: data.id, accepted: [String(to)], rejected: [], transport: 'resend' };
  } catch (err) {
    console.error('[Mailer] Resend exception:', err.message);
    return { attempted: true, ok: false, reason: 'resend_exception', error: err.message };
  }
}

/* -------------------------------------------------------------------------- */
/* Orchestrator: try SMTP, fall back to Resend on network block               */
/* -------------------------------------------------------------------------- */

async function deliver({ to, subject, text, html, attachments }) {
  const smtp = await sendViaSmtp({ to, subject, text, html, attachments });

  if (smtp.ok) return smtp;

  // Only fall back if SMTP couldn't reach the server (network block).
  // If SMTP was attempted and rejected the message (auth/sender/recipient),
  // falling back won't help — return the SMTP failure directly.
  if (smtp.attempted && smtp.reason !== 'smtp_blocked') {
    return { sent: false, reason: smtp.reason, error: smtp.error, code: smtp.code };
  }

  const resend = await sendViaResend({ to, subject, text, html, attachments });
  if (resend.ok) {
    return { sent: true, messageId: resend.messageId, accepted: resend.accepted, rejected: resend.rejected, transport: 'resend' };
  }

  // Both failed — report the most informative reason.
  return {
    sent: false,
    reason: resend.reason || smtp.reason || 'all_transports_failed',
    error: resend.error || smtp.error || '',
    code: smtp.code || ''
  };
}

/* -------------------------------------------------------------------------- */
/* Public API                                                                 */
/* -------------------------------------------------------------------------- */

async function sendTicketPassEmail({
  to,
  fullName,
  ticketCode,
  qrDataUrl,
  eventTitle,
  dateLabel,
  startTimeLabel,
  endTimeLabel,
  venue
}) {
  const base64Data = stripDataUrlPrefix(qrDataUrl);

  if (!base64Data) {
    console.warn(
      `[Mailer] No QR attachment for ${ticketCode} (qrDataUrl missing or not a data URL) — email will render a broken image.`
    );
  } else if (!isValidBase64(base64Data)) {
    console.error(`[Mailer] Invalid base64 QR data for ${ticketCode}.`);
    return { sent: false, reason: 'invalid_qr_base64' };
  }

  const subject = sanitizeHeader(`Your QR Ticket Pass: ${eventTitle} (${ticketCode})`);

  const text =
    `Hi ${fullName}, your registration for ${eventTitle} is confirmed.\n` +
    `Ticket Code: ${ticketCode}\nDate: ${dateLabel}\n` +
    `Time: ${startTimeLabel} - ${endTimeLabel} (Cebu Time)\nVenue: ${venue}`;

  const html = `
    <div style="font-family:'Inter',Arial,sans-serif;background:#f8f9fa;padding:28px 16px;color:#09090b;">
      <div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e4e4e7;border-radius:10px;padding:24px;">
        <div style="font-family:monospace;font-size:11px;letter-spacing:1.5px;color:#71717a;text-transform:uppercase;">
          CUBETECH // EVENT ENTRY PASS
        </div>
        <h2 style="margin:6px 0 4px;font-size:20px;color:#09090b;">${escapeHtml(eventTitle)}</h2>
        <p style="margin:0 0 18px;font-size:14px;color:#52525b;">
          Hi <strong>${escapeHtml(fullName)}</strong>, your registration is confirmed. Present this QR code at the entrance for check-in.
        </p>

        <div style="text-align:center;padding:18px;border:1px dashed #a1a1aa;border-radius:8px;background:#fafafa;margin-bottom:18px;">
          <img src="cid:qrpass" alt="QR Pass ${escapeHtml(ticketCode)}" width="200" height="200" style="display:block;margin:0 auto 10px;background:#ffffff;padding:8px;border:1px solid #e4e4e7;" />
          <div style="font-family:monospace;font-size:18px;font-weight:700;letter-spacing:3px;color:#09090b;">
            ${escapeHtml(ticketCode)}
          </div>
        </div>

        <table style="width:100%;border-collapse:collapse;font-size:13px;">
          <tr>
            <td style="padding:8px 0;border-top:1px solid #e4e4e7;color:#71717a;font-family:monospace;text-transform:uppercase;font-size:11px;">Date</td>
            <td style="padding:8px 0;border-top:1px solid #e4e4e7;text-align:right;font-weight:600;">${escapeHtml(dateLabel)}</td>
          </tr>
          <tr>
            <td style="padding:8px 0;border-top:1px solid #e4e4e7;color:#71717a;font-family:monospace;text-transform:uppercase;font-size:11px;">Time (Cebu)</td>
            <td style="padding:8px 0;border-top:1px solid #e4e4e7;text-align:right;font-weight:600;">${escapeHtml(startTimeLabel)} – ${escapeHtml(endTimeLabel)}</td>
          </tr>
          <tr>
            <td style="padding:8px 0;border-top:1px solid #e4e4e7;color:#71717a;font-family:monospace;text-transform:uppercase;font-size:11px;">Venue</td>
            <td style="padding:8px 0;border-top:1px solid #e4e4e7;text-align:right;font-weight:600;">${escapeHtml(venue)}</td>
          </tr>
        </table>
      </div>
    </div>
  `;

  const attachments = base64Data
    ? [{ filename: `ticket-${ticketCode}.png`, content: Buffer.from(base64Data, 'base64'), cid: 'qrpass' }]
    : [];

  return deliver({ to, subject, text, html, attachments });
}

async function sendCancellationEmail({ to, fullName, ticketCode, eventTitle }) {
  const subject = sanitizeHeader(`Registration Cancelled: ${eventTitle} (${ticketCode})`);
  const text =
    `Hi ${fullName},\n\nYour registration (${ticketCode}) for ${eventTitle} has been cancelled and your spot has been released.\n\n` +
    `If this was a mistake, you can register again while spots remain available.`;

  return deliver({ to, subject, text, html: null, attachments: [] });
}

module.exports = {
  verifyTransport,
  sendTicketPassEmail,
  sendCancellationEmail
};