const crypto = require('crypto');
const config = require('./config');

// Ultrasonic frequency range: 18kHz - 21.9kHz, in 100 Hz steps
const FREQ_MIN = 18000;
const FREQ_MAX = 21900;
const FREQ_STEP = 100;

// Pattern options for verification
const PATTERN_SETS = [
  [
    { id: 'A', label: 'Alpha', icon: '🔴', color: '#ef4444' },
    { id: 'B', label: 'Beta', icon: '🟢', color: '#22c55e' },
    { id: 'C', label: 'Gamma', icon: '🔵', color: '#3b82f6' }
  ],
  [
    { id: '1', label: 'One', icon: '⭐', color: '#f59e0b' },
    { id: '2', label: 'Two', icon: '💎', color: '#8b5cf6' },
    { id: '3', label: 'Three', icon: '🔥', color: '#f97316' }
  ],
  [
    { id: 'X', label: 'Delta', icon: '🌙', color: '#06b6d4' },
    { id: 'Y', label: 'Echo', icon: '⚡', color: '#eab308' },
    { id: 'Z', label: 'Foxtrot', icon: '🎯', color: '#ec4899' }
  ],
  [
    { id: 'P', label: 'Pulse', icon: '🌊', color: '#14b8a6' },
    { id: 'Q', label: 'Quartz', icon: '🎪', color: '#a855f7' },
    { id: 'R', label: 'Radar', icon: '🎭', color: '#f43f5e' }
  ]
];

const pick = (list) => list[crypto.randomInt(list.length)];

/**
 * Build the whole challenge schedule for a session up front.
 *
 * The three options stay the same for the session (so a phone that loses the
 * internet still shows the same choices as the board), while the frequency and
 * the correct answer change every round. The teacher's device receives the
 * schedule, so it can keep rotating even if its own connection drops.
 */
function generateSchedule({ startedAt, freqMin = FREQ_MIN, freqMax = FREQ_MAX }) {
  const options = pick(PATTERN_SETS);
  const frequencies = [];
  for (let f = Math.ceil(freqMin / FREQ_STEP) * FREQ_STEP; f <= freqMax; f += FREQ_STEP) frequencies.push(f);

  const stepMs = (config.roundSeconds - config.roundOverlapSeconds) * 1000;
  const endsAtMs = startedAt.getTime() + config.sessionMaxMinutes * 60000;
  const rounds = [];
  let previous = null;

  for (let i = 0, t = startedAt.getTime(); t < endsAtMs; i++, t += stepMs) {
    // Neighbouring rounds should be clearly different tones.
    const choices = frequencies.filter(f => previous === null || Math.abs(f - previous) >= 200);
    const frequency = pick(choices.length ? choices : frequencies);
    previous = frequency;
    rounds.push({
      index: i,
      frequency,
      correctId: pick(options).id,
      startsAt: new Date(t),
      expiresAt: new Date(t + config.roundSeconds * 1000),
    });
  }

  return { token: crypto.randomUUID(), options, rounds, endsAt: new Date(endsAtMs) };
}

module.exports = { generateSchedule, PATTERN_SETS, FREQ_MIN, FREQ_MAX };
