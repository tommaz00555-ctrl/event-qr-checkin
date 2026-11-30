USE event_qr_checkin;

-- Demo staff account
-- Username: admin
-- Password: StaffPass123!
INSERT INTO staff_users (username, password_hash, full_name, role, is_active)
VALUES (
  'admin',
  '$2b$10$EixZaYVK1fsbw1ZfbX3OXePaWxn96p36WQoeG6Lruj3vjPGga31lW',
  'CubeTech Event Admin',
  'ADMIN',
  1
)
ON DUPLICATE KEY UPDATE
  full_name = VALUES(full_name),
  role = VALUES(role),
  is_active = VALUES(is_active);

-- Sample events (Asia/Manila local schedule)
INSERT INTO events (id, title, description, venue, event_date, capacity, status)
VALUES
  (
    1,
    'Cebu Tech & Developer Mixer',
    'Evening networking, lightning talks, and live QR check-in demo for local builders and students.',
    'IT Park, Cebu City',
    '2026-12-05 18:00:00',
    50,
    'PUBLISHED'
  ),
  (
    2,
    'Full-Capacity Cloud & Security Workshop',
    'Hands-on workshop seeded at full capacity to verify full-event state and registration blocking.',
    'Mandaue Business Hub, Mandaue City',
    '2026-12-08 13:30:00',
    2,
    'PUBLISHED'
  ),
  (
    3,
    'Closed Pre-Event Briefing',
    'Sample closed event for testing staff event status toggles and open-event filtering.',
    'Cebu City',
    '2026-12-12 09:00:00',
    30,
    'CLOSED'
  )
ON DUPLICATE KEY UPDATE
  title = VALUES(title),
  description = VALUES(description),
  venue = VALUES(venue),
  event_date = VALUES(event_date),
  capacity = VALUES(capacity),
  status = VALUES(status);

-- Sample registrations (fills Event 2 to capacity=2 so it shows as Full)
INSERT INTO registrations (event_id, ticket_code, full_name, email, mobile, source, status, checked_in_at)
VALUES
  (1, 'CUBE-EVT1-1001', 'Juan Dela Cruz', 'juan.delacruz@example.com', '09171234567', 'ONLINE', 'REGISTERED', NULL),
  (1, 'CUBE-EVT1-1002', 'Maria Santos', 'maria.santos@example.com', '09182345678', 'WALK_IN', 'CHECKED_IN', '2026-12-05 17:45:00'),
  (2, 'CUBE-EVT2-2001', 'Carlos Reyes', 'carlos.reyes@example.com', '09193456789', 'ONLINE', 'REGISTERED', NULL),
  (2, 'CUBE-EVT2-2002', 'Angela Mendoza', 'angela.mendoza@example.com', '09204567890', 'ONLINE', 'REGISTERED', NULL)
ON DUPLICATE KEY UPDATE
  full_name = VALUES(full_name),
  mobile = VALUES(mobile),
  source = VALUES(source),
  status = VALUES(status),
  checked_in_at = VALUES(checked_in_at);
