// Transmitter profiles. The teacher picks the mode by hand: a browser cannot
// know which physical speaker the operating system is sending sound to.
export const MODES = {
  smartboard: { label: 'Smartboard built-in speakers', short: 'Smartboard', icon: '🖥️' },
  laptop: { label: 'Laptop built-in speakers', short: 'Laptop', icon: '💻' },
}

// Same starting values for both. The band is the 18–21.9 kHz the project already
// used; change it per mode only after calibrating with the real equipment.
export const DEFAULT_PROFILE = {
  freqMin: 18000, freqMax: 21900,
  burstMs: 600, gapMs: 250, repetitions: 5, pauseMs: 1000,
  gain: 0.6,
  minSnrDb: 18, confirmFrames: 4,
}

export const PROFILE_FIELDS = [
  { key: 'freqMin', label: 'Lowest frequency (Hz)', min: 17000, max: 21800, step: 100 },
  { key: 'freqMax', label: 'Highest frequency (Hz)', min: 17200, max: 22000, step: 100 },
  { key: 'burstMs', label: 'Burst length (ms)', min: 250, max: 3000, step: 50 },
  { key: 'gapMs', label: 'Gap between bursts (ms)', min: 100, max: 3000, step: 50 },
  { key: 'repetitions', label: 'Bursts per group', min: 1, max: 20, step: 1 },
  { key: 'pauseMs', label: 'Extra pause after group (ms)', min: 0, max: 5000, step: 100 },
  { key: 'gain', label: 'Output level (0.05–1)', min: 0.05, max: 1, step: 0.05 },
  { key: 'minSnrDb', label: 'Detection threshold (dB above noise)', min: 8, max: 40, step: 1 },
  { key: 'confirmFrames', label: 'Frames needed to confirm', min: 2, max: 8, step: 1 },
]

const KEY = 'txSettings.v1'

export function clampProfile(input = {}) {
  const out = {}
  for (const f of PROFILE_FIELDS) {
    const v = Number(input[f.key])
    out[f.key] = Number.isFinite(v) && input[f.key] !== ''
      ? Math.min(f.max, Math.max(f.min, v))
      : DEFAULT_PROFILE[f.key]
  }
  if (out.freqMax < out.freqMin + 200) {
    out.freqMin = DEFAULT_PROFILE.freqMin
    out.freqMax = DEFAULT_PROFILE.freqMax
  }
  return out
}

export function loadSettings() {
  let saved = {}
  try { saved = JSON.parse(localStorage.getItem(KEY)) || {} } catch { /* use defaults */ }
  return {
    mode: saved.mode === 'smartboard' ? 'smartboard' : 'laptop',
    profiles: {
      smartboard: clampProfile(saved.profiles?.smartboard),
      laptop: clampProfile(saved.profiles?.laptop),
    },
  }
}

export function saveSettings(settings) {
  try { localStorage.setItem(KEY, JSON.stringify(settings)) } catch { /* not essential */ }
}
