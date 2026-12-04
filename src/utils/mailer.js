const nodemailer = require('nodemailer');

let transporter = null;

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

async function sendViaSmtp({ to, subject, text, html, attachments }) {
  const client = getTransporter();
  if (!client) return { attempted: false, reason: 'smtp_unconfigured' };

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  if (!from) return { attempted: false, reason: 'missing_from_address' };

  try {
    const info = await client.sendMail({ from, to, subject, text, html, attachments });
    const accepted = (info.accepted || []).map(String);
    if (accepted.length === 0) {
      return { attempted: true, ok: false, reason: 'no_recipients_accepted', messageId: info.messageId };
    }
    return { attempted: true, ok: true, messageId: info.messageId, transport: 'smtp' };
  } catch (err) {
    const blocked = ['ETIMEDOUT', 'ESOCKET', 'ECONNECTION', 'EHOSTUNREACH', 'ENETUNREACH'].includes(err.code);
    console.error(`[Mailer] SMTP failed (${blocked ? 'network-blocked' : 'rejected'}):`, err.code || '', err.message);
    return {
      attempted: true,
      ok: false,
      reason: blocked ? 'smtp_blocked' : 'smtp_send_failed',
      error: err.message,
      code: err.code
    };
  }
}

async function sendViaMailjet({ to, toName, subject, text, html, attachments }) {
  const apiKey = process.env.MAILJET_API_KEY;
  const secretKey = process.env.MAILJET_SECRET_KEY;
  if (!apiKey || !secretKey) {
    return { attempted: false, reason: 'mailjet_unconfigured' };
  }

  const fromEmail = process.env.MAILJET_FROM_EMAIL || process.env.SMTP_USER;
  const fromName = process.env.MAILJET_FROM_NAME || 'CubeTech Events';
  if (!fromEmail) {
    return { attempted: false, reason: 'missing_mailjet_from_email' };
  }

  const formattedAttachments = (attachments || []).map((a) => ({
    ContentType: a.contentType || 'image/png',
    Filename: a.filename,
    Base64Content: Buffer.isBuffer(a.content)
      ? a.content.toString('base64')
      : String(a.content)
  }));

  const formattedInline = (attachments || [])
    .filter((a) => a.cid)
    .map((a) => ({
      ContentType: a.contentType || 'image/png',
      Filename: a.filename,
      ContentID: a.cid,
      Base64Content: Buffer.isBuffer(a.content)
        ? a.content.toString('base64')
        : String(a.content)
    }));

  const message = {
    From: {
      Email: fromEmail,
      Name: fromName
    },
    To: [
      {
        Email: String(to).trim(),
        Name: toName ? sanitizeHeader(toName) : String(to).trim()
      }
    ],
    Subject: subject,
    TextPart: text,
    ...(html ? { HTMLPart: html } : {}),
    ...(formattedAttachments.length ? { Attachments: formattedAttachments } : {}),
    ...(formattedInline.length ? { InlinedAttachments: formattedInline } : {})
  };

  try {
    const authToken = Buffer.from(`${apiKey}:${secretKey}`).toString('base64');
    const res = await fetch('https://api.mailjet.com/v3.1/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${authToken}`
      },
      body: JSON.stringify({ Messages: [message] })
    });

    const data = await res.json().catch(() => ({}));
    const msgResult = Array.isArray(data.Messages) ? data.Messages[0] : null;

    if (!res.ok || !msgResult || msgResult.Status !== 'success') {
      const errMsg =
        msgResult?.Errors?.[0]?.ErrorMessage ||
        data.ErrorMessage ||
        `Mailjet HTTP ${res.status}`;
      console.error('[Mailer] Mailjet API error:', res.status, JSON.stringify(data));
      return { attempted: true, ok: false, reason: 'mailjet_api_error', error: errMsg };
    }

    const messageId = msgResult.To?.[0]?.MessageID || '';
    console.log(`[Mailer] Mailjet email sent to ${to}: ${messageId}`);
    return { attempted: true, ok: true, messageId: String(messageId), transport: 'mailjet' };
  } catch (err) {
    console.error('[Mailer] Mailjet exception:', err.message);
    return { attempted: true, ok: false, reason: 'mailjet_exception', error: err.message };
  }
}

async function deliver({ to, toName, subject, text, html, attachments }) {
  if (process.env.MAILJET_API_KEY && process.env.MAILJET_SECRET_KEY) {
    const mj = await sendViaMailjet({ to, toName, subject, text, html, attachments });
    if (mj.ok) {
      return { sent: true, messageId: mj.messageId, transport: 'mailjet' };
    }
    return { sent: false, reason: mj.reason, error: mj.error };
  }

  const smtp = await sendViaSmtp({ to, subject, text, html, attachments });
  if (smtp.ok) return { sent: true, messageId: smtp.messageId, transport: 'smtp' };

  return {
    sent: false,
    reason: smtp.reason || 'all_transports_failed',
    error: smtp.error || '',
    code: smtp.code || ''
  };
}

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
  if (base64Data && !isValidBase64(base64Data)) {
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
          ${base64Data ? `<img src="cid:qrpass" alt="QR Pass ${escapeHtml(ticketCode)}" width="200" height="200" style="display:block;margin:0 auto 10px;background:#ffffff;padding:8px;border:1px solid #e4e4e7;" />` : ''}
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
    ? [
        {
          filename: `ticket-${ticketCode}.png`,
          contentType: 'image/png',
          content: Buffer.from(base64Data, 'base64'),
          cid: 'qrpass'
        }
      ]
    : [];

  return deliver({ to, toName: fullName, subject, text, html, attachments });
}

async function sendCancellationEmail({ to, fullName, ticketCode, eventTitle }) {
  const subject = sanitizeHeader(`Registration Cancelled: ${eventTitle} (${ticketCode})`);
  const text =
    `Hi ${fullName},\n\nYour registration (${ticketCode}) for ${eventTitle} has been cancelled and your spot has been released.\n\n` +
    `If this was a mistake, you can register again while spots remain available.`;

  return deliver({ to, toName: fullName, subject, text, html: null, attachments: [] });
}

module.exports = {
  sendTicketPassEmail,
  sendCancellationEmail
};