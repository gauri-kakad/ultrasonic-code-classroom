import { useRef, useState, useCallback, useEffect, useSyncExternalStore } from 'react'
import { openMicrophone } from '../audio/detector'
import { createConfirmer } from '../audio/dsp'
import { DEFAULT_PROFILE } from '../audio/profiles'
import { getTransmitterState, subscribeTransmitter, startTransmitter, stopTransmitter } from '../audio/transmitter'

/**
 * Student-side detector. Detects any clear, stable tone inside the session's
 * band; the server decides whether it was the right one.
 */
export const useUltrasonicDetector = () => {
  const [status, setStatus] = useState('idle') // idle | starting | calibrating | listening | detected | error
  const [quality, setQuality] = useState(0)    // 0..1, how close the strongest tone is to the threshold
  const micRef = useRef(null)
  const runRef = useRef(0)

  const stopListening = useCallback(() => {
    runRef.current++
    micRef.current?.stop()
    micRef.current = null
    setStatus('idle')
    setQuality(0)
  }, [])

  const startListening = useCallback(async ({ detection, onDetect, onError }) => {
    stopListening()
    const run = runRef.current
    const params = { ...DEFAULT_PROFILE, ...detection }
    const confirmer = createConfirmer(params)
    let frames = 0
    setStatus('starting')
    try {
      const mic = await openMicrophone({
        freqMin: params.freqMin,
        freqMax: params.freqMax,
        onError: (err) => { if (run === runRef.current) { setStatus('error'); onError?.(err) } },
        onFrame: (frame) => {
          if (run !== runRef.current) return
          frames++
          if (frames === 12) setStatus('listening')
          if (frames % 4 === 0) setQuality(Math.max(0, Math.min(1, (frame.snrDb - 6) / confirmer.threshold)))
          const hit = confirmer.push(frame)
          if (hit) {
            micRef.current?.stop() // release the microphone immediately
            micRef.current = null
            runRef.current++
            setStatus('detected')
            onDetect?.(hit)
          }
        },
      })
      if (run !== runRef.current) { mic.stop(); return }
      micRef.current = mic
      setStatus('calibrating')
    } catch (err) {
      setStatus('error')
      throw err
    }
  }, [stopListening])

  useEffect(() => stopListening, [stopListening])

  return { status, quality, startListening, stopListening }
}

/** Teacher-side view of the shared transmission engine. */
export const useUltrasonicEmitter = () => {
  const state = useSyncExternalStore(subscribeTransmitter, getTransmitterState)
  return {
    ...state,
    isEmitting: state.status === 'transmitting',
    startEmitting: startTransmitter,
    stopEmitting: stopTransmitter,
  }
}
