// Classroom measurement: how reliably does this phone hear a known test tone
// from where it is standing? Every number comes from the microphone.
import { openMicrophone } from './detector'
import { createConfirmer } from './dsp'

export const POSITIONS = [
  'Front-left', 'Front-centre', 'Front-right',
  'Middle-left', 'Middle-centre', 'Middle-right',
  'Back-left', 'Back-centre', 'Back-right',
]

export const ATTEMPTS = 5
const ATTEMPT_MS = 8000
const SETTLE_MS = 700
const MATCH_HZ = 75

const median = (values) => {
  if (!values.length) return null
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[sorted.length >> 1]
}

export function statusFor(row, thresholdDb) {
  if (!row) return { label: 'Not tested', tone: '' }
  const rate = row.successes / row.attempts
  if (rate === 1 && row.medianSnrDb >= thresholdDb + 6) return { label: 'Reliable', tone: 'chip-good' }
  if (rate >= 0.6) return { label: 'Marginal', tone: 'chip-warn' }
  return { label: 'Not reliable', tone: 'chip-bad' }
}

export async function measureAtPosition({ frequency, profile, onProgress, signal }) {
  let handler = null
  let failure = null
  const mic = await openMicrophone({
    freqMin: Math.min(profile.freqMin, frequency),
    freqMax: Math.max(profile.freqMax, frequency),
    onFrame: (frame, analyze) => handler?.(analyze({ low: frequency - MATCH_HZ, high: frequency + MATCH_HZ })),
    onError: (err) => { failure = err },
  })

  const attempt = () => new Promise(resolve => {
    const confirmer = createConfirmer(profile)
    const started = performance.now()
    let bestSnr = 0
    const finish = (result) => { handler = null; clearTimeout(timer); resolve({ ...result, bestSnr }) }
    const timer = setTimeout(() => finish({ success: false }), ATTEMPT_MS)
    handler = (frame) => {
      bestSnr = Math.max(bestSnr, frame.snrDb)
      const hit = confirmer.push(frame)
      if (hit && Math.abs(hit.frequency - frequency) <= MATCH_HZ) {
        finish({ success: true, frequency: hit.frequency, snrDb: hit.snrDb, ms: performance.now() - started })
      }
    }
  })

  try {
    const results = []
    for (let i = 0; i < ATTEMPTS; i++) {
      if (signal?.aborted) return null
      await new Promise(r => setTimeout(r, SETTLE_MS))
      if (failure) throw failure
      results.push(await attempt())
      onProgress?.(i + 1, results)
    }
    const hits = results.filter(r => r.success)
    // For failed attempts, report the strongest level seen at the test tone.
    const snr = median(results.map(r => r.success ? r.snrDb : r.bestSnr))
    return {
      attempts: results.length,
      successes: hits.length,
      medianSnrDb: Math.round(snr * 10) / 10,
      detectedHz: hits.length ? Math.round(median(hits.map(r => r.frequency))) : null,
      medianTimeMs: hits.length ? Math.round(median(hits.map(r => r.ms))) : null,
      sampleRate: mic.sampleRate,
    }
  } finally {
    mic.stop()
  }
}
