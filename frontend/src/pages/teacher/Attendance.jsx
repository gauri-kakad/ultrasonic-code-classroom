import React, { useState, useEffect, useRef, useCallback } from 'react'
import { Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import Sidebar from '../../components/common/Sidebar'
import TransmitterPanel from '../../components/teacher/TransmitterPanel'
import { useUltrasonicEmitter } from '../../hooks/useUltrasonic'
import { MODES, loadSettings, saveSettings, clampProfile } from '../../audio/profiles'
import { getSocket } from '../../utils/socket'
import { roundIndexAt, frequencySource } from '../../utils/schedule'
import api from '../../utils/api'

const CACHE = 'teacherSession' // lets a refresh without internet keep transmitting
const PENDING_END = 'pendingSessionEnd'
const POLL_MS = 8000
// Remembers a deliberate stop, so returning to this page does not restart it.
let pausedSessionId = null

const readJson = (key) => { try { return JSON.parse(localStorage.getItem(key)) } catch { return null } }

const SYNC_LABEL = {
  confirmed: ['✓ Confirmed', 'chip-good'],
  awaiting: ['Awaiting phone', 'chip-warn'],
  rejected: ['Rejected', 'chip-bad'],
  none: ['Not joined', ''],
}

export default function TeacherAttendance() {
  const [classes, setClasses] = useState([])
  const [subjects, setSubjects] = useState([])
  const [registered, setRegistered] = useState(null)
  const [selectedClass, setSelectedClass] = useState('')
  const [selectedSubject, setSelectedSubject] = useState('')
  const [settings, setSettings] = useState(loadSettings)
  const [session, setSession] = useState(null)
  const [ended, setEnded] = useState(false)
  const [offset, setOffset] = useState(0)
  const [live, setLive] = useState(null)
  const [recent, setRecent] = useState([])
  const [reachable, setReachable] = useState(true)
  const [online, setOnline] = useState(navigator.onLine)
  const [loading, setLoading] = useState(false)
  const [now, setNow] = useState(Date.now())
  const emitter = useUltrasonicEmitter()
  const sessionRef = useRef(null)
  sessionRef.current = session && !ended ? session : null

  const changeSettings = (next) => { setSettings(next); saveSettings(next) }

  const transmit = useCallback(async (target, serverOffset, mode, profiles) => {
    pausedSessionId = null
    try {
      await emitter.startEmitting({
        mode,
        profile: clampProfile(profiles[mode]),
        frequencyAt: frequencySource(target, serverOffset),
        maxFrequency: Math.max(...target.rounds.map(r => r.frequency)),
        onFinished: () => toast('The session reached its time limit and stopped.'),
      })
      return true
    } catch (err) {
      toast.error(err.message)
      return false
    }
  }, [emitter.startEmitting])

  const refresh = useCallback(async () => {
    const waitingEnd = localStorage.getItem(PENDING_END)
    try {
      if (waitingEnd) {
        try {
          await api.put(`/sessions/${waitingEnd}/end`)
        } catch (err) {
          const status = err.response?.status
          if (!status || status >= 500 || status === 429) throw err // try again later
        }
        localStorage.removeItem(PENDING_END)
      }
      // Fetched on every refresh so a page opened offline fills in later.
      const [events, students, options] = await Promise.all([
        api.get('/sessions/recent-events'),
        api.get('/teacher/students'),
        api.get('/teacher/classes'),
      ])
      setClasses(options.data.classes || [])
      setSubjects(options.data.subjects || [])
      setRecent(events.data.events || [])
      setRegistered(students.data.students?.length ?? 0)
      const id = session?.sessionId
      if (id) {
        const res = await api.get(`/sessions/${id}/attendance`)
        setLive(res.data)
        // Ended from another device, or by the time limit.
        const over = !res.data.session.isActive || Date.parse(res.data.session.endsAt) <= res.data.serverTime
        if (over && sessionRef.current?.sessionId === id) {
          emitter.stopEmitting()
          localStorage.removeItem(CACHE)
          setEnded(true)
        }
      }
      setReachable(true)
    } catch (err) {
      if (!err.response) setReachable(false)
    }
  }, [session?.sessionId, emitter.stopEmitting])

  // Resume an active session on page load.
  useEffect(() => {
    const resume = (found, serverOffset) => {
      setSession(found)
      setOffset(serverOffset)
      setSelectedClass(found.class)
      setSelectedSubject(found.subject)
      const socket = getSocket()
      socket?.emit('teacher:join-session', { sessionId: found.sessionId })
      // Already running if the teacher only switched pages.
      if (emitter.status === 'stopped' && pausedSessionId !== found.sessionId) {
        const saved = loadSettings()
        transmit(found, serverOffset, found.transmitter?.mode || saved.mode, saved.profiles)
      }
    }

    api.get('/sessions/active').then(r => {
      const found = r.data.session
      if (found && localStorage.getItem(PENDING_END) !== found.sessionId) {
        const serverOffset = r.data.serverTime - Date.now()
        localStorage.setItem(CACHE, JSON.stringify({ session: found, serverOffset }))
        resume(found, serverOffset)
      } else {
        localStorage.removeItem(CACHE)
        emitter.stopEmitting()
      }
    }).catch(err => {
      if (err.response) return
      setReachable(false)
      const cached = readJson(CACHE)
      if (cached && Date.parse(cached.session.endsAt) > Date.now() + cached.serverOffset) {
        resume(cached.session, cached.serverOffset)
      }
    })
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Live updates: socket events, with polling as the fallback.
  useEffect(() => {
    refresh()
    const poll = setInterval(refresh, POLL_MS)
    let debounce
    const soon = () => { clearTimeout(debounce); debounce = setTimeout(refresh, 400) }
    const onUpdate = (data) => {
      toast.success(`${data.name} marked present${data.capturedOffline ? ' (synced from offline)' : ''}`, { duration: 2500 })
      soon()
    }
    const onEnded = ({ sessionId }) => {
      if (sessionRef.current?.sessionId === sessionId) {
        emitter.stopEmitting()
        localStorage.removeItem(CACHE)
        setEnded(true)
      }
    }
    const onOnline = () => { setOnline(true); soon() }
    const onOffline = () => setOnline(false)
    const rejoin = () => {
      const current = sessionRef.current
      if (current) getSocket()?.emit('teacher:join-session', { sessionId: current.sessionId })
      soon()
    }
    const socket = getSocket()
    socket?.on('session:attendance-update', onUpdate)
    socket?.on('session:attendance-rejected', soon)
    socket?.on('session:ended', onEnded)
    socket?.on('connect', rejoin)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      clearInterval(poll)
      clearTimeout(debounce)
      socket?.off('session:attendance-update', onUpdate)
      socket?.off('session:attendance-rejected', soon)
      socket?.off('session:ended', onEnded)
      socket?.off('connect', rejoin)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [refresh, emitter.stopEmitting])

  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 500)
    return () => clearInterval(tick)
  }, [])

  const startSession = async () => {
    if (!selectedClass || !selectedSubject) { toast.error('Select class and subject first'); return }
    setLoading(true)
    const { mode, profiles } = settings
    try {
      const res = await api.post('/sessions/start', {
        class: selectedClass, subject: selectedSubject,
        transmitter: { mode, profile: clampProfile(profiles[mode]) },
      })
      const created = res.data.session
      const serverOffset = res.data.serverTime - Date.now()
      localStorage.removeItem(PENDING_END)
      localStorage.setItem(CACHE, JSON.stringify({ session: created, serverOffset }))
      setLive(null)
      setEnded(false)
      setOffset(serverOffset)
      setSession(created)
      getSocket()?.emit('teacher:join-session', { sessionId: created.sessionId })
      if (await transmit(created, serverOffset, mode, profiles)) toast.success('Session started. Transmitting.')
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not start. Starting a session needs an internet connection.')
    } finally { setLoading(false) }
  }

  const endSession = async () => {
    const id = session.sessionId
    emitter.stopEmitting()
    localStorage.removeItem(CACHE)
    setEnded(true)
    try {
      await api.put(`/sessions/${id}/end`)
      toast.success('Session ended')
    } catch {
      localStorage.setItem(PENDING_END, id)
      toast('Signal stopped. The server will be told when the connection returns.')
    }
    refresh()
  }

  const closeSummary = () => { setSession(null); setLive(null); setEnded(false) }

  const switchMode = (next) => {
    const wasRunning = emitter.isEmitting
    changeSettings(next)
    if (session && !ended && wasRunning && next.mode !== settings.mode) {
      transmit(session, offset, next.mode, next.profiles)
    }
  }

  const connected = online && reachable
  const round = session && !ended ? session.rounds[roundIndexAt(session, now + offset)] : null
  const nextRound = round ? session.rounds[round.index + 1] : null
  const changesAt = round ? Date.parse(nextRound ? nextRound.startsAt : session.endsAt) : 0
  const secondsLeft = round ? Math.max(0, Math.round((changesAt - now - offset) / 1000)) : 0

  const list = live?.list || []
  const total = live?.totalCount ?? 0
  const confirmed = live?.presentCount ?? 0
  const awaiting = live?.awaitingCount ?? 0
  const rejected = live?.rejectedCount ?? 0
  const pct = total ? Math.round((confirmed / total) * 100) : 0

  const txText = {
    transmitting: ['● Transmitting', 'chip-good'],
    starting: ['Starting…', 'chip-info'],
    stopped: ['○ Not transmitting', 'chip-warn'],
    error: ['⚠ Audio problem', 'chip-bad'],
  }[emitter.status]

  return (
    <div className="app-shell">
      <Sidebar />
      <div className="main-content">
        <div className="fade-in">
          <div className="page-head">
            <div>
              <h1>Live Attendance</h1>
              <p className="subtle">{registered ?? '—'} students registered with you</p>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <span className={`chip ${connected ? 'chip-good' : 'chip-warn'}`}>{connected ? '● Server connected' : '● Server unreachable'}</span>
              <Link to="/teacher/calibration" className="btn-ghost" style={{ textDecoration: 'none' }}>📏 Calibration</Link>
            </div>
          </div>

          {!connected && (
            <div className="notice notice-warn">
              {session && !ended
                ? 'The signal keeps transmitting and rotating from the saved schedule. Counts will update when the connection returns.'
                : 'Starting a new session needs an internet connection.'}
            </div>
          )}

          {!session ? (
            <div className="card" style={{ padding: 24, maxWidth: 640, marginBottom: 20 }}>
              <h3 className="card-title">Start attendance session</h3>
              <div className="grid-2" style={{ marginBottom: 18 }}>
                <div>
                  <label className="label">Class</label>
                  <select className="input" value={selectedClass} onChange={e => setSelectedClass(e.target.value)}>
                    <option value="">Choose class...</option>
                    {classes.map(c => <option key={c} value={c}>{c}</option>)}
                  </select>
                  {classes.length === 0 && <p className="hint">⚠ Add students first</p>}
                </div>
                <div>
                  <label className="label">Subject</label>
                  <input className="input" list="subject-list" placeholder="Choose or type a subject" value={selectedSubject} onChange={e => setSelectedSubject(e.target.value)} />
                  <datalist id="subject-list">{subjects.map(s => <option key={s} value={s} />)}</datalist>
                </div>
              </div>
              <TransmitterPanel settings={settings} onChange={switchMode} />
              <button className="btn-primary btn-lg" onClick={startSession} disabled={loading || !selectedClass || !selectedSubject} style={{ marginTop: 18 }}>
                {loading ? 'Starting…' : '▶ Start attendance session'}
              </button>
            </div>
          ) : (
            <>
              <div className="session-banner" style={{ marginBottom: 18 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 14 }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 16 }}>{ended ? 'Session ended' : 'Session active'} · {session.class} · {session.subject}</div>
                    {ended ? (
                      <p className="hint">Records saved on offline phones can still arrive and will appear here.</p>
                    ) : (
                      <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
                        <span className={`chip ${txText[1]}`}>{txText[0]}</span>
                        <span className="chip">{MODES[emitter.mode || settings.mode].short}</span>
                        <span className="chip mono">{round.frequency.toLocaleString()} Hz</span>
                        <span className="chip mono">next change in {secondsLeft}s</span>
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {ended ? (
                      <button className="btn-primary" onClick={closeSummary}>New session</button>
                    ) : (
                      <>
                        {emitter.isEmitting
                          ? <button className="btn-ghost" onClick={() => { pausedSessionId = session.sessionId; emitter.stopEmitting() }}>⏸ Stop transmission</button>
                          : <button className="btn-primary" onClick={() => transmit(session, offset, settings.mode, settings.profiles)}>▶ Start transmission</button>}
                        <button className="btn-danger" onClick={endSession}>■ End session</button>
                      </>
                    )}
                  </div>
                </div>
                {!ended && emitter.error && <div className="notice notice-bad">{emitter.error}</div>}
              </div>

              <div className="stat-row">
                {[
                  ['Class size', total, ''],
                  ['Confirmed', confirmed, 'green'],
                  ['Awaiting sync', awaiting, 'amber'],
                  ['Rejected', rejected, 'red'],
                ].map(([label, value, tone]) => (
                  <div key={label} className={`stat-card ${tone}`}>
                    <div className="label">{label}</div>
                    <div style={{ fontSize: 28, fontWeight: 700 }}>{live ? value : '—'}</div>
                  </div>
                ))}
              </div>
              <p className="hint" style={{ marginBottom: 14 }}>
                “Awaiting sync” = the phone downloaded this session but the server has received nothing yet. It may hold a saved record, or the student may not have answered. Only “Confirmed” counts as present.
              </p>

              <div className="grid-2">
                {!ended && (
                  <div className="card" style={{ padding: 22 }}>
                    <div className="label">📺 Students must select</div>
                    <div style={{ display: 'flex', gap: 10, margin: '14px 0' }}>
                      {session.pattern.options.map(opt => {
                        const correct = opt.id === round.correctId
                        return (
                          <div key={opt.id} className={`board-option ${correct ? 'correct' : ''}`}>
                            {correct && <div className="board-flag">✓ Correct</div>}
                            <div style={{ fontSize: 30, marginBottom: 6 }}>{opt.icon}</div>
                            <div style={{ fontWeight: 700, fontSize: 18 }}>{opt.id}</div>
                            <div className="hint">{opt.label}</div>
                          </div>
                        )
                      })}
                    </div>
                    <p className="hint">The answer and tone change about every 105 seconds.</p>
                    <hr className="divider" />
                    <TransmitterPanel settings={settings} onChange={switchMode} testDisabled={emitter.isEmitting} />
                  </div>
                )}

                <div className="card" style={{ padding: 22 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <h3 className="card-title" style={{ margin: 0 }}>Class list</h3>
                    <div className="mono" style={{ fontSize: 20, color: 'var(--accent)', fontWeight: 700 }}>{confirmed}/{total}</div>
                  </div>
                  <div className="progress-track" style={{ marginBottom: 14 }}>
                    <div className="progress-fill" style={{ width: `${pct}%`, background: 'var(--accent)' }} />
                  </div>
                  <div style={{ maxHeight: 420, overflowY: 'auto' }}>
                    {list.map(s => (
                      <div key={s.studentId} className="row">
                        <div>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>{s.name}</div>
                          <div className="mono muted" style={{ fontSize: 11 }}>{s.rollNumber}{s.capturedOffline ? ' · synced from offline' : ''}</div>
                        </div>
                        <span className={`chip ${SYNC_LABEL[s.syncState][1]}`}>{SYNC_LABEL[s.syncState][0]}</span>
                      </div>
                    ))}
                    {list.length === 0 && <p className="hint" style={{ textAlign: 'center', padding: 20 }}>{live ? 'No students in this class.' : 'Loading student list…'}</p>}
                  </div>
                </div>
              </div>
            </>
          )}

          <div className="card" style={{ padding: 22, marginTop: 18 }}>
            <h3 className="card-title">Recent confirmed attendance</h3>
            {recent.length === 0 && <p className="hint">Nothing yet.</p>}
            {recent.slice(0, 8).map(e => (
              <div key={e.id} className="row">
                <div>
                  <div style={{ fontWeight: 600, fontSize: 13 }}>{e.name} <span className="mono muted">{e.rollNumber}</span></div>
                  <div className="hint">{e.subject} · {e.class} · marked {new Date(e.markedAt).toLocaleTimeString()}, received {new Date(e.receivedAt).toLocaleTimeString()}</div>
                </div>
                <span className={`chip ${e.capturedOffline ? 'chip-info' : 'chip-good'}`}>{e.capturedOffline ? 'Synced later' : 'Live'}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
