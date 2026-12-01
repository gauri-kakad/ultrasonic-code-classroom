const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

process.env.JWT_SECRET = 'test-secret';
process.env.PORT = '0';
process.env.NODE_ENV = 'test';

const REAL = process.env.TEST_MONGODB_URI;
const mongoose = require('mongoose');
if (REAL) {
  // Safety: this test empties its database.
  const name = new URL(REAL.replace(/^mongodb(\+srv)?:/, 'http:')).pathname.slice(1);
  if (!/test/i.test(name)) throw new Error('TEST_MONGODB_URI must name a database containing "test"');
  process.env.MONGODB_URI = REAL;
} else {
  require('./memory-db').install();
}

const { server } = require('../src/index.js');
const Session = require('../src/models/Session');
const Attendance = require('../src/models/Attendance');
const { issueTicket } = require('../src/utils/ticket');
const { generateSchedule } = require('../src/utils/tokenGenerator');
const { roundAt, roundsCovering } = require('../src/utils/rounds');

let base, sign, teacher;
const students = [];

async function call(method, url, token, body) {
  const res = await fetch(base + url, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

async function addStudent(roll, cls = '10A') {
  const account = await call('POST', '/auth/register', null,
    { name: `Student ${roll}`, email: `${roll}@x.edu`, password: 'secret123', role: 'student', rollNumber: roll });
  assert.equal(account.status, 201);
  const record = await call('POST', '/teacher/students', teacher, { name: `Student ${roll}`, rollNumber: roll, class: cls, subjects: 'Math' });
  assert.equal(record.status, 201);
  const s = { roll, token: account.body.token };
  students.push(s);
  return s;
}

async function startSession(transmitter) {
  const res = await call('POST', '/sessions/start', teacher, { class: '10A', subject: 'Math', transmitter });
  assert.equal(res.status, 201);
  return res.body.session;
}

async function ticketFor(s) {
  const res = await call('GET', '/attendance/session-ticket', s.token);
  assert.equal(res.status, 200);
  return res.body;
}

const wrongOption = (session) => session.pattern.options.find(o => o.id !== session.pattern.correctId).id;

// Builds an event exactly as the phone does (using the frontend's signing code).
async function makeEvent(entry, session, overrides = {}, signedOverrides = {}) {
  const now = Date.now();
  const payload = {
    eventId: crypto.randomUUID(),
    sessionId: entry.sessionId,
    detectedFrequency: session.rounds[0].frequency + 6,
    selectedOptionId: session.pattern.correctId,
    detectedAt: now,
    selectedAt: now + 500,
    ...signedOverrides,
  };
  const key = await sign.importEventKey(entry.eventKey);
  return { ...payload, ticket: entry.ticket, signature: await sign.signEvent(key, payload), capturedOffline: true, ...overrides };
}

const send = (s, event) => call('POST', '/attendance/events', s.token, event);
const recordsFor = async (sessionId) => (await Attendance.find({ sessionId })).length;

test.before(async () => {
  sign = await import(pathToFileURL(path.join(__dirname, '../../frontend/src/offline/signing.js')));
  if (!server.listening) await new Promise(r => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
  if (REAL) {
    await mongoose.connection.asPromise();
    await mongoose.connection.dropDatabase();
    await Promise.all(Object.values(mongoose.models).map(m => m.init()));
  }
  const t = await call('POST', '/auth/register', null, { name: 'Teacher', email: 't@x.edu', password: 'secret123', role: 'teacher' });
  teacher = t.body.token;
});

test.after(async () => {
  server.closeAllConnections();
  server.close();
  if (REAL) await mongoose.disconnect();
  setImmediate(() => process.exit());
});

test('students receive no frequency and no answer', async () => {
  const a = await addStudent('R1');
  const session = await startSession({ mode: 'smartboard', profile: { freqMin: 18000, freqMax: 19000 } });
  assert.equal(session.transmitter.mode, 'smartboard');
  assert.ok(session.rounds.every(r => r.frequency >= 18000 && r.frequency <= 19000), 'rounds stay inside the profile band');

  const data = await ticketFor(a);
  assert.equal(data.sessions.length, 1);
  const text = JSON.stringify(data);
  assert.doesNotMatch(text, /correctId|rounds|tokenFrequency|"frequency"/);
  assert.equal(data.sessions[0].options.length, 3);
  assert.deepEqual(data.sessions[0].detection, { freqMin: 18000, freqMax: 19000, minSnrDb: 18, confirmFrames: 4 });

  const peek = await call('GET', `/sessions/${session.sessionId}/attendance`, a.token);
  assert.equal(peek.status, 403, 'students cannot read the teacher view');

  const live = await call('GET', `/sessions/${session.sessionId}/attendance`, teacher);
  assert.equal(live.body.awaitingCount, 1);
  assert.equal(live.body.presentCount, 0, 'collecting a ticket is not attendance');
});

test('live verify still works, once', async () => {
  const s = await addStudent('R2');
  const session = await startSession();
  const body = { sessionId: session.sessionId, detectedFrequency: session.rounds[0].frequency, selectedOptionId: session.pattern.correctId, rollNumber: 'R2' };
  const first = await call('POST', '/attendance/verify', s.token, body);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const again = await call('POST', '/attendance/verify', s.token, body);
  assert.equal(again.status, 400);
  assert.equal(again.body.code, 'ALREADY_MARKED');
  assert.equal(await recordsFor(session.sessionId), 1);
});

test('typing another roll number marks only your own record', async () => {
  const me = await addStudent('R3');
  const friend = await addStudent('R4');
  const session = await startSession();
  await call('POST', '/attendance/verify', me.token, { sessionId: session.sessionId, detectedFrequency: session.rounds[0].frequency, selectedOptionId: session.pattern.correctId, rollNumber: friend.roll });
  const live = await call('GET', `/sessions/${session.sessionId}/attendance`, teacher);
  assert.deepEqual(live.body.list.filter(x => x.status === 'present').map(x => x.rollNumber), ['R3']);
});

test('offline event: confirmed once, however often it is retried', async () => {
  const s = await addStudent('R5');
  const session = await startSession();
  const entry = (await ticketFor(s)).sessions[0];
  const event = await makeEvent(entry, session);

  const burst = await Promise.all(Array.from({ length: 8 }, () => send(s, event)));
  assert.ok(burst.every(r => r.status === 409 || r.body.status === 'confirmed'), JSON.stringify(burst.map(r => r.body)));
  const later = await send(s, event);
  assert.equal(later.body.status, 'confirmed');

  // A second, different event for the same class (e.g. detected on another burst)
  const second = await send(s, await makeEvent(entry, session));
  assert.equal(second.body.status, 'confirmed');
  assert.equal(second.body.code, 'ALREADY_MARKED');
  assert.equal(await recordsFor(session.sessionId), 1);

  const live = await call('GET', `/sessions/${session.sessionId}/attendance`, teacher);
  const row = live.body.list.find(x => x.rollNumber === 'R5');
  assert.equal(row.syncState, 'confirmed');
  assert.equal(row.capturedOffline, true);
});

test('tampering, replay by another account and fake proofs are rejected', async () => {
  const owner = await addStudent('R6');
  const thief = await addStudent('R7');
  const session = await startSession();
  const entry = (await ticketFor(owner)).sessions[0];

  const changed = await makeEvent(entry, session, { selectedOptionId: wrongOption(session) });
  assert.equal((await send(owner, changed)).body.code, 'TAMPERED');

  const good = await makeEvent(entry, session);
  assert.equal((await send(thief, good)).body.code, 'WRONG_ACCOUNT');
  assert.equal((await send(owner, { ...good, ticket: good.ticket.slice(0, -3) + 'abc' })).body.code, 'INVALID_TICKET');
  assert.equal((await send(owner, { ...good, ticket: owner.token })).body.code, 'INVALID_TICKET', 'login token is not a ticket');
  assert.equal((await call('GET', '/attendance/my', entry.ticket)).status, 401, 'ticket is not a login token');
  assert.equal(await recordsFor(session.sessionId), 0);

  assert.equal((await send(owner, good)).body.status, 'confirmed');
  const reused = await makeEvent(entry, session, {}, { eventId: good.eventId, selectedOptionId: wrongOption(session) });
  assert.equal((await send(owner, reused)).body.code, 'EVENT_CONFLICT');
});

test('wrong signal and wrong answers are limited', async () => {
  const s = await addStudent('R8');
  const session = await startSession();
  const entry = (await ticketFor(s)).sessions[0];
  const heard = session.rounds[0].frequency;

  const off = await send(s, await makeEvent(entry, session, {}, { detectedFrequency: heard + 100 }));
  assert.equal(off.body.code, 'SIGNAL_MISMATCH', 'the neighbouring 100 Hz step is not accepted');

  const w1 = await send(s, await makeEvent(entry, session, {}, { selectedOptionId: wrongOption(session) }));
  assert.deepEqual([w1.body.code, w1.body.retryAllowed], ['WRONG_SELECTION', true]);
  const w2 = await send(s, await makeEvent(entry, session, {}, { selectedOptionId: wrongOption(session) }));
  assert.deepEqual([w2.body.code, w2.body.retryAllowed], ['WRONG_SELECTION', false]);
  const blocked = await send(s, await makeEvent(entry, session));
  assert.equal(blocked.body.code, 'ATTEMPTS_EXCEEDED');
  assert.equal(await recordsFor(session.sessionId), 0);

  const live = await call('GET', `/sessions/${session.sessionId}/attendance`, teacher);
  assert.equal(live.body.list.find(x => x.rollNumber === 'R8').syncState, 'rejected');
});

test('records captured before the session ended can sync afterwards', async () => {
  const s = await addStudent('R9');
  const late = await addStudent('R10');
  const session = await startSession();
  const entry = (await ticketFor(s)).sessions[0];
  const lateEntry = (await ticketFor(late)).sessions[0];
  const captured = await makeEvent(entry, session);

  await call('PUT', `/sessions/${session.sessionId}/end`, teacher);
  const synced = await send(s, captured);
  assert.equal(synced.body.status, 'confirmed', JSON.stringify(synced.body));

  // Claims a detection well after the teacher stopped transmitting.
  const after = Date.now() + 25000;
  const tooLate = await send(late, await makeEvent(lateEntry, session, {}, { detectedAt: after, selectedAt: after }));
  assert.equal(tooLate.body.code, 'TIME_INVALID');
  assert.equal((await ticketFor(late)).sessions.length, 0, 'no new tickets after the end');
});

test('stale times and expired proofs are rejected', async () => {
  const s = await addStudent('R11');
  const session = await startSession();
  const entry = (await ticketFor(s)).sessions[0];

  const old = Date.now() - 3600000;
  const stale = await send(s, await makeEvent(entry, session, {}, { detectedAt: old, selectedAt: old }));
  assert.equal(stale.body.code, 'TIME_INVALID');

  const stored = await Session.findOne({ sessionId: session.sessionId });
  const me = await call('GET', '/auth/me', s.token);
  const expired = issueTicket({ userId: me.body.user._id, studentDbId: me.body.user._id, session: stored, syncUntilMs: Date.now() - 1000 });
  const event = await makeEvent({ ...entry, ...expired }, session);
  assert.equal((await send(s, event)).body.code, 'SYNC_WINDOW_EXPIRED');
});

test('a student from another class cannot mark this session', async () => {
  const other = await addStudent('R12', '10B');
  const session = await startSession();
  assert.equal((await ticketFor(other)).sessions.length, 0);
  const res = await call('POST', '/attendance/verify', other.token, { sessionId: session.sessionId, detectedFrequency: session.rounds[0].frequency, selectedOptionId: session.pattern.correctId });
  assert.equal(res.body.code, 'NOT_ENROLLED');
});

test('round schedule rotates, overlaps by the grace period and then expires', () => {
  const startedAt = new Date('2026-01-01T09:00:00Z');
  const plan = generateSchedule({ startedAt });
  const session = { rounds: plan.rounds, endsAt: plan.endsAt, startedAt };
  const t = (s) => startedAt.getTime() + s * 1000;
  assert.equal(roundAt(session, t(10)).index, 0);
  assert.equal(roundAt(session, t(106)).index, 1);
  assert.deepEqual(roundsCovering(session, t(110)).map(r => r.index), [0, 1]);
  assert.deepEqual(roundsCovering(session, t(130)).map(r => r.index), [1]);
  assert.equal((plan.endsAt - startedAt) / 60000, 60);
  plan.rounds.slice(1).forEach((r, i) => assert.ok(Math.abs(r.frequency - plan.rounds[i].frequency) >= 200));
});

test('only the owning teacher gets live data over the socket', async () => {
  const { io } = require(path.join(__dirname, '../../frontend/node_modules/socket.io-client'));
  const s = await addStudent('R13');
  const url = base.replace('/api', '');
  const open = (token) => new Promise((resolve, reject) => {
    const socket = io(url, { auth: { token }, transports: ['websocket'] });
    socket.seen = [];
    socket.onAny((name, data) => socket.seen.push([name, data]));
    socket.on('connect', () => resolve(socket));
    socket.on('connect_error', reject);
  });
  const t = await open(teacher);
  const st = await open(s.token);
  const session = await startSession();
  st.emit('teacher:join-session', { sessionId: session.sessionId });
  st.emit('student:join-session', { sessionId: session.sessionId });
  const entry = (await ticketFor(s)).sessions[0];
  await send(s, await makeEvent(entry, session));
  await new Promise(r => setTimeout(r, 400));

  assert.ok(t.seen.some(([n]) => n === 'session:attendance-update'));
  assert.ok(!st.seen.some(([n]) => n === 'session:attendance-update'));
  assert.doesNotMatch(JSON.stringify(st.seen), /correctId|Frequency|frequency/);
  t.close(); st.close();
});

test('a session created by the previous version still verifies', async () => {
  const s = await addStudent('R14');
  const session = await startSession();
  const me = await call('GET', '/auth/me', teacher);
  const sessionId = crypto.randomUUID();
  await Session.create({
    sessionId, teacherId: me.body.user._id, class: '10A', subject: 'Math', token: 'old', tokenFrequency: 19300,
    pattern: { options: session.pattern.options, correctId: session.pattern.correctId },
    expiresAt: new Date(Date.now() + 100000), isActive: true, startedAt: new Date(),
  });
  const res = await call('POST', '/attendance/verify', s.token, { sessionId, detectedFrequency: 19310, selectedOptionId: session.pattern.correctId });
  assert.equal(res.status, 200, JSON.stringify(res.body));
});
