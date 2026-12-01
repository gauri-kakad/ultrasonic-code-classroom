// Detector tests on synthesised audio. The spectrum is computed the way the
// Web Audio AnalyserNode does it: Blackman window, |X|/N, then dB.
// This checks the maths, not real speakers, microphones or rooms.
import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeSpectrum, createConfirmer, usableBand } from '../src/audio/dsp.js'
import { burstSamples } from '../src/audio/transmitter.js'

const N = 8192

let seed = 1
const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
const gaussian = () => Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random())

function fft(re, im) {
  for (let i = 1, j = 0; i < N; i++) {
    let bit = N >> 1
    for (; j & bit; bit >>= 1) j ^= bit
    j ^= bit
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]] }
  }
  for (let len = 2; len <= N; len <<= 1) {
    const ang = -2 * Math.PI / len
    for (let i = 0; i < N; i += len) {
      for (let k = 0; k < len / 2; k++) {
        const wr = Math.cos(ang * k), wi = Math.sin(ang * k)
        const a = i + k, b = a + len / 2
        const tr = re[b] * wr - im[b] * wi, ti = re[b] * wi + im[b] * wr
        re[b] = re[a] - tr; im[b] = im[a] - ti
        re[a] += tr; im[a] += ti
      }
    }
  }
}

function spectrum({ sampleRate, tones = [], noise = 0.001, t0 = 0 }) {
  const re = new Float64Array(N), im = new Float64Array(N)
  for (let n = 0; n < N; n++) {
    let x = noise * gaussian()
    for (const { f, a } of tones) x += a * Math.sin(2 * Math.PI * f * (t0 + n / sampleRate))
    const w = 0.42 - 0.5 * Math.cos(2 * Math.PI * n / N) + 0.08 * Math.cos(4 * Math.PI * n / N)
    re[n] = x * w
  }
  fft(re, im)
  return Float32Array.from({ length: N / 2 }, (_, k) => 20 * Math.log10(Math.hypot(re[k], im[k]) / N))
}

function listen(opts, frames, confirmer = createConfirmer()) {
  const band = usableBand(18000, 21900, opts.sampleRate)
  for (let i = 0; i < frames; i++) {
    const frame = analyzeSpectrum(spectrum({ ...opts, t0: i * 0.04 }), opts.sampleRate, N, band)
    const hit = confirmer.push(frame)
    if (hit) return { ...hit, frames: i + 1 }
  }
  return null
}

test('measures the tone to within 10 Hz at 44.1 and 48 kHz', () => {
  for (const sampleRate of [44100, 48000]) {
    for (const f of [18000, 18730, 19500, 20400, 21500]) {
      const hit = listen({ sampleRate, tones: [{ f, a: 0.01 }] }, 20)
      assert.ok(hit, `no detection for ${f} @ ${sampleRate}`)
      assert.ok(Math.abs(hit.frequency - f) <= 10, `${f}: measured ${hit.frequency}`)
    }
  }
})

test('detects a tone that was already playing when listening started', () => {
  const hit = listen({ sampleRate: 48000, tones: [{ f: 19200, a: 0.005 }] }, 12)
  assert.ok(hit)
  assert.equal(hit.frames, 4, 'confirmed as soon as enough frames agree')
})

test('no detections from noise alone (1500 frames)', () => {
  const confirmer = createConfirmer()
  for (const noise of [0.0005, 0.01, 0.1]) {
    assert.equal(listen({ sampleRate: 48000, noise }, 500, confirmer), null)
  }
})

test('ignores silence, audible tones and single clicks', () => {
  assert.equal(listen({ sampleRate: 48000, noise: 0 }, 30), null)
  assert.equal(listen({ sampleRate: 48000, tones: [{ f: 1000, a: 0.5 }, { f: 12000, a: 0.2 }] }, 40), null)
  const confirmer = createConfirmer()
  const band = usableBand(18000, 22000, 48000)
  for (let i = 0; i < 60; i++) {
    const tones = i % 12 === 0 ? [{ f: 19000, a: 0.05 }] : [] // one frame in twelve
    assert.equal(confirmer.push(analyzeSpectrum(spectrum({ sampleRate: 48000, tones }), 48000, N, band)), null)
  }
})

test('respects the Nyquist limit', () => {
  assert.equal(usableBand(18000, 22000, 32000), null)
  const band = usableBand(18000, 22000, 44100)
  assert.ok(band.high <= 21950 && band.high > 21800)
})

test('transmitted bursts keep full level right up to 21.9 kHz', () => {
  for (const sampleRate of [44100, 48000]) {
    for (const f of [18000, 20000, 21000, 21900]) {
      const data = burstSamples(sampleRate, f, 0.6, 0.6)
      const middle = data.subarray(2000, data.length - 2000)
      const rms = Math.sqrt(middle.reduce((sum, x) => sum + x * x, 0) / middle.length)
      assert.ok(Math.abs(rms * Math.SQRT2 - 0.6) < 0.01, `${f}@${sampleRate}: ${rms * Math.SQRT2}`)
      assert.equal(data[0], 0)
    }
  }
})
