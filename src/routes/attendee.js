const express = require('express');
const QRCode = require('qrcode');
const pool = require('../config/db');
const { generateTicketCode } = require('../utils/ticket');
const { formatEventDate, formatTime12h, formatDateTimeManila } = require('../utils/time');
const { sendTicketPassEmail } = require('../utils/mailer');

const router = express.Router();

const MOBILE_PH_REGEX = /^09\d{9}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/* -------------------------------------------------------------------------- */
/* Helpers                                                                    */
/* -------------------------------------------------------------------------- */

async function getEventWithCounts(eventId) {
  const [rows] = await pool.query(
    `SELECT
       e.id,
       e.title,
       e.description,
       e.venue,
       e.event_date,
       e.capacity,
       e.status,
       COUNT(CASE WHEN r.status IN ('REGISTERED', 'CHECKED_IN') THEN 1 END) AS active_count
     FROM events e
     LEFT JOIN registrations r ON r.event_id = e.id
     WHERE e.id = ?
     GROUP BY e.id, e.title, e.description, e.venue, e.event_date, e.capacity, e.status`,
    [eventId]
  );

  if (!rows.length) return null;

  const ev = rows[0];
  const isEnded = new Date(ev.event_date) < new Date() || ev.status === 'CLOSED';
  const activeCount = Number(ev.active_count || 0);
  const spotsLeft = Math.max(0, Number(ev.capacity) - activeCount);

  return {
    ...ev,
    starts_at: ev.event_date,
    ends_at: ev.event_date,
    active_count: activeCount,
    spots_left: spotsLeft,
    is_full: spotsLeft <= 0,
    is_ended: isEnded,
    date_label: formatEventDate(ev.event_date),
    start_time_label: formatTime12h(ev.event_date),
    end_time_label: formatTime12h(ev.event_date)
  };
}

/** Build a safe ticket-code prefix from a title (strips emoji/symbols). */
function buildTicketPrefix(title) {
  const cleaned = String(title || 'EVT').replace(/[^A-Za-z0-9 ]/g, ' ');
  const parts = cleaned.split(/\s+/).filter(Boolean);
  const prefix = parts
    .map((w) => w[0] || '')
    .join('')
    .toUpperCase()
    .slice(0, 4);
  return prefix || 'EVT';
}

/* -------------------------------------------------------------------------- */
/* Events                                                                     */
/* -------------------------------------------------------------------------- */

router.get('/events', async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT
         e.id,
         e.title,
         e.description,
         e.venue,
         e.event_date,
         e.capacity,
         e.status,
         COUNT(CASE WHEN r.status IN ('REGISTERED', 'CHECKED_IN') THEN 1 END) AS active_count
       FROM events e
       LEFT JOIN registrations r ON r.event_id = e.id
       WHERE e.status = 'PUBLISHED'
       GROUP BY e.id, e.title, e.description, e.venue, e.event_date, e.capacity, e.status
       ORDER BY e.event_date ASC`
    );

    const now = new Date();
    const events = rows.map((ev) => {
      const isEnded = new Date(ev.event_date) < now;
      const activeCount = Number(ev.active_count || 0);
      const spotsLeft = Math.max(0, Number(ev.capacity) - activeCount);

      return {
        id: ev.id,
        title: ev.title,
        description: ev.description,
        venue: ev.venue,
        capacity: ev.capacity,
        active_count: activeCount,
        spots_left: spotsLeft,
        is_full: spotsLeft <= 0,
        is_ended: isEnded,
        date_label: formatEventDate(ev.event_date),
        start_time_label: formatTime12h(ev.event_date),
        end_time_label: formatTime12h(ev.event_date)
      };
    });

    return res.json({ events });
  } catch (err) {
    console.error('GET /api/events error:', err);
    return res.status(500).json({ error: err.message || 'Failed to load events.' });
  }
});

router.get('/events/:id', async (req, res) => {
  try {
    const eventId = Number(req.params.id);
    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }

    const ev = await getEventWithCounts(eventId);
    if (!ev || ev.status !== 'PUBLISHED') {
      return res.status(404).json({ error: 'Event not found.' });
    }

    return res.json({ event: ev });
  } catch (err) {
    console.error('GET /api/events/:id error:', err);
    return res.status(500).json({ error: 'Failed to load event details.' });
  }
});

/* -------------------------------------------------------------------------- */
/* Registration — the key fix                                                 */
/* -------------------------------------------------------------------------- */

router.post('/events/:id/register', async (req, res) => {
  const eventId = Number(req.params.id);
  if (!Number.isInteger(eventId) || eventId <= 0) {
    return res.status(400).json({ error: 'Invalid event ID.' });
  }

  const fullName = String(req.body.full_name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const mobile = String(req.body.mobile || '').trim();

  const fieldErrors = {};
  if (!fullName) {
    fieldErrors.full_name = 'Full name is required.';
  }
  if (!email) {
    fieldErrors.email = 'Email is required.';
  } else if (!EMAIL_REGEX.test(email)) {
    fieldErrors.email = 'Please enter a valid email address.';
  }
  if (!mobile) {
    fieldErrors.mobile = 'Mobile number is required.';
  } else if (!MOBILE_PH_REGEX.test(mobile)) {
    fieldErrors.mobile = 'Mobile number must be 11 digits starting with 09 (e.g., 09171234567).';
  }

  if (Object.keys(fieldErrors).length > 0) {
    return res.status(400).json({
      error: 'Please fix the highlighted fields.',
      fieldErrors
    });
  }

  let conn;
  try {
    // 1. Load event + counts
    const ev = await getEventWithCounts(eventId);
    if (!ev || ev.status !== 'PUBLISHED') {
      return res.status(404).json({ error: 'Event not found or unavailable.' });
    }
    if (ev.is_ended) {
      return res.status(400).json({ error: 'This event has already ended.' });
    }
    if (ev.is_full) {
      return res.status(409).json({ error: 'This event is full.' });
    }

    // 2. Duplicate email check (allow re-register after cancel)
    const [existing] = await pool.query(
      `SELECT id, status FROM registrations
       WHERE event_id = ? AND LOWER(email) = ?
       LIMIT 1`,
      [eventId, email]
    );

    if (existing.length > 0 && existing[0].status !== 'CANCELLED') {
      return res.status(409).json({
        error: 'This email is already registered for this event.',
        fieldErrors: { email: 'This email is already registered for this event.' }
      });
    }

    // 3. Generate a unique ticket code
    const prefix = buildTicketPrefix(ev.title);
    let ticketCode = '';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = generateTicketCode(prefix);
      const [dupCode] = await pool.query(
        'SELECT id FROM registrations WHERE ticket_code = ? LIMIT 1',
        [candidate]
      );
      if (dupCode.length === 0) {
        ticketCode = candidate;
        break;
      }
    }
    if (!ticketCode) {
      return res.status(500).json({
        error: 'Could not generate a unique ticket code. Please try again.'
      });
    }

    // 4. Insert or revive cancelled registration in a transaction
    let registrationId;
    conn = await pool.getConnection();
    await conn.beginTransaction();
    try {
      if (existing.length > 0 && existing[0].status === 'CANCELLED') {
        await conn.query(
          `UPDATE registrations
           SET full_name = ?,
               mobile = ?,
               ticket_code = ?,
               source = 'ONLINE',
               status = 'REGISTERED',
               checked_in_at = NULL,
               cancelled_at = NULL
           WHERE id = ?`,
          [fullName, mobile, ticketCode, existing[0].id]
        );
        registrationId = existing[0].id;
      } else {
        const [ins] = await conn.query(
          `INSERT INTO registrations
             (event_id, full_name, email, mobile, ticket_code, source, status)
           VALUES (?, ?, ?, ?, ?, 'ONLINE', 'REGISTERED')`,
          [eventId, fullName, email, mobile, ticketCode]
        );
        registrationId = ins.insertId;
      }
      await conn.commit();
    } catch (txErr) {
      await conn.rollback();
      throw txErr;
    } finally {
      conn.release();
      conn = null;
    }

    // 5. Generate QR
    const qrDataUrl = await QRCode.toDataURL(ticketCode, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M'
    });

    // 6. Send email — await so we know the real result
    const mailResult = await sendTicketPassEmail({
      to: email,
      fullName,
      ticketCode,
      qrDataUrl,
      eventTitle: ev.title,
      dateLabel: ev.date_label,
      startTimeLabel: ev.start_time_label,
      endTimeLabel: ev.end_time_label,
      venue: ev.venue
    });
    console.log('[public-register] mail result:', JSON.stringify(mailResult));

    const warning = mailResult.sent
      ? null
      : `Ticket issued, but the confirmation email could not be sent (${mailResult.reason || 'unknown'}). Save the QR on screen or use Find Ticket later.`;

    return res.status(201).json({
      registration: {
        id: registrationId,
        full_name: fullName,
        email,
        mobile,
        ticket_code: ticketCode,
        status: 'REGISTERED',
        qr_data_url: qrDataUrl,
        event: {
          id: ev.id,
          title: ev.title,
          venue: ev.venue,
          date_label: ev.date_label,
          start_time_label: ev.start_time_label,
          end_time_label: ev.end_time_label
        }
      },
      email: mailResult,
      warning
    });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        error: 'This email is already registered for this event.',
        fieldErrors: { email: 'This email is already registered for this event.' }
      });
    }
    console.error('POST /api/events/:id/register error:', err);
    return res.status(500).json({ error: 'Registration failed. Please try again.' });
  } finally {
    if (conn) conn.release();
  }
});

/* -------------------------------------------------------------------------- */
/* Ticket lookup                                                              */
/* -------------------------------------------------------------------------- */

router.get('/tickets/lookup', async (req, res) => {
  try {
    const ticketCode = String(req.query.ticket_code || '').trim().toUpperCase();
    const contact = String(req.query.contact || '').trim().toLowerCase();

    if (!ticketCode || !contact) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    const [rows] = await pool.query(
      `SELECT
         r.id,
         r.full_name,
         r.email,
         r.mobile,
         r.ticket_code,
         r.status,
         r.created_at,
         r.checked_in_at,
         e.id AS event_id,
         e.title AS event_title,
         e.venue AS event_venue,
         e.event_date
       FROM registrations r
       JOIN events e ON e.id = r.event_id
       WHERE UPPER(r.ticket_code) = ?
         AND (LOWER(r.email) = ? OR r.mobile = ?)
       LIMIT 1`,
      [ticketCode, contact, contact]
    );

    if (!rows.length) {
      return res.status(404).json({ error: 'Ticket not found' });
    }

    const row = rows[0];
    const qrDataUrl = await QRCode.toDataURL(row.ticket_code, {
      width: 240,
      margin: 2,
      errorCorrectionLevel: 'M'
    });

    return res.json({
      ticket: {
        ticket_code: row.ticket_code,
        full_name: row.full_name,
        status: row.status,
        checked_in_at_label: formatDateTimeManila(row.checked_in_at),
        qr_data_url: qrDataUrl,
        event: {
          id: row.event_id,
          title: row.event_title,
          venue: row.event_venue,
          date_label: formatEventDate(row.event_date),
          start_time_label: formatTime12h(row.event_date),
          end_time_label: formatTime12h(row.event_date)
        }
      }
    });
  } catch (err) {
    console.error('GET /api/tickets/lookup error:', err);
    return res.status(500).json({ error: 'Ticket not found' });
  }
});

module.exports = router;