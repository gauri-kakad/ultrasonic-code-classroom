const { v4: uuidv4 } = require('uuid');
const Session = require('../models/Session');
const Attendance = require('../models/Attendance');
const AttendanceEvent = require('../models/AttendanceEvent');
const SessionParticipant = require('../models/SessionParticipant');
const Student = require('../models/Student');
const { generateSchedule } = require('../utils/tokenGenerator');
const { normaliseTransmitter } = require('../utils/profiles');
const { roundsOf, endsAtOf, isLive, roundAt } = require('../utils/rounds');
const { getIO, emitNewSession } = require('../sockets/socketManager');

/** Session as the owning teacher sees it, with "current round" fields filled in. */
function teacherView(session) {
  const doc = session.toObject ? session.toObject() : { ...session };
  const round = roundAt(session, Date.now());
  return {
    ...doc,
    rounds: roundsOf(session).map(r => ({
      index: r.index, frequency: r.frequency, correctId: r.correctId, startsAt: r.startsAt, expiresAt: r.expiresAt,
    })),
    endsAt: endsAtOf(session),
    tokenFrequency: round.frequency,
    expiresAt: round.expiresAt,
    pattern: { options: doc.pattern.options, correctId: round.correctId },
  };
}

function announceEnd(sessionId) {
  const io = getIO();
  if (io) io.to(`session:${sessionId}`).emit('session:ended', { sessionId });
}

exports.startSession = async (req, res) => {
  try {
    const { class: cls, subject } = req.body;
    if (!cls || !subject) return res.status(400).json({ message: 'Class and subject are required' });

    const transmitter = normaliseTransmitter(req.body.transmitter);
    const sessionId = uuidv4();
    const startedAt = new Date();
    const { token, options, rounds, endsAt } = generateSchedule({
      startedAt, freqMin: transmitter.profile.freqMin, freqMax: transmitter.profile.freqMax,
    });

    // End any existing active sessions for this teacher
    const previous = await Session.find({ teacherId: req.user._id, isActive: true });
    await Session.updateMany(
      { teacherId: req.user._id, isActive: true },
      { isActive: false, endedAt: startedAt }
    );
    previous.forEach(s => announceEnd(s.sessionId));

    const session = await Session.create({
      sessionId, teacherId: req.user._id, class: cls, subject, token,
      tokenFrequency: rounds[0].frequency,
      pattern: { options, correctId: rounds[0].correctId },
      rounds, endsAt, transmitter, startedAt,
      expiresAt: rounds[0].expiresAt, isActive: true
    });

    // Students only learn that a session exists. Frequency and answer stay private.
    emitNewSession({ sessionId, class: cls, subject, teacherId: req.user._id.toString() });

    const view = teacherView(session);
    res.status(201).json({
      session: view, sessionId, tokenFrequency: view.tokenFrequency, pattern: view.pattern,
      expiresAt: view.expiresAt, serverTime: Date.now()
    });
  } catch (error) {
    console.error('startSession error:', error);
    res.status(500).json({ message: 'Could not start the session. Please try again.' });
  }
};

exports.endSession = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = await Session.findOne({ sessionId, teacherId: req.user._id });
    if (!session) return res.status(404).json({ message: 'Session not found' });

    // Safe to repeat: the first end time is the one that counts.
    if (session.isActive) {
      session.isActive = false;
      session.endedAt = new Date(Math.min(Date.now(), endsAtOf(session).getTime()));
      await session.save();
      announceEnd(sessionId);
    }
    res.json({ message: 'Session ended', session });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getActiveSession = async (req, res) => {
  try {
    const session = await Session.findOne({ teacherId: req.user._id, isActive: true });
    if (session && !isLive(session)) {
      session.isActive = false;
      session.endedAt = endsAtOf(session);
      await session.save();
      announceEnd(session.sessionId);
      return res.json({ session: null, serverTime: Date.now() });
    }
    res.json({ session: session ? teacherView(session) : null, serverTime: Date.now() });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.getLiveAttendance = async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = await Session.findOne({ sessionId, teacherId: req.user._id });
    if (!session) return res.status(404).json({ message: 'Session not found' });

    const [attendance, students, participants, rejected] = await Promise.all([
      Attendance.find({ sessionId }),
      Student.find({ teacherId: session.teacherId, class: session.class }),
      SessionParticipant.find({ sessionId }),
      AttendanceEvent.find({ sessionId, status: 'rejected' }),
    ]);

    const present = new Map(attendance.map(a => [String(a.studentDbId), a]));
    const joined = new Set(participants.map(p => String(p.studentDbId)));
    const refused = new Map(rejected.map(e => [String(e.studentDbId), e]));

    const list = students.map(s => {
      const id = String(s._id);
      const record = present.get(id);
      // "awaiting": the phone collected the session but nothing has arrived yet.
      const syncState = record ? 'confirmed' : refused.has(id) ? 'rejected' : joined.has(id) ? 'awaiting' : 'none';
      return {
        studentId: s._id,
        name: s.name,
        rollNumber: s.rollNumber,
        class: s.class,
        status: record ? 'present' : 'absent',
        syncState,
        rejectCode: syncState === 'rejected' ? refused.get(id).code : undefined,
        capturedOffline: Boolean(record?.capturedOffline),
        markedAt: record?.markedAt
      };
    });

    const count = (state) => list.filter(s => s.syncState === state).length;
    res.json({
      list, session: teacherView(session), serverTime: Date.now(),
      presentCount: count('confirmed'), totalCount: students.length,
      awaitingCount: count('awaiting'), rejectedCount: count('rejected')
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

/** Latest results across sessions, so late syncs are visible after a class ends. */
exports.getRecentEvents = async (req, res) => {
  try {
    const records = await Attendance.find({ teacherId: req.user._id })
      .sort({ syncedAt: -1, markedAt: -1 }).limit(15)
      .populate('studentDbId', 'name rollNumber');
    res.json({
      events: records.map(r => ({
        id: r._id,
        name: r.studentDbId?.name || 'Unknown student',
        rollNumber: r.studentDbId?.rollNumber,
        subject: r.subject,
        class: r.class,
        markedAt: r.markedAt,
        receivedAt: r.syncedAt || r.markedAt,
        capturedOffline: Boolean(r.capturedOffline)
      }))
    });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
