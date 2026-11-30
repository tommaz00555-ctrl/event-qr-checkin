const express = require('express');
const bcrypt = require('bcryptjs');
const QRCode = require('qrcode');
const pool = require('../config/db');
const { requireStaffApi } = require('../middleware/auth');
const { generateTicketCode } = require('../utils/ticket');
const { formatEventDate, formatTime12h, formatDateTimeManila, toSqlDateTimeManila } = require('../utils/time');
const { sendTicketPassEmail, sendCancellationEmail } = require('../utils/mailer');

const router = express.Router();

const MOBILE_PH_REGEX = /^09\d{9}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

router.post('/login', async (req, res) => {
  try {
    const username = String(req.body.username || '').trim();
    const password = String(req.body.password || '');

    if (!username || !password) {
      return res.status(400).json({ error: 'Username and password are required.' });
    }

    const [rows] = await pool.query(
      'SELECT id, name, username, password_hash, role FROM staff_users WHERE username = ? LIMIT 1',
      [username]
    );

    if (!rows.length) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    const user = rows[0];
    const valid = await bcrypt.compare(password, user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid username or password.' });
    }

    req.session.staffUser = {
      id: user.id,
      name: user.name,
      username: user.username,
      role: user.role
    };

    return res.json({ user: req.session.staffUser });
  } catch (err) {
    console.error('POST /api/staff/login error:', err);
    return res.status(500).json({ error: 'Sign-in failed.' });
  }
});

router.get('/me', (req, res) => {
  if (!req.session || !req.session.staffUser) {
    return res.json({ authenticated: false, user: null });
  }
  return res.json({
    authenticated: true,
    user: req.session.staffUser
  });
});

router.get('/session', (req, res) => {
  if (!req.session || !req.session.staffUser) {
    return res.status(401).json({ authenticated: false });
  }
  return res.json({ authenticated: true, user: req.session.staffUser });
});

router.post('/logout', (req, res) => {
  if (req.session) {
    req.session.destroy(() => {
      res.clearCookie('cubetech.staff.sid');
      res.clearCookie('connect.sid');
      res.json({ ok: true });
    });
  } else {
    res.json({ ok: true });
  }
});

router.patch('/registrations/:id/checkin', requireStaffApi, async (req, res) => {
  try {
    const regId = Number(req.params.id);
    const checkedIn = Boolean(req.body.checked_in);

    if (!Number.isInteger(regId) || regId <= 0) {
      return res.status(400).json({ error: 'Invalid registration ID.' });
    }

    const [rows] = await pool.query(
      'SELECT id, status, checked_in_at FROM registrations WHERE id = ? LIMIT 1',
      [regId]
    );

    if (!rows.length) {
      return res.status(404).json({ error: 'Registration not found.' });
    }

    if (checkedIn) {
      const sqlNow = toSqlDateTimeManila(new Date());
      const staffId = req.session.staffUser?.id || null;
      await pool.query(
        `UPDATE registrations
         SET status = 'Checked in',
             checked_in_at = COALESCE(checked_in_at, ?),
             checked_in_by = COALESCE(checked_in_by, ?)
         WHERE id = ?`,
        [sqlNow, staffId, regId]
      );
    } else {
      await pool.query(
        `UPDATE registrations
         SET status = 'Confirmed',
             checked_in_at = NULL,
             checked_in_by = NULL
         WHERE id = ?`,
        [regId]
      );
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error('PATCH /api/staff/registrations/:id/checkin error:', err);
    return res.status(500).json({ error: 'Failed to update check-in status.' });
  }
});

router.patch('/registrations/:id/cancel', requireStaffApi, async (req, res) => {
  try {
    const regId = Number(req.params.id);
    if (!Number.isInteger(regId) || regId <= 0) {
      return res.status(400).json({ error: 'Invalid registration ID.' });
    }

    const [rows] = await pool.query(
      `SELECT
         r.id,
         r.full_name,
         r.email,
         r.ticket_code,
         r.status,
         e.title AS event_title
       FROM registrations r
       JOIN events e ON e.id = r.event_id
       WHERE r.id = ?
       LIMIT 1`,
      [regId]
    );

    if (!rows.length) {
      return res.status(404).json({ error: 'Registration not found.' });
    }

    const reg = rows[0];

    await pool.query(
      `UPDATE registrations
       SET status = 'Cancelled',
           checked_in_at = NULL,
           checked_in_by = NULL
       WHERE id = ?`,
      [regId]
    );

    if (reg.status !== 'Cancelled') {
      sendCancellationEmail({
        to: reg.email,
        fullName: reg.full_name,
        ticketCode: reg.ticket_code,
        eventTitle: reg.event_title
      }).catch((mailErr) => {
        console.error('Failed to send cancellation email:', mailErr);
      });
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error('PATCH /api/staff/registrations/:id/cancel error:', err);
    return res.status(500).json({ error: 'Failed to cancel registration.' });
  }
});

router.get('/events', requireStaffApi, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT
         e.id,
         e.title,
         e.description,
         e.venue,
         e.starts_at,
         e.ends_at,
         e.capacity,
         e.status,
         COUNT(CASE WHEN r.status IN ('Confirmed', 'Checked in') THEN 1 END) AS registered_count
       FROM events e
       LEFT JOIN registrations r ON r.event_id = e.id
       GROUP BY e.id, e.title, e.description, e.venue, e.starts_at, e.ends_at, e.capacity, e.status
       ORDER BY e.starts_at DESC`
    );

    const events = rows.map((ev) => ({
      ...ev,
      registered_count: Number(ev.registered_count || 0),
      date_label: formatEventDate(ev.starts_at),
      start_time_label: formatTime12h(ev.starts_at),
      end_time_label: formatTime12h(ev.ends_at)
    }));

    return res.json({ events });
  } catch (err) {
    console.error('GET /api/staff/events error:', err);
    return res.status(500).json({ error: 'Failed to load staff events.' });
  }
});

router.post('/events', requireStaffApi, async (req, res) => {
  try {
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const venue = String(req.body.venue || '').trim();
    const startsAtRaw = String(req.body.starts_at || '').trim();
    const endsAtRaw = String(req.body.ends_at || '').trim();
    const capacity = Number(req.body.capacity);

    if (!title || !venue || !startsAtRaw || !endsAtRaw) {
      return res.status(400).json({ error: 'Title, venue, start time, and end time are required.' });
    }
    if (!Number.isInteger(capacity) || capacity <= 0) {
      return res.status(400).json({ error: 'Capacity must be a positive whole number.' });
    }

    const startsAtSql = toSqlDateTimeManila(startsAtRaw);
    const endsAtSql = toSqlDateTimeManila(endsAtRaw);
    if (!startsAtSql || !endsAtSql) {
      return res.status(400).json({ error: 'Invalid start or end date/time.' });
    }
    if (endsAtSql <= startsAtSql) {
      return res.status(400).json({ error: 'End time must be after start time.' });
    }

    const [result] = await pool.query(
      `INSERT INTO events (title, description, venue, starts_at, ends_at, capacity, status)
       VALUES (?, ?, ?, ?, ?, ?, 'Published')`,
      [title, description || null, venue, startsAtSql, endsAtSql, capacity]
    );

    return res.status(201).json({ ok: true, id: result.insertId });
  } catch (err) {
    console.error('POST /api/staff/events error:', err);
    return res.status(500).json({ error: 'Failed to create event.' });
  }
});

router.put('/events/:id', requireStaffApi, async (req, res) => {
  try {
    const eventId = Number(req.params.id);
    const title = String(req.body.title || '').trim();
    const description = String(req.body.description || '').trim();
    const venue = String(req.body.venue || '').trim();
    const startsAtRaw = String(req.body.starts_at || '').trim();
    const endsAtRaw = String(req.body.ends_at || '').trim();
    const capacity = Number(req.body.capacity);

    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }
    if (!title || !venue || !startsAtRaw || !endsAtRaw) {
      return res.status(400).json({ error: 'Title, venue, start time, and end time are required.' });
    }
    if (!Number.isInteger(capacity) || capacity <= 0) {
      return res.status(400).json({ error: 'Capacity must be a positive whole number.' });
    }

    const startsAtSql = toSqlDateTimeManila(startsAtRaw);
    const endsAtSql = toSqlDateTimeManila(endsAtRaw);
    if (!startsAtSql || !endsAtSql) {
      return res.status(400).json({ error: 'Invalid start or end date/time.' });
    }
    if (endsAtSql <= startsAtSql) {
      return res.status(400).json({ error: 'End time must be after start time.' });
    }

    const [[counts]] = await pool.query(
      `SELECT COUNT(CASE WHEN status IN ('Confirmed', 'Checked in') THEN 1 END) AS active_count
       FROM registrations
       WHERE event_id = ?`,
      [eventId]
    );
    const activeCount = Number(counts?.active_count || 0);
    if (capacity < activeCount) {
      return res.status(400).json({
        error: `Capacity cannot be lower than current active registrations (${activeCount}).`
      });
    }

    const [result] = await pool.query(
      `UPDATE events
       SET title = ?, description = ?, venue = ?, starts_at = ?, ends_at = ?, capacity = ?
       WHERE id = ?`,
      [title, description || null, venue, startsAtSql, endsAtSql, capacity, eventId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error('PUT /api/staff/events/:id error:', err);
    return res.status(500).json({ error: 'Failed to update event.' });
  }
});

router.patch('/events/:id/status', requireStaffApi, async (req, res) => {
  try {
    const eventId = Number(req.params.id);
    const status = String(req.body.status || '').trim();

    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }
    if (!['Published', 'Closed'].includes(status)) {
      return res.status(400).json({ error: 'Status must be Published or Closed.' });
    }

    const [result] = await pool.query(
      'UPDATE events SET status = ? WHERE id = ?',
      [status, eventId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error('PATCH /api/staff/events/:id/status error:', err);
    return res.status(500).json({ error: 'Failed to update event status.' });
  }
});

router.post('/walkin', requireStaffApi, async (req, res) => {
  try {
    const eventId = Number(req.body.event_id);
    const fullName = String(req.body.full_name || '').trim();
    const email = String(req.body.email || '').trim().toLowerCase();
    const mobile = String(req.body.mobile || '').trim();
    const immediateCheckIn = req.body.immediate_checkin !== false;

    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Please select a valid event.' });
    }

    const fieldErrors = {};
    if (!fullName) fieldErrors.full_name = 'Full name is required.';
    if (!email) {
      fieldErrors.email = 'Email is required.';
    } else if (!EMAIL_REGEX.test(email)) {
      fieldErrors.email = 'Please enter a valid email address.';
    }
    if (!mobile) {
      fieldErrors.mobile = 'Mobile number is required.';
    } else if (!MOBILE_PH_REGEX.test(mobile)) {
      fieldErrors.mobile = 'Mobile must be 11 digits starting with 09 (e.g., 09171234567).';
    }

    if (Object.keys(fieldErrors).length > 0) {
      return res.status(400).json({
        error: 'Please check the walk-in attendee details.',
        fieldErrors
      });
    }

    const [evRows] = await pool.query(
      `SELECT
         e.id,
         e.title,
         e.venue,
         e.starts_at,
         e.ends_at,
         e.capacity,
         e.status,
         COUNT(CASE WHEN r.status IN ('Confirmed', 'Checked in') THEN 1 END) AS active_count
       FROM events e
       LEFT JOIN registrations r ON r.event_id = e.id
       WHERE e.id = ?
       GROUP BY e.id, e.title, e.venue, e.starts_at, e.ends_at, e.capacity, e.status`,
      [eventId]
    );

    if (!evRows.length) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    const ev = evRows[0];
    const activeCount = Number(ev.active_count || 0);
    if (activeCount >= Number(ev.capacity)) {
      return res.status(409).json({ error: 'Event is already at full capacity.' });
    }

    const [existing] = await pool.query(
      `SELECT id, status FROM registrations
       WHERE event_id = ? AND LOWER(email) = ?
       LIMIT 1`,
      [eventId, email]
    );

    if (existing.length > 0 && existing[0].status !== 'Cancelled') {
      return res.status(409).json({
        error: 'This email is already registered for this event.'
      });
    }

    const prefix = ev.title
      .split(/\s+/)
      .map((w) => w[0] || '')
      .join('');

    let ticketCode = '';
    for (let attempt = 0; attempt < 10; attempt += 1) {
      const candidate = generateTicketCode(prefix);
      const [dup] = await pool.query(
        'SELECT id FROM registrations WHERE ticket_code = ? LIMIT 1',
        [candidate]
      );
      if (dup.length === 0) {
        ticketCode = candidate;
        break;
      }
    }

    if (!ticketCode) {
      return res.status(500).json({ error: 'Could not generate a unique ticket code.' });
    }

    const status = immediateCheckIn ? 'Checked in' : 'Confirmed';
    const sqlNow = toSqlDateTimeManila(new Date());
    const checkedInAtVal = immediateCheckIn ? sqlNow : null;
    const checkedInByVal = immediateCheckIn ? (req.session.staffUser?.id || null) : null;

    await pool.query(
      `INSERT INTO registrations (event_id, full_name, email, mobile, ticket_code, status, checked_in_at, checked_in_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [eventId, fullName, email, mobile, ticketCode, status, checkedInAtVal, checkedInByVal]
    );

    const qrDataUrl = await QRCode.toDataURL(ticketCode, {
      width: 220,
      margin: 2,
      errorCorrectionLevel: 'M'
    });

    sendTicketPassEmail({
      to: email,
      fullName,
      ticketCode,
      qrDataUrl,
      eventTitle: ev.title,
      dateLabel: formatEventDate(ev.starts_at),
      startTimeLabel: formatTime12h(ev.starts_at),
      endTimeLabel: formatTime12h(ev.ends_at),
      venue: ev.venue
    }).catch((mailErr) => {
      console.error('Failed to send walk-in email:', mailErr);
    });

    return res.status(201).json({
      ok: true,
      ticket_code: ticketCode,
      full_name: fullName,
      status,
      qr_data_url: qrDataUrl
    });
  } catch (err) {
    if (err && err.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({ error: 'This email is already registered for this event.' });
    }
    console.error('POST /api/staff/walkin error:', err);
    return res.status(500).json({ error: 'Walk-in registration failed.' });
  }
});

router.post('/checkin', requireStaffApi, async (req, res) => {
  try {
    const eventId = Number(req.body.event_id);
    const ticketCode = String(req.body.ticket_code || '').trim().toUpperCase();

    if (!Number.isInteger(eventId) || eventId <= 0 || !ticketCode) {
      return res.json({
        result_type: 'invalid',
        badge: 'Invalid ticket',
        message: 'Invalid ticket — please select an event and enter a ticket code.'
      });
    }

    const [rows] = await pool.query(
      `SELECT id, event_id, full_name, ticket_code, status, checked_in_at
       FROM registrations
       WHERE UPPER(ticket_code) = ?
       LIMIT 1`,
      [ticketCode]
    );

    if (!rows.length) {
      return res.json({
        result_type: 'invalid',
        badge: 'Invalid ticket',
        message: `Invalid ticket — code "${ticketCode}" does not exist.`
      });
    }

    const reg = rows[0];
    if (Number(reg.event_id) !== eventId) {
      return res.json({
        result_type: 'invalid',
        badge: 'Invalid ticket',
        message: `Invalid ticket — "${reg.ticket_code}" belongs to a different event.`
      });
    }

    if (reg.status === 'Checked in') {
      return res.json({
        result_type: 'already',
        badge: 'Already checked in',
        attendee_name: reg.full_name,
        ticket_code: reg.ticket_code,
        checked_in_at_label: formatDateTimeManila(reg.checked_in_at),
        message: `Already checked in — ${reg.full_name} was first checked in at ${formatDateTimeManila(reg.checked_in_at)}.`
      });
    }

    if (reg.status !== 'Confirmed') {
      return res.json({
        result_type: 'invalid',
        badge: 'Invalid ticket',
        message: `Invalid ticket — status is "${reg.status}".`
      });
    }

    const sqlNow = toSqlDateTimeManila(new Date());
    const staffId = req.session.staffUser.id;

    await pool.query(
      `UPDATE registrations
       SET status = 'Checked in', checked_in_at = ?, checked_in_by = ?
       WHERE id = ?`,
      [sqlNow, staffId, reg.id]
    );

    return res.json({
      result_type: 'checked_in',
      badge: 'Checked in',
      attendee_name: reg.full_name,
      ticket_code: reg.ticket_code,
      checked_in_at_label: formatDateTimeManila(sqlNow),
      message: `Checked in — ${reg.full_name} (${reg.ticket_code}).`
    });
  } catch (err) {
    console.error('POST /api/staff/checkin error:', err);
    return res.status(500).json({ error: 'Check-in failed.' });
  }
});

router.get('/events/:id/attendees', requireStaffApi, async (req, res) => {
  try {
    const eventId = Number(req.params.id);
    const search = String(req.query.q || '').trim().toLowerCase();

    if (!Number.isInteger(eventId) || eventId <= 0) {
      return res.status(400).json({ error: 'Invalid event ID.' });
    }

    const [eventRows] = await pool.query(
      'SELECT id, title, capacity, venue, starts_at, ends_at FROM events WHERE id = ? LIMIT 1',
      [eventId]
    );

    if (!eventRows.length) {
      return res.status(404).json({ error: 'Event not found.' });
    }

    const [allRegs] = await pool.query(
      `SELECT id, full_name, email, mobile, ticket_code, status, registered_at, checked_in_at
       FROM registrations
       WHERE event_id = ?
       ORDER BY registered_at DESC`,
      [eventId]
    );

    const registeredCount = allRegs.filter(
      (r) => r.status === 'Confirmed' || r.status === 'Checked in'
    ).length;
    const checkedInCount = allRegs.filter((r) => r.status === 'Checked in').length;

    const filtered = search
      ? allRegs.filter(
          (r) =>
            r.full_name.toLowerCase().includes(search) ||
            r.ticket_code.toLowerCase().includes(search)
        )
      : allRegs;

    const attendees = filtered.map((r) => ({
      id: r.id,
      full_name: r.full_name,
      email: r.email,
      mobile: r.mobile,
      ticket_code: r.ticket_code,
      status: r.status,
      checked_in: r.status === 'Checked in',
      registered_at_label: formatDateTimeManila(r.registered_at),
      checked_in_at_label: formatDateTimeManila(r.checked_in_at)
    }));

    return res.json({
      event: {
        id: eventRows[0].id,
        title: eventRows[0].title,
        capacity: Number(eventRows[0].capacity),
        registered_count: registeredCount,
        checked_in_count: checkedInCount
      },
      attendees
    });
  } catch (err) {
    console.error('GET /api/staff/events/:id/attendees error:', err);
    return res.status(500).json({ error: 'Failed to load attendees.' });
  }
});

module.exports = router;