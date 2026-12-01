// A very small in-memory stand-in for MongoDB, used ONLY by the tests. It
// supports just the queries this backend makes, including unique indexes.
// It is not a database: set TEST_MONGODB_URI to run the tests against a real one.
const path = require('path');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const MODELS = ['User', 'Student', 'Session', 'Attendance', 'AttendanceEvent', 'SessionParticipant'];

const norm = (v) => (v instanceof Date ? v.getTime() : v && v._bsontype === 'ObjectId' ? String(v) : v);

function matches(doc, filter = {}) {
  return Object.entries(filter).every(([key, cond]) => {
    const value = norm(doc[key]);
    if (cond && typeof cond === 'object' && !(cond instanceof Date) && cond._bsontype !== 'ObjectId') {
      return Object.entries(cond).every(([op, arg]) => {
        if (op === '$lt') return value < norm(arg);
        if (op === '$gte') return value >= norm(arg);
        if (op === '$lte') return value <= norm(arg);
        throw new Error('memory-db: unsupported operator ' + op);
      });
    }
    return String(value) === String(norm(cond));
  });
}

function install() {
  mongoose.connect = async () => ({ connection: { host: 'in-memory stand-in' } });
  const models = Object.fromEntries(MODELS.map(n => [n, require(path.join(__dirname, '../src/models', n))]));

  for (const Model of Object.values(models)) {
    const rows = [];
    const unique = Model.schema.indexes().filter(([, o]) => o.unique).map(([f]) => Object.keys(f));
    Model.schema.eachPath((name, type) => { if (type.options.unique) unique.push([name]); });

    const hydrate = (row) => row && Model.hydrate(structuredCloneDoc(row));
    const cast = (data) => new Model(data).toObject({ depopulate: true });
    const castValue = (key, value) => {
      const type = Model.schema.path(key);
      return type && value !== undefined && value !== null ? type.cast(value) : value;
    };
    const checkUnique = (row, self) => {
      for (const fields of unique) {
        if (rows.some(r => r !== self && fields.every(f => String(norm(r[f])) === String(norm(row[f]))))) {
          const err = new Error(`E11000 duplicate key ${Model.modelName} ${fields}`);
          err.code = 11000;
          throw err;
        }
      }
    };
    const apply = (row, update) => {
      const next = { ...row };
      for (const [key, value] of Object.entries(update)) {
        if (key === '$inc') for (const [k, v] of Object.entries(value)) next[k] = (next[k] || 0) + v;
        else if (key === '$setOnInsert') continue;
        else if (value !== undefined) next[key] = castValue(key, value);
      }
      checkUnique(next, row);
      Object.assign(row, next);
    };

    const query = (produce) => {
      const steps = [];
      const q = {
        sort(spec) { steps.push(list => [...list].sort((a, b) => {
          for (const [k, dir] of Object.entries(spec)) {
            const x = norm(a[k]) ?? 0, y = norm(b[k]) ?? 0;
            if (x !== y) return (x > y ? 1 : -1) * dir;
          }
          return 0;
        })); return q; },
        limit(n) { steps.push(list => list.slice(0, n)); return q; },
        select() { return q; },
        populate(field) { q.populated = field; return q; },
        then(resolve, reject) {
          return Promise.resolve().then(() => {
            const { list, single } = produce();
            const out = steps.reduce((acc, step) => step(acc), list).map(hydrate);
            if (q.populated) {
              const ref = Model.schema.path(q.populated).options.ref;
              out.forEach(doc => {
                const target = models[ref].__rows.find(r => String(r._id) === String(doc[q.populated]));
                if (target) doc[q.populated] = models[ref].hydrate(structuredCloneDoc(target));
              });
            }
            return single ? out[0] || null : out;
          }).then(resolve, reject);
        },
        catch(reject) { return q.then(undefined, reject); },
      };
      return q;
    };

    const many = (filter) => query(() => ({ list: rows.filter(r => matches(r, filter)), single: false }));
    const one = (filter) => query(() => ({ list: rows.filter(r => matches(r, filter)).slice(0, 1), single: true }));

    Model.__rows = rows;
    Model.find = many;
    Model.findOne = one;
    Model.findById = (id) => one({ _id: id });
    Model.create = async (data) => {
      const doc = new Model(data);
      await doc.validate();
      const row = doc.toObject({ depopulate: true });
      if (Model.modelName === 'User') row.password = await bcrypt.hash(row.password, 4);
      checkUnique(row);
      rows.push(row);
      return hydrate(row);
    };
    Model.updateOne = async (filter, update, options = {}) => {
      const row = rows.find(r => matches(r, filter));
      if (row) apply(row, update);
      else if (options.upsert) {
        const fresh = cast({ ...filter, ...update.$setOnInsert });
        checkUnique(fresh);
        rows.push(fresh);
      }
      return { matchedCount: row ? 1 : 0 };
    };
    Model.updateMany = async (filter, update) => { rows.filter(r => matches(r, filter)).forEach(r => apply(r, update)); };
    Model.findOneAndUpdate = (filter, update) => query(() => {
      const row = rows.find(r => matches(r, filter));
      if (row) apply(row, update);
      return { list: row ? [row] : [], single: true };
    });
    Model.findOneAndDelete = (filter) => query(() => {
      const i = rows.findIndex(r => matches(r, filter));
      return { list: i < 0 ? [] : rows.splice(i, 1), single: true };
    });
    Model.deleteOne = async (filter) => {
      const i = rows.findIndex(r => matches(r, filter));
      if (i >= 0) rows.splice(i, 1);
    };
    Model.prototype.save = async function () {
      const row = rows.find(r => String(r._id) === String(this._id));
      Object.assign(row, this.toObject({ depopulate: true }));
      return this;
    };
  }
  return models;
}

// Keeps ObjectIds and Dates intact.
function structuredCloneDoc(value) {
  if (Array.isArray(value)) return value.map(structuredCloneDoc);
  if (value instanceof Date) return new Date(value);
  if (value && typeof value === 'object' && value._bsontype !== 'ObjectId') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, structuredCloneDoc(v)]));
  }
  return value;
}

module.exports = { install };
