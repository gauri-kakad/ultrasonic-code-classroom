const mongoose = require('mongoose');

const sessionSchema = new mongoose.Schema({
  sessionId: { type: String, required: true, unique: true },
  teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  class: { type: String, required: true },
  subject: { type: String, required: true },
  token: { type: String, required: true },
  tokenFrequency: { type: Number, required: true }, // Hz (first round)
  pattern: {
    options: [{ id: String, label: String, icon: String, color: String }],
    correctId: { type: String, required: true }
  },
  // Pre-generated challenge schedule. Absent on sessions from older versions.
  rounds: [{
    _id: false,
    index: Number,
    frequency: Number,
    correctId: String,
    startsAt: Date,
    expiresAt: Date
  }],
  endsAt: { type: Date },
  transmitter: {
    mode: { type: String },
    profile: { type: mongoose.Schema.Types.Mixed }
  },
  expiresAt: { type: Date, required: true },
  isActive: { type: Boolean, default: true },
  startedAt: { type: Date, default: Date.now },
  endedAt: { type: Date }
});

module.exports = mongoose.model('Session', sessionSchema);
