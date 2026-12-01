const crypto = require('crypto');
const Session = require('../models/Session');
const Attendance = require('../models/Attendance');
const AttendanceEvent = require('../models/AttendanceEvent');
const Student = require('../models/Student');
const User = require('../models/User');
const { submitAttendance, ensureParticipant } = require('../services/attendanceService');
const { emitAttendanceRejected } = require('../sockets/socketManager');
const { issueTicket, readTicket, canonicalEvent, signatureMatches } = require('../utils/ticket');
const { detectionParams } = require('../utils/profiles');
const { endsAtOf, stoppedAtMs, isLive } = require('../utils/rounds');
const config = require('../utils/config');

const EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PROCESSING_STALE_MS = 30000;

// The roll number saved on the account always wins. A typed one is only used
// for accounts that were registered without a roll number.
const rollNumberFor = (user, supplied) => String(user.rollNumber || supplied || '').trim();

async function rememberRollNumber(user, rollNumber) {
  if (!user.rollNumber) await User.updateOne({ _id: user._id }, { rollNumber });
}

/** Live (online) verification. Same request shape as before. */
exports.verifyAttendance = async (req, res) => {
  try {
    const { sessionId, detectedFrequency, selectedOptionId, rollNumber } = req.body;

    const session = await Session.findOne({ sessionId: String(sessionId || ''), isActive: true });
    if (!session || !isLive(session)) return res.status(404).json({ message: 'Session not found or already ended' });

    const rn = rollNumberFor(req.user, rollNumber);
    const student = await Student.findOne({ rollNumber: rn, teacherId: session.teacherId });
    if (!student) {
      return res.status(404).json({ message: `Student with roll number "${rn}" not found. Contact your teacher.` });
    }

    const now = Date.now();
    const result = await submitAttendance({
      session, user: req.user, student, detectedFrequency, selectedOptionId,
      detectedAt: now, selectedAt: now, capturedOffline: false,
    });

    if (result.code === 'ALREADY_MARKED') {
      return res.status(400).json({ message: result.message, code: result.code });
    }
    if (result.status !== 'confirmed') {
      return res.status(400).json({ message: result.message, code: result.code, retryAllowed: result.retryAllowed });
    }
    await rememberRollNumber(req.user, rn);
    res.json({
      message: result.message,
      attendance: { subject: session.subject, class: session.class, markedAt: result.attendance.markedAt }
    });
  } catch (error) {
    console.error('verifyAttendance error:', error);
    res.status(500).json({ message: 'Verification failed. Please try again.' });
  }
};

/** Verification material for the sessions this student can currently attend. */
exports.getSessionTicket = async (req, res) => {
  try {
    const rn = rollNumberFor(req.user, req.query.rollNumber);
    const records = rn ? await Student.find({ rollNumber: rn }) : [];
    const sessions = [];

    for (const student of records) {
      const found = await Session.find({ teacherId: student.teacherId, class: student.class, isActive: true })
        .sort({ startedAt: -1 }).limit(1);
      const session = found[0];
      if (!session || !isLive(session)) continue;

      await ensureParticipant({ session, userId: req.user._id, studentDbId: student._id });
      const syncUntil = endsAtOf(session).getTime() + config.syncWindowHours * 3600000;
      const { ticket, eventKey } = issueTicket({
        userId: req.user._id, studentDbId: student._id, session, syncUntilMs: syncUntil,
      });
      const marked = await Attendance.findOne({ sessionId: session.sessionId, studentDbId: student._id });

      // Deliberately no frequency and no correct answer in this response.
      sessions.push({
        sessionId: session.sessionId,
        class: session.class,
        subject: session.subject,
        startedAt: session.startedAt,
        endsAt: endsAtOf(session),
        syncUntil: new Date(syncUntil),
        options: session.pattern.options.map(o => ({ id: o.id, label: o.label, icon: o.icon, color: o.color })),
        detection: detectionParams(session.transmitter),
        alreadyMarked: Boolean(marked),
        ticket,
        eventKey,
      });
    }

    res.set('Cache-Control', 'no-store');
    res.json({ serverTime: Date.now(), rollNumber: rn, enrolled: records.length > 0, sessions });
  } catch (error) {
    console.error('getSessionTicket error:', error);
    res.status(500).json({ message: 'Could not prepare the session. Please try again.' });
  }
};

/**
 * Idempotent submission of an attendance event recorded on the phone.
 * A final outcome is always HTTP 200 with status "confirmed" or "rejected";
 * anything else tells the phone to keep the record and retry.
 */
exports.submitEvent = async (req, res) => {
  const body = req.body || {};
  const eventId = String(body.eventId || '');
  const answer = (result) => res.json({
    eventId,
    status: result.status,
    code: result.code,
    message: result.message,
    retryAllowed: Boolean(result.retryAllowed),
  });
  const refuse = (code, message) => answer({ status: 'rejected', code, message });

  try {
    if (!EVENT_ID.test(eventId)) return refuse('INVALID_DATA', 'The attendance record is incomplete or invalid.');

    let ticket;
    try {
      ticket = readTicket(String(body.ticket || ''));
    } catch (err) {
      return err.name === 'TokenExpiredError'
        ? refuse('SYNC_WINDOW_EXPIRED', 'This record reached the server too late to be accepted.')
        : refuse('INVALID_TICKET', 'The saved session proof is not valid.');
    }
    if (ticket.uid !== String(req.user._id)) return refuse('WRONG_ACCOUNT', 'This record belongs to a different account.');
    if (ticket.sid !== body.sessionId) return refuse('INVALID_TICKET', 'The saved session proof is for another session.');
    if (!signatureMatches(ticket.jti, body, body.signature)) {
      return refuse('TAMPERED', 'The saved record was changed after it was created.');
    }

    const payloadHash = crypto.createHash('sha256').update(canonicalEvent(body)).digest('hex');

    // Claim the event ID before doing anything else.
    try {
      await AttendanceEvent.create({
        eventId, userId: req.user._id, sessionId: ticket.sid, studentDbId: ticket.sdb, payloadHash,
        status: 'processing', receivedAt: new Date(), claimedAt: new Date(),
      });
    } catch (err) {
      if (err.code !== 11000) throw err;
      const prior = await AttendanceEvent.findOne({ eventId });
      if (!prior || String(prior.userId) !== String(req.user._id) || prior.payloadHash !== payloadHash) {
        return refuse('EVENT_CONFLICT', 'This record ID was already used for different data.');
      }
      if (prior.status !== 'processing') return answer(prior);
      const reclaimed = await AttendanceEvent.findOneAndUpdate(
        { eventId, status: 'processing', claimedAt: { $lt: new Date(Date.now() - PROCESSING_STALE_MS) } },
        { claimedAt: new Date() },
        { new: true }
      );
      if (!reclaimed) return res.status(409).json({ message: 'Still processing, retry shortly.' });
    }

    try {
      const session = await Session.findOne({ sessionId: ticket.sid });
      const student = await Student.findById(ticket.sdb);
      let result;
      if (!session) {
        result = { status: 'rejected', code: 'SESSION_NOT_FOUND', message: 'This attendance session no longer exists.' };
      } else if (!student || String(student.teacherId) !== String(session.teacherId)) {
        result = { status: 'rejected', code: 'NOT_ENROLLED', message: 'Your student record was not found. Contact your teacher.' };
      } else if (Date.now() > stoppedAtMs(session) + config.syncWindowHours * 3600000) {
        result = { status: 'rejected', code: 'SYNC_WINDOW_EXPIRED', message: 'This record reached the server too late to be accepted.' };
      } else {
        result = await submitAttendance({
          session, user: req.user, student,
          detectedFrequency: body.detectedFrequency,
          selectedOptionId: body.selectedOptionId,
          detectedAt: Number(body.detectedAt),
          selectedAt: Number(body.selectedAt),
          notBefore: ticket.iat * 1000,
          eventId,
          capturedOffline: Boolean(body.capturedOffline),
        });
        if (result.status === 'confirmed') await rememberRollNumber(req.user, student.rollNumber);
      }

      await AttendanceEvent.updateOne({ eventId }, {
        status: result.status, code: result.code, message: result.message,
        teacherId: session?.teacherId,
        detectedAt: Number.isFinite(Number(body.detectedAt)) ? new Date(Number(body.detectedAt)) : undefined,
        capturedOffline: Boolean(body.capturedOffline),
      });
      if (result.status === 'rejected' && session) {
        emitAttendanceRejected(String(session.teacherId), {
          sessionId: session.sessionId, rollNumber: student?.rollNumber, name: student?.name, code: result.code,
        });
      }
      return answer(result);
    } catch (err) {
      // Release the claim so the phone's retry is processed from scratch.
      await AttendanceEvent.deleteOne({ eventId, status: 'processing' }).catch(() => {});
      throw err;
    }
  } catch (error) {
    console.error('submitEvent error:', error);
    res.status(500).json({ message: 'Server error. The record will be retried.' });
  }
};

exports.getStudentAttendance = async (req, res) => {
  try {
    const { subject, class: cls, startDate, endDate } = req.query;
    const filter = { studentId: req.user._id };
    if (subject) filter.subject = subject;
    if (cls) filter.class = cls;
    if (startDate || endDate) {
      filter.date = {};
      if (startDate) filter.date.$gte = new Date(startDate);
      if (endDate) filter.date.$lte = new Date(endDate);
    }

    const records = await Attendance.find(filter).sort({ date: -1 });

    const subjectMap = {};
    records.forEach(r => {
      const key = `${r.class}||${r.subject}`;
      if (!subjectMap[key]) subjectMap[key] = { subject: r.subject, class: r.class, total: 0, present: 0 };
      subjectMap[key].total++;
      if (r.status === 'present') subjectMap[key].present++;
    });

    const subjectStats = Object.values(subjectMap).map(d => ({
      ...d,
      percentage: Math.round((d.present / d.total) * 100)
    }));

    const overall = {
      total: records.length,
      present: records.filter(r => r.status === 'present').length
    };
    overall.percentage = overall.total > 0 ? Math.round((overall.present / overall.total) * 100) : 0;

    res.json({ records, subjectStats, overall });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.exportAttendance = async (req, res) => {
  try {
    const { class: cls, subject, date } = req.query;
    const filter = { teacherId: req.user._id };
    if (cls) filter.class = cls;
    if (subject) filter.subject = subject;
    if (date) {
      const start = new Date(date); start.setHours(0,0,0,0);
      const end = new Date(date); end.setHours(23,59,59,999);
      filter.date = { $gte: start, $lte: end };
    }

    const records = await Attendance.find(filter)
      .populate('studentDbId', 'name rollNumber class')
      .sort({ date: -1 });

    const csv = ['Date,Roll No,Name,Class,Subject,Status,Time'];
    records.forEach(r => {
      const d = new Date(r.date);
      csv.push([
        d.toLocaleDateString(), r.studentDbId?.rollNumber || 'N/A',
        r.studentDbId?.name || 'N/A', r.class, r.subject,
        r.status, d.toLocaleTimeString()
      ].join(','));
    });

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader('Content-Disposition', 'attachment; filename=attendance.csv');
    res.send(csv.join('\n'));
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};