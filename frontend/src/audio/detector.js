// Microphone + FFT front end. Everything runs on the phone, so it works with no
// internet connection at all.
import { analyzeSpectrum, usableBand } from './dsp'

const FFT_SIZE = 8192
const FRAME_MS = 40

export function describeMicError(err) {
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Microphone access is blocked. Open your browser’s site settings, allow the microphone for this site, then try again.'
    case 'NotFoundError':
      return 'No microphone was found on this device.'
    case 'NotReadableError':
      return 'The microphone is being used by another app. Close that app and try again.'
    default:
      return err?.message || 'Could not open the microphone.'
  }
}

/**
 * Open the microphone and report one analysed spectrum every few milliseconds.
 * Returns { stop, sampleRate, band, analyze }.
 */
export async function openMicrophone({ freqMin, freqMax, onFrame, onError }) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error('The microphone needs a secure (https) address. Open the https link of this site.')
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      echoCancellation: false, // we want the raw signal
      noiseSuppression: false,
      autoGainControl: false,
      channelCount: 1,
    },
  })

  let ctx
  let timer
  let stopped = false
  const stop = () => {
    if (stopped) return
    stopped = true
    clearInterval(timer)
    stream.getTracks().forEach(t => t.stop())
    if (ctx && ctx.state !== 'closed') ctx.close().catch(() => {})
  }

  try {
    // Use the device's own sample rate rather than forcing one.
    ctx = new (window.AudioContext || window.webkitAudioContext)()
    if (ctx.state === 'suspended') await ctx.resume()

    const band = usableBand(freqMin, freqMax, ctx.sampleRate)
    if (!band) {
      throw new Error(`This microphone samples at ${ctx.sampleRate} Hz, which cannot capture the classroom signal.`)
    }

    const analyser = ctx.createAnalyser()
    analyser.fftSize = FFT_SIZE
    analyser.smoothingTimeConstant = 0
    const highPass = ctx.createBiquadFilter()
    highPass.type = 'highpass'
    highPass.frequency.value = 15000
    highPass.Q.value = 0.5
    ctx.createMediaStreamSource(stream).connect(highPass)
    highPass.connect(analyser)

    const data = new Float32Array(analyser.frequencyBinCount)
    const analyze = (search) => analyzeSpectrum(data, ctx.sampleRate, FFT_SIZE, band, search)

    stream.getAudioTracks()[0].addEventListener('ended', () => {
      stop()
      onError?.(new Error('The microphone stopped. Tap to try again.'))
    })

    const startedAt = performance.now()
    timer = setInterval(() => {
      if (ctx.state === 'suspended') { ctx.resume().catch(() => {}); return }
      // Skip the first moment while the analyser buffer fills.
      if (performance.now() - startedAt < 300) return
      analyser.getFloatFrequencyData(data)
      onFrame(analyze(), analyze)
    }, FRAME_MS)

    return { stop, sampleRate: ctx.sampleRate, band }
  } catch (err) {
    stop()
    throw err
  }
}
