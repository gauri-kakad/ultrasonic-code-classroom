const jwt = require('jsonwebtoken');
const User = require('../models/User');
const config = require('../utils/config');

const protect = async (req, res, next) => {
  const header = req.headers.authorization || '';
  if (!header.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Not authorized, no token' });
  }
  let decoded;
  try {
    decoded = jwt.verify(header.slice(7), config.jwtSecret);
  } catch {
    return res.status(401).json({ message: 'Not authorized, token failed' });
  }
  try {
    req.user = await User.findById(decoded.id).select('-password');
  } catch (err) {
    // A database hiccup must not look like a logout to the client.
    return res.status(503).json({ message: 'Service temporarily unavailable' });
  }
  if (!req.user) return res.status(401).json({ message: 'Not authorized, user no longer exists' });
  next();
};

const requireRole = (role) => (req, res, next) => {
  if (req.user && req.user.role === role) return next();
  return res.status(403).json({ message: 'Access denied: wrong role' });
};

module.exports = { protect, requireRole };
