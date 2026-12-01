const mongoose = require('mongoose');

const studentSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  name: { type: String, required: true },
  rollNumber: { type: String, required: true },
  class: { type: String, required: true },
  subjects: [{ type: String }],
  teacherId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  email: { type: String },
  phone: { type: String },
  createdAt: { type: Date, default: Date.now }
});

// A student can be on several teachers' lists, once on each.
studentSchema.index({ teacherId: 1, rollNumber: 1 }, { unique: true });

const Student = mongoose.model('Student', studentSchema);

// Older versions made rollNumber unique across ALL teachers. Mongoose never
// removes an index by itself, so drop that one here. No records are changed.
async function dropGlobalRollNumberIndex() {
  try {
    const indexes = await Student.collection.indexes();
    const old = indexes.find(i => i.unique && Object.keys(i.key).join() === 'rollNumber');
    if (!old) return;
    await Student.collection.dropIndex(old.name);
    console.log('  MongoDB  : Removed old global roll-number index', old.name);
  } catch (err) {
    if (err.codeName === 'NamespaceNotFound') return; // new database, no students yet
    console.warn('  MongoDB  : Could not remove the old roll-number index —', err.message);
  }
}
mongoose.connection.once('open', dropGlobalRollNumberIndex);

module.exports = Student;
module.exports.dropGlobalRollNumberIndex = dropGlobalRollNumberIndex;