// Signed "session tickets": the verification material a student phone stores
// while it is online so it can record attendance if the connection drops.
//
// A ticket is bound to one account, one student record and one session. It is
// signed with a key derived from JWT_SECRET, so a ticket can never be used as a
// login token (and a login token can never be used as a ticket).
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const config = require('./config');

const derive = (label) => crypto.createHmac('sha256', config.jwtSecret).update(label).digest();

function issueTicket({ userId, studentDbId, session, syncUntilMs }) {
  const jti = crypto.randomUUID();
  const ticket = jwt.sign(
    {
      typ: 'attendance-ticket',
      jti,
      sid: session.sessionId,
      uid: String(userId),
      sdb: String(studentDbId),
      exp: Math.floor(syncUntilMs / 1000),
    },
    derive('ticket-signing'),
    { algorithm: 'HS256' }
  );
  return { ticket, eventKey: eventKeyFor(jti).toString('base64') };
}

function readTicket(ticket) {
  const payload = jwt.verify(ticket, derive('ticket-signing'), { algorithms: ['HS256'] });
  if (payload.typ !== 'attendance-ticket') throw new Error('Not an attendance ticket');
  return payload;
}

const eventKeyFor = (jti) => crypto.createHmac('sha256', derive('event-key')).update(jti).digest();

/** Must stay identical to canonicalEvent() in frontend/src/offline/signing.js */
function canonicalEvent(e) {
  return [
    e.eventId, e.sessionId, String(e.detectedFrequency), String(e.selectedOptionId),
    String(e.detectedAt), String(e.selectedAt),
  ].join('|');
}

function signatureMatches(jti, event, signature) {
  const expected = crypto.createHmac('sha256', eventKeyFor(jti)).update(canonicalEvent(event)).digest();
  const given = Buffer.from(String(signature || ''), 'base64');
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
}

module.exports = { issueTicket, readTicket, canonicalEvent, signatureMatches };
