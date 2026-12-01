// Helpers that read a session's challenge schedule. Sessions created by the
// previous version have no schedule, so they are treated as a single round.
const config = require('./config');

const START_SKEW_MS = 5000;

function roundsOf(session) {
  if (session.rounds && session.rounds.length) return session.rounds;
  return [{
    index: 0,
    frequency: session.tokenFrequency,
    correctId: session.pattern.correctId,
    startsAt: session.startedAt,
    expiresAt: session.expiresAt,
  }];
}

function endsAtOf(session) {
  return new Date(session.endsAt || (new Date(session.startedAt).getTime() + config.sessionMaxMinutes * 60000));
}

/** When the signal actually stopped (or will stop) for this session. */
function stoppedAtMs(session) {
  const planned = endsAtOf(session).getTime();
  return session.endedAt ? Math.min(new Date(session.endedAt).getTime(), planned) : planned;
}

const isLive = (session, now = Date.now()) => Boolean(session.isActive) && now < endsAtOf(session).getTime();

/** The round being transmitted at time t. */
function roundAt(session, t) {
  const rounds = roundsOf(session);
  let current = rounds[0];
  for (const r of rounds) {
    if (new Date(r.startsAt).getTime() <= t) current = r;
    else break;
  }
  return current;
}

/** Rounds a detection at time t may legitimately belong to (includes grace). */
function roundsCovering(session, t) {
  const rounds = roundsOf(session);
  return rounds.filter((r, i) => {
    const start = new Date(r.startsAt).getTime();
    const stop = rounds[i + 1]
      ? new Date(rounds[i + 1].startsAt).getTime()
      : new Date(r.expiresAt).getTime();
    return t >= start - START_SKEW_MS && t <= stop + config.graceMs;
  });
}

module.exports = { roundsOf, endsAtOf, stoppedAtMs, isLive, roundAt, roundsCovering };
