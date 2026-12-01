const mongoose = require('mongoose');

// A join code a teacher shares with students: one per teacher + class + subject.
const classCodeSchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true },
  teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  class: { type: String, required: true },
  subject: { type: String, required: true },
  createdAt: { type: Date, default: Date.now }
});

classCodeSchema.index({ teacherId: 1, class: 1, subject: 1 }, { unique: true });

module.exports = mongoose.model('ClassCode', classCodeSchema);
