import React, { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import toast from 'react-hot-toast'
import Sidebar from '../../components/common/Sidebar'
import SavedRecords from '../../components/student/SavedRecords'
import { useUltrasonicDetector } from '../../hooks/useUltrasonic'
import { describeMicError } from '../../audio/detector'
import { isPending } from '../../offline/queue'
import { useSync } from '../../offline/SyncProvider'
import { useAuth } from '../../context/AuthContext'

const LISTEN_TIMEOUT_MS = 180000 // 3 minutes
const CHOICE_WINDOW_MS = 4 * 60000

function Status({ icon, title, tone, children }) {
  return (
    <div role="status" aria-live="polite">
      <div className={`status-icon ${tone || ''}`}>{icon}</div>
      <h3 className="status-title">{title}</h3>
      {children}
    </div>
  )
}

export default function StudentMarkAttendance() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const { events, tickets, loaded, record, enrolment, rollNumber, saveRollNumber, connected } = useSync()
  const { status: micStatus, quality, startListening, stopListening } = useUltrasonicDetector()

  const [phase, setPhase] = useState('idle') // idle | mic | listening | detected | select | saving
  const [detection, setDetection] = useState(null) // { entry, frequency, at }
  const [error, setError] = useState('')
  const [dismissed, setDismissed] = useState(null)
  const [lastSessionId, setLastSessionId] = useState(null)
  const timers = useRef([])

  const entry = tickets[0] || null
  const focusId = entry?.sessionId || lastSessionId || events.find(isPending)?.sessionId
  const newest = events.find(e => e.sessionId === focusId)
  const current = newest?.eventId === dismissed ? undefined : newest

  const clearTimers = () => { timers.current.forEach(clearTimeout); timers.current = [] }

  const reset = useCallback(() => {
    clearTimers()
    stopListening()
    setPhase('idle')
    setDetection(null)
  }, [stopListening])

  useEffect(() => clearTimers, [])

  // The teacher ended the session while we were still listening.
  useEffect(() => {
    if ((phase === 'mic' || phase === 'listening') && loaded && !entry) {
      reset()
      toast('Session ended by teacher', { icon: '🔔' })
    }
  }, [entry, loaded, phase, reset])

  const startDetection = async () => {
    if (!entry) return
    setError('')
    if (current) setDismissed(current.eventId)
    setDetection(null)
    setPhase('mic')
    clearTimers()
    try {
      await startListening({
        detection: entry.detection,
        onDetect: ({ frequency }) => {
          clearTimers()
          setDetection({ entry, frequency, at: Date.now() + entry.serverOffset })
          setPhase('detected')
          navigator.vibrate?.(80)
          timers.current.push(setTimeout(() => setPhase('select'), 700))
        },
        onError: (err) => { setError(describeMicError(err)); setPhase('idle') },
      })
      setPhase('listening')
      timers.current.push(setTimeout(() => {
        stopListening()
        setPhase('idle')
        setError('Signal not detected. Move closer to the speaker, point the phone towards it, and try again.')
      }, LISTEN_TIMEOUT_MS))
    } catch (err) {
      setPhase('idle')
      setError(describeMicError(err))
    }
  }

  const choose = async (optionId) => {
    if (Date.now() + detection.entry.serverOffset - detection.at > CHOICE_WINDOW_MS) {
      reset()
      setError('Too much time passed since the signal was detected. Listen again.')
      return
    }
    setPhase('saving')
    try {
      const saved = await record({
        entry: detection.entry,
        selectedOptionId: optionId,
        detectedFrequency: detection.frequency,
        detectedAt: detection.at,
      })
      setLastSessionId(saved.sessionId)
      setPhase('idle')
    } catch (err) {
      console.error(err)
      setPhase('select')
      toast.error('Could not save on this phone. Tap your choice again.')
    }
  }

  const retryRejected = () => {
    setDismissed(current.eventId)
    // A wrong tap can be corrected without listening again.
    if (current.code === 'WRONG_SELECTION' && detection
      && Date.now() + detection.entry.serverOffset - detection.at < CHOICE_WINDOW_MS) {
      setPhase('select')
    } else {
      startDetection()
    }
  }

  const listeningLabel = micStatus === 'calibrating' ? 'Checking background noise…' : 'Listening for ultrasonic signal'
  const canRetry = current?.status === 'rejected' && entry?.sessionId === current.sessionId
    && (current.retryAllowed || current.code === 'SIGNAL_MISMATCH')

  let body
  if (phase === 'mic') {
    body = (
      <Status icon="🎤" title="Microphone permission required">
        <p className="status-text">Tap <b>Allow</b> when your browser asks to use the microphone.</p>
        <button className="btn-ghost" onClick={reset}>Cancel</button>
      </Status>
    )
  } else if (phase === 'listening') {
    body = (
      <Status icon="📡" tone="pulse" title={listeningLabel}>
        <p className="status-text">Keep this screen open and point your phone towards the speaker.</p>
        <div className="progress-track" style={{ height: 8, marginBottom: 6 }}>
          <div className="progress-fill" style={{ width: `${Math.round(quality * 100)}%`, background: quality > 0.8 ? 'var(--accent)' : 'var(--info)', transition: 'width 0.15s' }} />
        </div>
        <p className="hint" style={{ marginBottom: 16 }}>Signal level</p>
        <button className="btn-ghost" onClick={reset}>Cancel</button>
      </Status>
    )
  } else if (phase === 'detected') {
    body = (
      <Status icon="🎯" tone="good" title="Signal detected">
        <p className="status-text">Getting your answer options…</p>
      </Status>
    )
  } else if ((phase === 'select' || phase === 'saving') && detection) {
    body = (
      <div>
        <h3 className="status-title">Select the correct answer</h3>
        <p className="status-text">Look at your teacher’s screen and tap the highlighted option.</p>
        <div style={{ display: 'flex', gap: 10 }}>
          {detection.entry.options.map(opt => (
            <button key={opt.id} className="option-button" disabled={phase === 'saving'} onClick={() => choose(opt.id)}>
              <div style={{ fontSize: 34, marginBottom: 8 }}>{opt.icon}</div>
              <div style={{ fontSize: 20, fontWeight: 700 }}>{opt.id}</div>
              <div style={{ fontSize: 12, color: 'var(--text3)', marginTop: 4 }}>{opt.label}</div>
            </button>
          ))}
        </div>
        <p className="hint" style={{ marginTop: 14 }}>A wrong choice will not mark you present.</p>
      </div>
    )
  } else if (current?.status === 'confirmed' || (!current && entry?.alreadyMarked)) {
    body = (
      <Status icon="✅" tone="good" title="Attendance confirmed by server">
        <p className="status-text">{current?.subject || entry.subject} · Class {current?.class || entry.class}</p>
        <button className="btn-ghost" onClick={() => navigate('/student')}>Back to dashboard</button>
      </Status>
    )
  } else if (current && isPending(current)) {
    body = current.status === 'sending' && !current.attempts ? (
      <Status icon="⏳" title="Sending to the server…">
        <p className="status-text">Your answer is saved on this phone while we wait for the server.</p>
      </Status>
    ) : (
      <Status icon="💾" tone="warn" title="Attendance saved on this phone">
        <p className="status-text"><b>Waiting for internet synchronization.</b> It is not confirmed yet.</p>
        <p className="status-text">It will be sent automatically. If you close the app, open it again when you have internet.</p>
      </Status>
    )
  } else if (current?.status === 'rejected') {
    body = (
      <Status icon="✖" tone="bad" title="Attendance not accepted">
        <p className="status-text">{current.message}</p>
        {canRetry && <button className="btn-primary" onClick={retryRejected}>Try again</button>}
      </Status>
    )
  } else if (entry) {
    body = (
      <Status icon="🎓" title="Session ready">
        <p className="status-text">Tap below, then point your phone towards the classroom speaker.</p>
        <p className="hint" style={{ marginBottom: 18 }}>✓ This phone is prepared. It still works if the internet drops.</p>
        <button className="btn-primary btn-lg" onClick={startDetection}>Start listening</button>
      </Status>
    )
  } else {
    body = (
      <Status icon="📶" title="Waiting for teacher’s session">
        <p className="status-text">
          {connected
            ? 'Keep this page open. It updates when your teacher starts a session.'
            : 'Connect to the internet for a moment after your teacher starts, so this phone can download the session. After that you can go offline.'}
        </p>
      </Status>
    )
  }

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-content">
        <div className="fade-in" style={{ maxWidth: 560, margin: '0 auto' }}>
          <div className="page-head">
            <div>
              <h1>Mark Attendance</h1>
              {entry && <p className="subtle">{entry.subject} · Class {entry.class}</p>}
            </div>
            <span className={`chip ${connected ? 'chip-good' : 'chip-warn'}`}>{connected ? '● Online' : '● Offline'}</span>
          </div>

          {!connected && (
            <div className="notice notice-warn">No connection. You can still mark attendance for a session this phone has already downloaded.</div>
          )}

          {!user?.rollNumber && (
            <div className="card" style={{ padding: 18, marginBottom: 14 }}>
              <label className="label" htmlFor="roll">Your roll number</label>
              <input id="roll" className="input" placeholder="e.g. CS2024001" value={rollNumber} onChange={e => saveRollNumber(e.target.value)} />
              <p className="hint">Must exactly match what your teacher registered.</p>
            </div>
          )}

          {enrolment && !enrolment.enrolled && enrolment.rollNumber && (
            <div className="notice notice-bad">No student record found for roll number “{enrolment.rollNumber}”. Ask your teacher to check it.</div>
          )}

          {error && <div className="notice notice-bad">{error}</div>}

          <div className="card" style={{ padding: 28, textAlign: 'center', marginBottom: 14 }}>{body}</div>

          <SavedRecords events={events} />
        </div>
      </div>
    </div>
  )
}
