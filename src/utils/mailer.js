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
    auth: {
      user: SMTP_USER,
      pass: SMTP_PASS
    },
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 15000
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
  const client = getTransporter();
  if (!client) {
    console.warn(`[Mailer] SMTP not configured — skipped pass email to ${to} (${ticketCode})`);
    return { sent: false, reason: 'smtp_unconfigured' };
  }

  const base64Data = String(qrDataUrl || '').replace(/^data:image\/png;base64,/, '');
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;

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

  const info = await client.sendMail({
    from,
    to,
    subject: `Your QR Ticket Pass: ${eventTitle} (${ticketCode})`,
    text: `Hi ${fullName}, your registration for ${eventTitle} is confirmed.\nTicket Code: ${ticketCode}\nDate: ${dateLabel}\nTime: ${startTimeLabel} - ${endTimeLabel} (Cebu Time)\nVenue: ${venue}`,
    html,
    attachments: base64Data
      ? [
          {
            filename: `ticket-${ticketCode}.png`,
            content: Buffer.from(base64Data, 'base64'),
            cid: 'qrpass'
          }
        ]
      : []
  });

  console.log(`[Mailer] Pass email sent to ${to} (${ticketCode}): ${info.messageId}`);
  return { sent: true, messageId: info.messageId };
}

async function sendCancellationEmail({ to, fullName, ticketCode, eventTitle }) {
  const client = getTransporter();
  if (!client) return { sent: false, reason: 'smtp_unconfigured' };

  const from = process.env.SMTP_FROM || process.env.SMTP_USER;

  const info = await client.sendMail({
    from,
    to,
    subject: `Registration Cancelled: ${eventTitle} (${ticketCode})`,
    text: `Hi ${fullName},\n\nYour registration (${ticketCode}) for ${eventTitle} has been cancelled and your spot has been released.\n\nIf this was a mistake, you can register again while spots remain available.`
  });

  console.log(`[Mailer] Cancellation email sent to ${to} (${ticketCode}): ${info.messageId}`);
  return { sent: true, messageId: info.messageId };
}

module.exports = {
  sendTicketPassEmail,
  sendCancellationEmail
};