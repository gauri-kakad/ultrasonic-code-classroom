// One transmission engine for both Smartboard and laptop. It repeats short
// bursts of the current challenge tone through whatever output the operating
// system has selected. It is a module-level singleton so that moving between
// teacher pages does not interrupt the signal.

const RAMP = 0.012
const LOOKAHEAD_S = 2 // long enough to survive background-tab timer throttling

let current = null
let state = { status: 'stopped', frequency: null, error: null, sampleRate: null, mode: null }
const listeners = new Set()

const publish = (patch) => {
  state = { ...state, ...patch }
  listeners.forEach(fn => fn(state))
}

export const getTransmitterState = () => state
export const subscribeTransmitter = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }

async function openOutput() {
  const Ctx = window.AudioContext || window.webkitAudioContext
  if (!Ctx) throw new Error('This browser cannot generate audio.')
  const ctx = new Ctx()
  await Promise.race([ctx.resume().catch(() => {}), new Promise(r => setTimeout(r, 800))])
  if (ctx.state !== 'running') {
    ctx.close().catch(() => {})
    throw new Error('The browser blocked audio playback. Tap “Start transmission” to allow it.')
  }
  return ctx
}

// Bursts are played from computed samples. OscillatorNode is not used because
// Chrome's version loses a lot of level near the top of the band (measured
// about −13 dB at 21 kHz on a 44.1 kHz output).
export function burstSamples(sampleRate, frequency, seconds, level) {
  const data = new Float32Array(Math.round(sampleRate * seconds))
  const ramp = Math.round(sampleRate * RAMP) // fade in/out so there are no clicks
  const step = (2 * Math.PI * frequency) / sampleRate
  for (let i = 0; i < data.length; i++) {
    const envelope = Math.min(1, i / ramp, (data.length - 1 - i) / ramp)
    data[i] = level * envelope * Math.sin(step * i)
  }
  return data
}

function playBurst(ctx, cache, frequency, at, seconds, level) {
  const key = `${frequency}|${seconds}|${level}`
  let buffer = cache.get(key)
  if (!buffer) {
    const data = burstSamples(ctx.sampleRate, frequency, seconds, level)
    buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
    buffer.copyToChannel(data, 0)
    cache.set(key, buffer)
  }
  const source = ctx.createBufferSource()
  source.buffer = buffer
  source.connect(cache.output)
  source.start(at)
}

function makeOutput(ctx) {
  const cache = new Map()
  cache.output = ctx.createGain()
  cache.output.connect(ctx.destination)
  return cache
}

let wakeLock = null
async function holdScreenAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen') } catch { wakeLock = null }
}

export function stopTransmitter() {
  if (current) {
    clearInterval(current.timer)
    current.ctx.onstatechange = null
    current.ctx.close().catch(() => {})
    current = null
  }
  wakeLock?.release().catch(() => {})
  wakeLock = null
  publish({ status: 'stopped', frequency: null, error: null })
}

/**
 * @param {object} opts
 * @param {string} opts.mode     'smartboard' | 'laptop'
 * @param {object} opts.profile  burst timing and output level
 * @param {(whenMs:number)=>number|null} opts.frequencyAt  tone for a given
 *        local time; null means the session is over.
 * @param {number} opts.maxFrequency  highest tone that will be requested
 * @param {()=>void} [opts.onFinished]
 */
export async function startTransmitter({ mode, profile, frequencyAt, maxFrequency, onFinished }) {
  stopTransmitter()
  publish({ status: 'starting', error: null, mode })
  let ctx
  try {
    ctx = await openOutput()
    if (maxFrequency > ctx.sampleRate / 2 - 100) {
      throw new Error(`This audio output runs at ${ctx.sampleRate} Hz and cannot play ${maxFrequency} Hz. End the session, lower the highest frequency in the profile, and start again.`)
    }
    const output = makeOutput(ctx)

    const burst = profile.burstMs / 1000
    let next = ctx.currentTime + 0.05
    let count = 0
    const self = { ctx, timer: null }

    const pump = () => {
      if (current !== self || ctx.state !== 'running') return
      if (next < ctx.currentTime) next = ctx.currentTime + 0.05
      while (next < ctx.currentTime + LOOKAHEAD_S) {
        const frequency = frequencyAt(Date.now() + (next - ctx.currentTime) * 1000)
        if (!frequency) { stopTransmitter(); onFinished?.(); return }
        playBurst(ctx, output, frequency, next, burst, profile.gain)
        next += burst + profile.gapMs / 1000
        if (++count % profile.repetitions === 0) next += profile.pauseMs / 1000
      }
      const now = frequencyAt(Date.now())
      if (now !== state.frequency) publish({ frequency: now })
    }

    ctx.onstatechange = () => {
      if (current !== self) return
      if (ctx.state === 'running') publish({ status: 'transmitting', error: null })
      else publish({ status: 'error', error: 'Audio output was interrupted. Check the speaker, then restart the transmission.' })
    }

    current = self
    publish({ status: 'transmitting', sampleRate: ctx.sampleRate, frequency: frequencyAt(Date.now()) })
    pump()
    self.timer = setInterval(pump, 200)
    holdScreenAwake()
  } catch (err) {
    ctx?.close().catch(() => {})
    publish({ status: 'error', error: err.message || 'Audio playback failed.', frequency: null })
    throw err
  }
}

/** An audible beep (to confirm routing) followed by three ultrasonic bursts. */
export async function playOutputTest(profile) {
  const ctx = await openOutput()
  try {
    const output = makeOutput(ctx)
    const tone = (frequency, at, seconds, level) => playBurst(ctx, output, frequency, at, seconds, level)
    const start = ctx.currentTime + 0.05
    tone(880, start, 0.7, 0.25)
    const mid = Math.round((profile.freqMin + profile.freqMax) / 200) * 100
    for (let i = 0; i < 3; i++) tone(mid, start + 1 + i * 0.5, 0.35, profile.gain)
    await new Promise(r => setTimeout(r, 2600))
    if (ctx.state !== 'running') throw new Error('Audio output stopped during the test.')
    return { sampleRate: ctx.sampleRate, ultrasonicHz: mid }
  } finally {
    ctx.close().catch(() => {})
  }
}
