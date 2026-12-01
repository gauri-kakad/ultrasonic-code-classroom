const express = require('express');
const router = express.Router();
const { register, login, getMe } = require('../controllers/authController');
const { protect } = require('../middleware/auth');
const { authLimiter, authIpLimiter } = require('../middleware/rateLimit');

router.post('/register', authIpLimiter, authLimiter, register);
router.post('/login', authIpLimiter, authLimiter, login);
router.get('/me', protect, getMe);

module.exports = router;
