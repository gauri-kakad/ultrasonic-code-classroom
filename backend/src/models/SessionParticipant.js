const mongoose = require('mongoose');

// A student account that has collected the ticket for (or submitted to) a
// session. Also holds the attempt counters that stop answer guessing.
const participantSchema = new mongoose.Schema({
  sessionId: { type: String, required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  studentDbId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student' },
  joinedAt: { type: Date, default: Date.now },
  signalTries: { type: Number, default: 0 },
  answerTries: { type: Number, default: 0 }
});

participantSchema.index({ sessionId: 1, userId: 1 }, { unique: true });

module.exports = mongoose.model('SessionParticipant', participantSchema);
