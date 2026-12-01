const express = require('express');
const router = express.Router();
const { protect, requireRole } = require('../middleware/auth');
const { submissionLimiter } = require('../middleware/rateLimit');
const {
  verifyAttendance, getSessionTicket, submitEvent, getStudentAttendance, exportAttendance
} = require('../controllers/attendanceController');

router.post('/verify', protect, requireRole('student'), submissionLimiter, verifyAttendance);
router.get('/session-ticket', protect, requireRole('student'), getSessionTicket);
router.post('/events', protect, requireRole('student'), submissionLimiter, submitEvent);
router.get('/my', protect, getStudentAttendance);
router.get('/export', protect, exportAttendance);

module.exports = router;
