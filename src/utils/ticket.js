const crypto = require('crypto');

const TICKET_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function normalizePrefix(prefix = 'EVT') {
  const cleaned = String(prefix || 'EVT')
    .replace(/[^A-Za-z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4);

  return cleaned || 'EVT';
}

function generateTicketCode(prefix = 'EVT', length = 6) {
  const cleanPrefix = normalizePrefix(prefix);
  const codeLength = Number.isInteger(length) && length >= 4 && length <= 12 ? length : 6;

  let suffix = '';
  for (let i = 0; i < codeLength; i += 1) {
    const idx = crypto.randomInt(0, TICKET_CHARS.length);
    suffix += TICKET_CHARS[idx];
  }

  return `${cleanPrefix}-${suffix}`;
}

// Allow both `const { generateTicketCode } = require('./ticket')` and `const gen = require('./ticket')`
generateTicketCode.generateTicketCode = generateTicketCode;

module.exports = generateTicketCode;