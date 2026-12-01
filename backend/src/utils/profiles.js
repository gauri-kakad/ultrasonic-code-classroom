// Transmitter profiles (Smartboard / Laptop). The teacher chooses one manually;
// nothing here tries to guess which physical speaker is connected.
const MODES = ['smartboard', 'laptop'];

// Both start on the same 18-21.9 kHz tones the project already used. Narrow or move
// a band only after the calibration screen shows what the real speaker can do.
const BASE = {
  freqMin: 18000, freqMax: 21900,
  burstMs: 600, gapMs: 250, repetitions: 5, pauseMs: 1000,
  gain: 0.6,
  minSnrDb: 18, confirmFrames: 4,
};

const LIMITS = {
  freqMin: [17000, 21800], freqMax: [17200, 22000],
  burstMs: [250, 3000], gapMs: [100, 3000], repetitions: [1, 20], pauseMs: [0, 5000],
  gain: [0.05, 1], minSnrDb: [8, 40], confirmFrames: [2, 8],
};

function normaliseTransmitter(input) {
  const mode = MODES.includes(input?.mode) ? input.mode : 'laptop';
  const profile = {};
  for (const [key, [min, max]] of Object.entries(LIMITS)) {
    const v = Number(input?.profile?.[key]);
    profile[key] = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : BASE[key];
  }
  if (profile.freqMax < profile.freqMin + 200) {
    profile.freqMin = BASE.freqMin;
    profile.freqMax = BASE.freqMax;
  }
  return { mode, profile };
}

/** The part of a profile a student phone needs in order to detect the signal. */
function detectionParams(transmitter) {
  const p = transmitter?.profile || BASE;
  return {
    freqMin: p.freqMin, freqMax: p.freqMax,
    minSnrDb: p.minSnrDb, confirmFrames: p.confirmFrames,
  };
}

module.exports = { MODES, BASE, normaliseTransmitter, detectionParams };
