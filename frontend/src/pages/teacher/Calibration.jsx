import React, { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import Sidebar from '../../components/common/Sidebar'
import { MODES, loadSettings, clampProfile } from '../../audio/profiles'
import { POSITIONS, ATTEMPTS, measureAtPosition, statusFor } from '../../audio/calibration'
import { describeMicError } from '../../audio/detector'
import { useUltrasonicEmitter } from '../../hooks/useUltrasonic'

const STORE = 'calibrationResults.v1'
const FREQUENCIES = [17500, 18000, 18500, 19000, 19500, 20000, 20500, 21000, 21500]
const load = () => { try { return JSON.parse(localStorage.getItem(STORE)) || [] } catch { return [] } }

export default function Calibration() {
  const [settings] = useState(loadSettings)
  const [mode, setMode] = useState(settings.mode)
  const [frequency, setFrequency] = useState(19000)
  const [position, setPosition] = useState('Front-centre')
  const [results, setResults] = useState(load)
  const [progress, setProgress] = useState(null)
  const abortRef = useRef(null)
  const emitter = useUltrasonicEmitter()
  const profile = clampProfile(settings.profiles[mode])
  const playingTestTone = useRef(false)
  // Something else (a live session) is using the speaker.
  const sessionSignal = emitter.isEmitting && !playingTestTone.current

  useEffect(() => () => {
    abortRef.current?.abort()
    if (playingTestTone.current) emitter.stopEmitting()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const save = (next) => {
    setResults(next)
    try { localStorage.setItem(STORE, JSON.stringify(next)) } catch { toast.error('Could not store results on this device.') }
  }

  const togglePlayback = async () => {
    if (emitter.isEmitting) { playingTestTone.current = false; emitter.stopEmitting(); return }
    try {
      await emitter.startEmitting({ mode, profile, frequencyAt: () => frequency, maxFrequency: frequency })
      playingTestTone.current = true
    } catch (err) { toast.error(err.message) }
  }

  const measure = async () => {
    const controller = new AbortController()
    abortRef.current = controller
    setProgress({ done: 0, hits: 0 })
    try {
      const result = await measureAtPosition({
        frequency, profile, signal: controller.signal,
        onProgress: (done, all) => setProgress({ done, hits: all.filter(r => r.success).length }),
      })
      if (result) {
        const row = { ...result, mode, position, frequency, thresholdDb: profile.minSnrDb, device: deviceName(), at: new Date().toISOString() }
        const key = (r) => `${r.mode}|${r.position}|${r.frequency}`
        save([row, ...results.filter(r => key(r) !== key(row))])
      }
    } catch (err) {
      toast.error(describeMicError(err))
    } finally {
      setProgress(null)
    }
  }

  const rows = results.filter(r => r.mode === mode && r.frequency === frequency)
  const rowAt = (p) => rows.find(r => r.position === p)

  const exportCsv = () => {
    const head = ['time', 'transmitter', 'position', 'testHz', 'attempts', 'successes', 'medianSnrDb', 'detectedHz', 'medianTimeMs', 'sampleRate', 'device']
    const lines = results.map(r => [r.at, r.mode, r.position, r.frequency, r.attempts, r.successes, r.medianSnrDb, r.detectedHz ?? '', r.medianTimeMs ?? '', r.sampleRate, `"${r.device}"`].join(','))
    const url = URL.createObjectURL(new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' }))
    const a = document.createElement('a')
    a.href = url
    a.download = 'calibration.csv'
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-content">
        <div className="fade-in" style={{ maxWidth: 760, margin: '0 auto' }}>
          <div className="page-head">
            <div>
              <h1>Calibration</h1>
              <p className="subtle">Measure what phones really hear in this room</p>
            </div>
            <Link to="/teacher/attendance" className="btn-ghost" style={{ textDecoration: 'none' }}>← Attendance</Link>
          </div>

          <div className="card" style={{ padding: 20, marginBottom: 14 }}>
            <div className="grid-2">
              <div>
                <label className="label">Transmitter being tested</label>
                <select className="input" value={mode} disabled={Boolean(progress) || emitter.isEmitting} onChange={e => setMode(e.target.value)}>
                  {Object.entries(MODES).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
                </select>
              </div>
              <div>
                <label className="label">Test frequency (same on both devices)</label>
                <select className="input" value={frequency} disabled={Boolean(progress) || emitter.isEmitting} onChange={e => setFrequency(Number(e.target.value))}>
                  {FREQUENCIES.map(f => <option key={f} value={f}>{f.toLocaleString()} Hz</option>)}
                </select>
              </div>
            </div>
          </div>

          <div className="card" style={{ padding: 20, marginBottom: 14 }}>
            <h3 className="card-title">1 · On the Smartboard or laptop: play the test signal</h3>
            <button className={emitter.isEmitting && !sessionSignal ? 'btn-danger' : 'btn-primary'} onClick={togglePlayback} disabled={Boolean(progress) || sessionSignal}>
              {emitter.isEmitting && !sessionSignal ? '■ Stop test signal' : '▶ Play test signal'}
            </button>
            {sessionSignal && <div className="notice notice-warn">An attendance session is transmitting. Stop it on Live Attendance before calibrating.</div>}
            {emitter.error && <div className="notice notice-bad">{emitter.error}</div>}
            <p className="hint">Keep the volume exactly as you will use it in class.</p>
          </div>

          <div className="card" style={{ padding: 20, marginBottom: 14 }}>
            <h3 className="card-title">2 · On a phone: stand at a position and measure</h3>
            <div className="position-grid">
              {POSITIONS.map(p => {
                const status = statusFor(rowAt(p), rowAt(p)?.thresholdDb)
                return (
                  <button key={p} type="button" disabled={Boolean(progress)} aria-pressed={position === p}
                    className={`position ${position === p ? 'selected' : ''}`} onClick={() => setPosition(p)}>
                    <span>{p}</span>
                    <span className={`chip ${status.tone}`}>{status.label}</span>
                  </button>
                )
              })}
            </div>
            <p className="hint">Front is the end with the board.</p>
            {progress ? (
              <div className="notice notice-info">
                Measuring at {position}: attempt {Math.min(progress.done + 1, ATTEMPTS)} of {ATTEMPTS} · {progress.hits} detected so far
                <button className="btn-sm del" style={{ marginLeft: 10 }} onClick={() => abortRef.current?.abort()}>Stop</button>
              </div>
            ) : (
              <button className="btn-primary" onClick={measure} disabled={emitter.isEmitting} style={{ marginTop: 10 }}>
                🎤 Measure at {position}
              </button>
            )}
          </div>

          <div className="card" style={{ padding: 20, marginBottom: 14 }}>
            <h3 className="card-title">Results · {MODES[mode].short} · {frequency.toLocaleString()} Hz</h3>
            <p className="hint">
              {rows.length} of {POSITIONS.length} positions measured on this device. Positions not measured are unknown; coverage of the room is only shown where you tested.
            </p>
            {rows.length > 0 && (
              <div style={{ overflowX: 'auto' }}>
                <table className="data-table">
                  <thead><tr><th>Position</th><th>Detected</th><th>SNR</th><th>Frequency</th><th>Time</th><th>Sample rate</th><th>Status</th></tr></thead>
                  <tbody>
                    {POSITIONS.filter(rowAt).map(p => {
                      const r = rowAt(p)
                      const status = statusFor(r, r.thresholdDb)
                      return (
                        <tr key={p}>
                          <td>{p}</td>
                          <td className="mono">{r.successes}/{r.attempts}</td>
                          <td className="mono">{r.medianSnrDb} dB</td>
                          <td className="mono">{r.detectedHz ? `${r.detectedHz.toLocaleString()} Hz` : '—'}</td>
                          <td className="mono">{r.medianTimeMs ? `${(r.medianTimeMs / 1000).toFixed(1)} s` : '—'}</td>
                          <td className="mono">{r.sampleRate}</td>
                          <td><span className={`chip ${status.tone}`}>{status.label}</span></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <button className="btn-ghost" onClick={exportCsv} disabled={!results.length}>↓ Download all results (CSV)</button>
              <button className="btn-ghost" disabled={!results.length}
                onClick={() => { if (window.confirm('Delete all calibration results on this device?')) save([]) }}>Clear</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}

function deviceName() {
  const ua = navigator.userAgent
  const inBrackets = ua.match(/\(([^)]+)\)/)?.[1] || 'unknown device'
  return inBrackets.replace(/[",]/g, ' ').slice(0, 80)
}
