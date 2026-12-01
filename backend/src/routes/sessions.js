const express = require('express');
const router = express.Router();
const { protect, requireRole } = require('../middleware/auth');
const { startSession, endSession, getActiveSession, getLiveAttendance, getRecentEvents } = require('../controllers/sessionController');

router.use(protect, requireRole('teacher'));
router.post('/start', startSession);
router.put('/:sessionId/end', endSession);
router.get('/active', getActiveSession);
router.get('/recent-events', getRecentEvents);
router.get('/:sessionId/attendance', getLiveAttendance);

module.exports = router;
