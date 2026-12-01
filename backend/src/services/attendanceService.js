// The single place where attendance is validated and written. The live
// endpoint and the offline sync endpoint both go through here.
const Attendance = require('../models/Attendance');
const SessionParticipant = require('../models/SessionParticipant');
const config = require('../utils/config');
const { roundAt, roundsCovering, stoppedAtMs } = require('../utils/rounds');
const { emitAttendanceUpdate } = require('../sockets/socketManager');

const CLOCK_SKEW_MS = 30000;
const SELECT_WINDOW_MS = 5 * 60000;

const reject = (code, message, retryAllowed = false) => ({ status: 'rejected', code, message, retryAllowed });

async function ensureParticipant({ session, userId, studentDbId }) {
  try {
    await SessionParticipant.updateOne(
      { sessionId: session.sessionId, userId },
      { $setOnInsert: { sessionId: session.sessionId, userId, studentDbId, teacherId: session.teacherId, joinedAt: new Date() } },
      { upsert: true }
    );
  } catch (err) {
    if (err.code !== 11000) throw err; // a parallel request created it first
  }
}

/** Atomically take one attempt; returns false once the limit is reached. */
async function takeAttempt(sessionId, userId, field, max) {
  const doc = await SessionParticipant.findOneAndUpdate(
    { sessionId, userId, [field]: { $lt: max } },
    { $inc: { [field]: 1 } },
    { new: true }
  );
  return doc ? max - doc[field] : false;
}

const giveBack = (sessionId, userId, field) =>
  SessionParticipant.updateOne({ sessionId, userId }, { $inc: { [field]: -1 } });

const presentRecord = (session, student) =>
  Attendance.findOne({ sessionId: session.sessionId, studentDbId: student._id });

function notifyTeacher(session, student, attendance) {
  emitAttendanceUpdate(String(session.teacherId), {
    sessionId: session.sessionId,
    studentId: String(student._id),
    name: student.name,
    rollNumber: student.rollNumber,
    class: student.class,
    status: 'present',
    capturedOffline: Boolean(attendance.capturedOffline),
    markedAt: attendance.markedAt,
  });
}

/**
 * Validate one submission against the session's schedule.
 * Times are epoch milliseconds on the server's clock. Times supplied by a phone
 * are only used to choose which round applies; the proof is the measured
 * frequency (never sent to students) plus the selected answer.
 */
async function submitAttendance({
  session, user, student, detectedFrequency, selectedOptionId,
  detectedAt, selectedAt, notBefore, eventId, capturedOffline,
}) {
  const now = Date.now();
  const userId = user._id;

  const existing = await presentRecord(session, student);
  if (existing) {
    return { status: 'confirmed', code: 'ALREADY_MARKED', message: 'Attendance already marked for this session.', attendance: existing };
  }

  if (student.class !== session.class) {
    return reject('NOT_ENROLLED', `This session is for class ${session.class}. Contact your teacher.`);
  }

  const frequency = Number(detectedFrequency);
  const optionIds = session.pattern.options.map(o => o.id);
  if (!Number.isFinite(frequency) || !optionIds.includes(selectedOptionId)) {
    return reject('INVALID_DATA', 'The attendance record is incomplete or invalid.');
  }

  const earliest = Math.max(new Date(session.startedAt).getTime() - 5000, notBefore ? notBefore - CLOCK_SKEW_MS : 0);
  const latest = Math.min(stoppedAtMs(session) + config.graceMs, now + CLOCK_SKEW_MS);
  const timesValid = Number.isFinite(detectedAt) && Number.isFinite(selectedAt)
    && detectedAt >= earliest && detectedAt <= latest
    && selectedAt >= detectedAt - 1000 && selectedAt <= detectedAt + SELECT_WINDOW_MS
    && selectedAt <= now + CLOCK_SKEW_MS;
  if (!timesValid) {
    return reject('TIME_INVALID', 'The signal was not recorded while this session was running.');
  }

  await ensureParticipant({ session, userId, studentDbId: student._id });
  const sid = session.sessionId;

  if (await takeAttempt(sid, userId, 'signalTries', config.maxSignalAttempts) === false) {
    return reject('ATTEMPTS_EXCEEDED', 'Too many attempts for this session. Please see your teacher.');
  }
  const round = roundsCovering(session, detectedAt)
    .find(r => Math.abs(frequency - r.frequency) <= config.freqToleranceHz);
  if (!round) {
    return reject('SIGNAL_MISMATCH', 'The sound detected was not the current classroom signal. Move closer to the speaker and try again.', true);
  }
  await giveBack(sid, userId, 'signalTries');

  const left = await takeAttempt(sid, userId, 'answerTries', config.maxAnswerAttempts);
  if (left === false) {
    return reject('ATTEMPTS_EXCEEDED', 'Too many wrong answers for this session. Please see your teacher.');
  }
  // The board may have moved to the next round between detection and the tap.
  const accepted = [round.correctId, roundAt(session, selectedAt).correctId];
  if (!accepted.includes(selectedOptionId)) {
    return reject('WRONG_SELECTION', 'Wrong option selected. Look at the board carefully.', left > 0);
  }

  let attendance;
  try {
    attendance = await Attendance.create({
      sessionId: sid,
      teacherId: session.teacherId,
      studentId: userId,
      studentDbId: student._id,
      class: session.class,
      subject: session.subject,
      status: 'present',
      date: new Date(Math.min(detectedAt, now)),
      markedAt: new Date(Math.min(detectedAt, now)),
      eventId,
      capturedOffline: Boolean(capturedOffline),
      syncedAt: new Date(now),
    });
  } catch (err) {
    if (err.code !== 11000) throw err;
    const winner = await presentRecord(session, student);
    return { status: 'confirmed', code: 'ALREADY_MARKED', message: 'Attendance already marked for this session.', attendance: winner };
  }

  console.log(`[Attendance] Confirmed ${student.rollNumber} in session ${sid}${capturedOffline ? ' (synced from offline)' : ''}`);
  notifyTeacher(session, student, attendance);
  return { status: 'confirmed', code: 'CONFIRMED', message: 'Attendance marked successfully!', attendance };
}

module.exports = { submitAttendance, ensureParticipant };
