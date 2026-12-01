// Input validation and sanitization
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { checkJoin, enrol } = require('./enrolmentController');

const generateToken = (id, role) => {
  return jwt.sign(
    { id, role },
    process.env.JWT_SECRET || 'secret',
    { expiresIn: process.env.JWT_EXPIRES_IN || '7d' }
  );
};

const sanitize = (str) => (str || '').toString().trim().slice(0, 200);

exports.register = async (req, res) => {
  try {
    const { name, email, password, role, rollNumber, class: cls, subjects } = req.body;

    // Validation
    if (!name || !email || !password || !role) {
      return res.status(400).json({ message: 'Name, email, password and role are required' });
    }
    if (!['teacher','student'].includes(role)) {
      return res.status(400).json({ message: 'Role must be teacher or student' });
    }
    if (password.length < 6) {
      return res.status(400).json({ message: 'Password must be at least 6 characters' });
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ message: 'Invalid email address' });
    }

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) return res.status(400).json({ message: 'An account with this email already exists' });

    // Optional class code: check it first, so a typing mistake does not leave
    // behind an account that is not in any class.
    const classCode = role === 'student' ? sanitize(req.body.classCode) : '';
    let joinClassName = '';
    if (classCode) {
      try {
        const checked = await checkJoin({ code: classCode, rollNumber: sanitize(rollNumber), userId: null });
        joinClassName = checked.classCode.class;
      } catch (err) {
        if (!err.status) throw err;
        return res.status(err.status).json({ message: err.message });
      }
    }

    const user = await User.create({
      name: sanitize(name),
      email: email.toLowerCase().trim(),
      password,
      role,
      rollNumber: sanitize(rollNumber),
      class: sanitize(cls) || joinClassName,
      subjects: Array.isArray(subjects)
        ? subjects.map(s => sanitize(s)).filter(Boolean)
        : (subjects ? sanitize(subjects).split(',').map(s => s.trim()).filter(Boolean) : [])
    });

    // The account exists from here on, so a failed join is reported, not fatal.
    let enrolment, enrolmentError;
    if (classCode) {
      try {
        enrolment = await enrol({ user, code: classCode });
      } catch (err) {
        console.error('[Auth] Join after register failed:', err.message);
        enrolmentError = 'Account created, but joining the class failed. Enter the code again from your dashboard.';
      }
    }

    const token = generateToken(user._id, user.role);
    res.status(201).json({
      enrolment,
      enrolmentError,
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        rollNumber: user.rollNumber,
        class: user.class
      }
    });
  } catch (error) {
    console.error('[Auth] Register error:', error.message);
    res.status(500).json({ message: 'Registration failed. Please try again.' });
  }
};

exports.login = async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({ message: 'Email and password are required' });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user || !(await user.matchPassword(password))) {
      // Generic message prevents email enumeration
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const token = generateToken(user._id, user.role);
    res.json({
      token,
      user: {
        id: user._id,
        name: user.name,
        email: user.email,
        role: user.role,
        rollNumber: user.rollNumber,
        class: user.class
      }
    });
  } catch (error) {
    console.error('[Auth] Login error:', error.message);
    res.status(500).json({ message: 'Login failed. Please try again.' });
  }
};

exports.getMe = async (req, res) => {
  try {
    const user = await User.findById(req.user._id).select('-password');
    if (!user) return res.status(404).json({ message: 'User not found' });
    res.json({ user });
  } catch (error) {
    res.status(500).json({ message: error.message });
  }
};