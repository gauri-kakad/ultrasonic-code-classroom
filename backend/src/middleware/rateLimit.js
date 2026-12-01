// A whole classroom often shares one public IP, so signed-in requests are
// limited per user rather than per address.
const jwt = require('jsonwebtoken');
const rateLimit = require('express-rate-limit');
const config = require('../utils/config');

function userOrIp(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) {
    try { return 'u:' + jwt.verify(header.slice(7), config.jwtSecret).id; } catch { /* fall through */ }
  }
  return 'ip:' + req.ip;
}

const make = (windowMs, max, keyGenerator, message) => rateLimit({
  windowMs, max, keyGenerator,
  standardHeaders: true, legacyHeaders: false,
  message: { message },
});

module.exports = {
  globalLimiter: make(15 * 60000, 2000, userOrIp, 'Too many requests, please try again later.'),
  // Per account being signed in to, plus a generous cap per address.
  authLimiter: make(15 * 60000, 20,
    (req) => `${req.ip}|${String(req.body?.email || '').toLowerCase().trim()}`,
    'Too many login attempts, please try again in 15 minutes.'),
  authIpLimiter: make(15 * 60000, 300, (req) => req.ip, 'Too many login attempts from this network.'),
  submissionLimiter: make(60000, 30, userOrIp, 'Too many verification attempts. Please wait a minute.'),
};
