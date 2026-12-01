const express = require('express');
const router = express.Router();
const { protect, requireRole } = require('../middleware/auth');
const rateLimit = require('express-rate-limit');
const { joinClass, myClasses } = require('../controllers/enrolmentController');

// Per signed-in student, so codes cannot be guessed quickly.
const joinLimiter = rateLimit({
  windowMs: 60000, max: 10, keyGenerator: (req) => String(req.user._id),
  standardHeaders: true, legacyHeaders: false,
  message: { message: 'Too many attempts. Please wait a minute.' },
});

router.use(protect, requireRole('student'));

router.get('/classes', myClasses);
router.post('/join', joinLimiter, joinClass);
router.get('/profile', (req, res) => res.json({ user: req.user }));

module.exports = router;