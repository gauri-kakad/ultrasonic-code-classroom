// Signal analysis on an FFT magnitude spectrum in dB (the output of
// AnalyserNode.getFloatFrequencyData, which applies a Blackman window).
// Kept free of browser APIs so it can be tested directly.

const SILENCE_DB = -160
const clean = (v) => (Number.isFinite(v) ? v : SILENCE_DB)

export const BAND_MARGIN_HZ = 150
const PEAK_HALF_WIDTH_HZ = 60
const NEIGHBOURHOOD_HZ = 400

/** Part of the requested band this sample rate can actually represent. */
export function usableBand(freqMin, freqMax, sampleRate) {
  const ceiling = sampleRate / 2 - 100
  const low = freqMin - BAND_MARGIN_HZ
  const high = Math.min(freqMax + BAND_MARGIN_HZ, ceiling)
  return high - low >= 200 ? { low, high, clipped: freqMax > ceiling } : null
}

function median(values) {
  const sorted = Float32Array.from(values).sort()
  return sorted[sorted.length >> 1]
}

/**
 * Find the strongest tone inside `search` (defaults to the whole band) and
 * measure it against the noise floor of the whole band.
 * The floor is a median, so a tone that is already playing barely moves it.
 */
export function analyzeSpectrum(db, sampleRate, fftSize, band, search = band) {
  const hzPerBin = sampleRate / fftSize
  const toBin = (hz) => Math.min(db.length - 2, Math.max(1, Math.round(hz / hzPerBin)))
  const lo = toBin(band.low)
  const hi = toBin(band.high)
  const searchLo = toBin(search.low)
  const searchHi = toBin(search.high)

  let peakBin = searchLo
  for (let i = searchLo + 1; i <= searchHi; i++) {
    if (clean(db[i]) > clean(db[peakBin])) peakBin = i
  }

  const bandValues = []
  for (let i = lo; i <= hi; i++) bandValues.push(clean(db[i]))
  const noiseDb = median(bandValues)
  const peakDb = clean(db[peakBin])

  // Prominence: how far the peak stands above its immediate neighbourhood.
  const inner = Math.ceil(PEAK_HALF_WIDTH_HZ / hzPerBin)
  const outer = Math.ceil(NEIGHBOURHOOD_HZ / hzPerBin)
  let neighbour = SILENCE_DB
  for (let i = Math.max(1, peakBin - outer); i <= Math.min(db.length - 2, peakBin + outer); i++) {
    if (Math.abs(i - peakBin) > inner) neighbour = Math.max(neighbour, clean(db[i]))
  }

  // Parabolic interpolation for sub-bin accuracy.
  const a = clean(db[peakBin - 1])
  const c = clean(db[peakBin + 1])
  const denom = a - 2 * peakDb + c
  const offset = denom === 0 ? 0 : Math.max(-0.5, Math.min(0.5, (0.5 * (a - c)) / denom))

  return {
    frequency: (peakBin + offset) * hzPerBin,
    peakDb,
    noiseDb,
    snrDb: peakDb <= SILENCE_DB ? 0 : peakDb - noiseDb,
    prominenceDb: peakDb - neighbour,
    silent: peakDb <= SILENCE_DB,
  }
}

/**
 * Multi-frame confirmation with an adaptive threshold.
 * A tone counts only if it stays at the same frequency in `confirmFrames` of the
 * last few frames. In rooms where noise alone produces tall peaks, the
 * threshold rises (by at most 8 dB above the configured value).
 */
export function createConfirmer({ minSnrDb = 18, confirmFrames = 4, toleranceHz = 30, minProminenceDb = 10 } = {}) {
  const windowSize = confirmFrames + 3
  let recent = []
  let noisePeaks = []

  const threshold = () => {
    if (noisePeaks.length < 10) return minSnrDb
    const sorted = [...noisePeaks].sort((x, y) => x - y)
    const p90 = sorted[Math.floor(sorted.length * 0.9)]
    return Math.min(minSnrDb + 8, Math.max(minSnrDb, p90 + 5))
  }

  return {
    get threshold() { return threshold() },
    reset() { recent = [] },
    push(frame) {
      const limit = threshold()
      const hit = !frame.silent && frame.snrDb >= limit && frame.prominenceDb >= minProminenceDb
      if (!hit && !frame.silent && frame.snrDb < minSnrDb) {
        noisePeaks.push(frame.snrDb)
        if (noisePeaks.length > 60) noisePeaks.shift()
      }
      recent.push(hit ? frame : null)
      if (recent.length > windowSize) recent.shift()
      if (!hit) return null

      const matching = recent.filter(f => f && Math.abs(f.frequency - frame.frequency) <= toleranceHz)
      if (matching.length < confirmFrames) return null
      recent = []
      const sorted = matching.map(f => f.frequency).sort((x, y) => x - y)
      return {
        frequency: Math.round(sorted[sorted.length >> 1]),
        snrDb: Math.round(median(matching.map(f => f.snrDb)) * 10) / 10,
      }
    },
  }
}
