import React, { useEffect, useState } from 'react'
import { MODES, PROFILE_FIELDS, DEFAULT_PROFILE, clampProfile } from '../../audio/profiles'
import { playOutputTest } from '../../audio/transmitter'

/** Smartboard / Laptop selection, audio output test and profile settings. */
export default function TransmitterPanel({ settings, onChange, testDisabled }) {
  const [test, setTest] = useState({ state: 'idle' })
  const [devicesChanged, setDevicesChanged] = useState(false)
  const { mode, profiles } = settings
  const profile = profiles[mode]

  useEffect(() => setTest({ state: 'idle' }), [mode])

  useEffect(() => {
    const onDevices = () => setDevicesChanged(true)
    navigator.mediaDevices?.addEventListener?.('devicechange', onDevices)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onDevices)
  }, [])

  const runTest = async () => {
    setDevicesChanged(false)
    setTest({ state: 'playing' })
    try {
      const info = await playOutputTest(clampProfile(profile))
      setTest({ state: 'ask', info })
    } catch (err) {
      setTest({ state: 'failed', message: err.message || 'Audio playback failed.' })
    }
  }

  const setField = (key, value) =>
    onChange({ ...settings, profiles: { ...profiles, [mode]: { ...profile, [key]: value } } })

  return (
    <div>
      <div className="label">Transmitter</div>
      <div className="mode-grid" role="radiogroup" aria-label="Transmitter">
        {Object.entries(MODES).map(([key, m]) => (
          <button key={key} type="button" role="radio" aria-checked={mode === key}
            className={`mode-card ${mode === key ? 'selected' : ''}`}
            onClick={() => onChange({ ...settings, mode: key })}>
            <span style={{ fontSize: 24 }}>{m.icon}</span>
            <span>{m.label}</span>
          </button>
        ))}
      </div>
      <p className="hint">Sound goes to whichever output your computer has selected. With an HDMI cable that may be the Smartboard even from a laptop.</p>

      {devicesChanged && <div className="notice notice-warn">Audio devices changed. Run the audio test again.</div>}

      <div style={{ marginTop: 12 }}>
        <button type="button" className="btn-ghost" onClick={runTest} disabled={testDisabled || test.state === 'playing'}>
          {test.state === 'playing' ? 'Playing test sound…' : '🔈 Test audio output'}
        </button>
        {testDisabled && <span className="hint" style={{ marginLeft: 10 }}>Stop the transmission to test.</span>}
      </div>

      {test.state === 'ask' && (
        <div className="notice notice-info">
          Did you hear one beep from the {MODES[mode].short} speakers?
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button type="button" className="btn-sm edit" onClick={() => setTest({ ...test, state: 'passed' })}>Yes</button>
            <button type="button" className="btn-sm del" onClick={() => setTest({ state: 'failed', message: 'No sound heard. Check the selected output device and volume in your computer’s sound settings (and the HDMI audio setting), then test again.' })}>No</button>
          </div>
        </div>
      )}
      {test.state === 'passed' && (
        <div className="notice notice-good">
          Audio output works. Three silent ultrasonic bursts at {test.info.ultrasonicHz.toLocaleString()} Hz were also sent;
          only a phone can tell whether they arrive, so check with Calibration.
        </div>
      )}
      {test.state === 'failed' && <div className="notice notice-bad">{test.message}</div>}

      <details style={{ marginTop: 14 }}>
        <summary className="hint" style={{ cursor: 'pointer' }}>{MODES[mode].short} profile settings</summary>
        <div className="field-grid">
          {PROFILE_FIELDS.map(f => (
            <label key={f.key} className="hint">
              {f.label}
              <input className="input" type="number" min={f.min} max={f.max} step={f.step}
                value={profile[f.key]}
                onChange={e => setField(f.key, e.target.value)}
                onBlur={() => onChange({ ...settings, profiles: { ...profiles, [mode]: clampProfile(profile) } })} />
            </label>
          ))}
        </div>
        <button type="button" className="btn-sm edit" style={{ marginTop: 10 }}
          onClick={() => onChange({ ...settings, profiles: { ...profiles, [mode]: { ...DEFAULT_PROFILE } } })}>
          Reset to defaults
        </button>
        <p className="hint">Frequency range and detection settings apply to the next session you start.</p>
      </details>
    </div>
  )
}
