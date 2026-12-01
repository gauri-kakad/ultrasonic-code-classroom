// Subject class codes (teacher side) and joining with a code (student side).
const crypto = require('crypto');
const ClassCode = require('../models/ClassCode');
const Student = require('../models/Student');
const User = require('../models/User');
const { getIO } = require('../sockets/socketManager');

// No 0/O or 1/I/L, so a code can be copied from a board without mistakes.
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;

const clean = (value, max = 60) => String(value || '').trim().slice(0, max);
const normaliseCode = (value) => String(value || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const randomCode = () =>
  Array.from({ length: CODE_LENGTH }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');

const refusal = (status, message) => Object.assign(new Error(message), { status });

/**
 * Check that this roll number may join with this code, without writing anything.
 * userId is null while the account is still being registered.
 */
async function checkJoin({ code, rollNumber, userId }) {
  const classCode = await ClassCode.findOne({ code: normaliseCode(code) });
  if (!classCode) throw refusal(404, 'Class code not found. Check it with your teacher.');
  if (!rollNumber) throw refusal(400, 'Enter your roll number to join a class.');

  // One roll number belongs to one account, across all teachers.
  const records = await Student.find({ rollNumber });
  if (records.some(r => r.userId && String(r.userId) !== String(userId))) {
    throw refusal(409, 'This roll number is already linked to another account. Ask your teacher for help.');
  }
  const record = records.find(r => String(r.teacherId) === String(classCode.teacherId));
  if (record && record.class !== classCode.class) {
    throw refusal(409, `This teacher already lists you in class ${record.class}. Ask them to change it before you join ${classCode.class}.`);
  }
  return { classCode, record };
}

/** Put the student on the teacher's list, or add the subject to their entry. */
async function enrol({ user, code, rollNumber }) {
  const rn = clean(user.rollNumber || rollNumber, 200);
  let { classCode, record } = await checkJoin({ code, rollNumber: rn, userId: user._id });
  const { teacherId, subject } = classCode;
  let added = false;

  if (!record) {
    try {
      record = await Student.create({
        userId: user._id, name: user.name, rollNumber: rn, class: classCode.class,
        subjects: [subject], teacherId, email: user.email,
      });
      added = true;
    } catch (err) {
      if (err.code !== 11000) throw err;
      // A parallel request (or a manual add) created it a moment ago.
      record = await Student.findOne({ rollNumber: rn, teacherId });
      if (!record) throw refusal(409, 'This roll number could not be added. Ask your teacher for help.');
    }
  }

  if (!added) {
    // Usually an entry the teacher added by hand: link it, keep their details.
    const hasSubject = (record.subjects || []).includes(subject);
    added = !hasSubject;
    if (!hasSubject) record.subjects = [...(record.subjects || []), subject];
    record.userId = user._id;
    await record.save();
  }

  const profile = {};
  if (!user.rollNumber) profile.rollNumber = rn;
  if (!user.class) profile.class = classCode.class;
  if (Object.keys(profile).length) await User.updateOne({ _id: user._id }, profile);

  getIO()?.to(`user:${teacherId}`).emit('student:enrolled', { class: classCode.class, subject });

  const teacher = await User.findById(teacherId);
  return {
    alreadyJoined: !added,
    rollNumber: rn,
    class: classCode.class,
    subject,
    teacherName: teacher?.name || 'your teacher',
  };
}

exports.checkJoin = checkJoin;
exports.enrol = enrol;

// ── Teacher ───────────────────────────────────────────────────
exports.listCodes = async (req, res) => {
  try {
    const codes = await ClassCode.find({ teacherId: req.user._id }).sort({ class: 1, subject: 1 });
    res.json({ codes });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

exports.createCode = async (req, res) => {
  try {
    const cls = clean(req.body.class);
    const subject = clean(req.body.subject);
    if (!cls || !subject) return res.status(400).json({ message: 'Class and subject are required' });

    const same = { teacherId: req.user._id, class: cls, subject };
    for (let attempt = 0; attempt < 5; attempt++) {
      const existing = await ClassCode.findOne(same);
      if (existing) return res.json({ code: existing, existed: true });
      try {
        const created = await ClassCode.create({ ...same, code: randomCode() });
        return res.status(201).json({ code: created });
      } catch (err) {
        if (err.code !== 11000) throw err; // code collision or double click: try again
      }
    }
    res.status(500).json({ message: 'Could not create a code. Please try again.' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

/** Stops the code working. Students who already joined stay on the list. */
exports.deleteCode = async (req, res) => {
  try {
    const removed = /^[0-9a-f]{24}$/i.test(req.params.id)
      && await ClassCode.findOneAndDelete({ _id: req.params.id, teacherId: req.user._id });
    if (!removed) return res.status(404).json({ message: 'Class code not found' });
    res.json({ message: 'Class code deleted' });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};

// ── Student ───────────────────────────────────────────────────
exports.joinClass = async (req, res) => {
  try {
    const result = await enrol({ user: req.user, code: req.body.code, rollNumber: req.body.rollNumber });
    res.json(result);
  } catch (error) {
    if (error.status) return res.status(error.status).json({ message: error.message });
    console.error('joinClass error:', error);
    res.status(500).json({ message: 'Could not join the class. Please try again.' });
  }
};

exports.myClasses = async (req, res) => {
  try {
    const rn = req.user.rollNumber;
    const records = rn ? await Student.find({ rollNumber: rn }) : [];
    const mine = records.filter(r => !r.userId || String(r.userId) === String(req.user._id));
    const classes = await Promise.all(mine.map(async r => ({
      id: r._id,
      class: r.class,
      subjects: r.subjects || [],
      teacherName: (await User.findById(r.teacherId))?.name || 'Teacher',
    })));
    res.json({ classes });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};
