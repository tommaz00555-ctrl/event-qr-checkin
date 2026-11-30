const express = require('express');
const path = require('path');
const session = require('express-session');
const pool = require('./config/db');
const attendeeRoutes = require('./routes/attendee');
const staffRoutes = require('./routes/staff');
const { requireStaffPage } = require('./middleware/auth');

const app = express();
const visitorViewsDir = path.join(__dirname, 'views', 'visitor');
const staffViewsDir = path.join(__dirname, 'views', 'staff');
const publicDir = path.join(__dirname, '..', 'public');

if (typeof attendeeRoutes !== 'function') {
  throw new TypeError('Expected ./routes/attendee to export an Express Router function.');
}
if (typeof staffRoutes !== 'function') {
  throw new TypeError('Expected ./routes/staff to export an Express Router function.');
}
if (typeof requireStaffPage !== 'function') {
  throw new TypeError('Expected ./middleware/auth to export requireStaffPage as a function.');
}

app.set('trust proxy', 1);

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(
  session({
    name: 'cubetech.staff.sid',
    secret: process.env.SESSION_SECRET || 'cubetech-level1-secret-change-me',
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production' && process.env.HTTPS === 'true',
      maxAge: 1000 * 60 * 60 * 8
    }
  })
);

app.use(express.static(publicDir));

// Health check
app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    return res.json({ status: 'ok', db: 'connected' });
  } catch (err) {
    console.error('GET /api/health error:', err);
    return res.status(500).json({ status: 'error', message: 'Database connection failed.' });
  }
});

// Separated API namespaces
app.use('/api', attendeeRoutes);
app.use('/api/staff', staffRoutes);

// --- Visitor / Public Pages ---
app.get('/', (req, res) =>
  res.sendFile(path.join(visitorViewsDir, 'events.html'))
);
app.get('/events/:id', (req, res) =>
  res.sendFile(path.join(visitorViewsDir, 'event-detail.html'))
);
app.get('/ticket', (req, res) =>
  res.sendFile(path.join(visitorViewsDir, 'ticket.html'))
);

// --- Staff Operations Pages ---
app.get('/staff', (req, res) => res.redirect('/staff/checkin'));
app.get('/staff/login', (req, res) =>
  res.sendFile(path.join(staffViewsDir, 'login.html'))
);
app.get('/staff/checkin', requireStaffPage, (req, res) =>
  res.sendFile(path.join(staffViewsDir, 'checkin.html'))
);
app.get('/staff/attendees', requireStaffPage, (req, res) =>
  res.sendFile(path.join(staffViewsDir, 'attendees.html'))
);
app.get('/staff/events', requireStaffPage, (req, res) =>
  res.sendFile(path.join(staffViewsDir, 'events.html'))
);

// JSON 404 for unknown /api routes
app.use('/api', (req, res) => {
  return res.status(404).json({ error: 'API endpoint not found.' });
});

// Keep unknown /staff/* routes inside the staff portal
app.use('/staff', (req, res) => {
  return res.redirect('/staff/checkin');
});

// Fallback to visitor events page for unknown public routes
app.use((req, res) => {
  return res.status(404).sendFile(path.join(visitorViewsDir, 'events.html'));
});

app.use('/staff', (req, res, next) => {
  res.set({
    'Cache-Control': 'no-store, no-cache, must-revalidate, private',
    Pragma: 'no-cache',
    Expires: '0'
  });
  next();
});

// Global error handler
app.use((err, req, res, next) => {
  console.error('Unhandled app error:', err);
  if (res.headersSent) {
    return next(err);
  }
  if (req.path.startsWith('/api')) {
    return res.status(500).json({ error: 'Internal server error.' });
  }
  if (req.path.startsWith('/staff')) {
    return res.status(500).sendFile(path.join(staffViewsDir, 'login.html'));
  }
  return res.status(500).sendFile(path.join(visitorViewsDir, 'events.html'));
});

module.exports = app;