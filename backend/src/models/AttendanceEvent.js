const mongoose = require('mongoose');

// One row per submission attempt, keyed by the client's event ID. This is what
// makes retries safe: the same event always gets the same answer back.
const attendanceEventSchema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  sessionId: { type: String, required: true },
  teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  studentDbId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student' },
  payloadHash: { type: String, required: true },
  status: { type: String, enum: ['processing', 'confirmed', 'rejected'], default: 'processing' },
  code: { type: String },
  message: { type: String },
  detectedAt: { type: Date },
  capturedOffline: { type: Boolean },
  receivedAt: { type: Date, default: Date.now },
  claimedAt: { type: Date, default: Date.now }
});

attendanceEventSchema.index({ teacherId: 1, receivedAt: -1 });
attendanceEventSchema.index({ sessionId: 1 });

module.exports = mongoose.model('AttendanceEvent', attendanceEventSchema);
