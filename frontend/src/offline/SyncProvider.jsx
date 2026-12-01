// Keeps a signed-in student's phone prepared and synchronised, on every page.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { useAuth } from '../context/AuthContext'
import { getSocket } from '../utils/socket'
import {
  listEvents, listTickets, refreshTickets, recordAttendance, syncPending,
  subscribeQueue, rememberAuth, isPending,
} from './queue'

const SyncContext = createContext(null)
const POLL_MS = 15000
const rollKey = (userId) => `rollNumber.${userId}`

export function SyncProvider({ children }) {
  const { user, token } = useAuth()
  const studentId = user?.role === 'student' ? user.id : null
  const [events, setEvents] = useState([])
  const [tickets, setTickets] = useState([])
  const [online, setOnline] = useState(navigator.onLine)
  const [reachable, setReachable] = useState(true)
  const [enrolment, setEnrolment] = useState(null)
  const [loaded, setLoaded] = useState(false)
  const [typedRoll, setTypedRoll] = useState('')
  const seen = useRef(new Map())
  const wasUnreachable = useRef(false)

  const rollNumber = user?.rollNumber || typedRoll

  useEffect(() => {
    setTypedRoll(studentId ? localStorage.getItem(rollKey(studentId)) || '' : '')
  }, [studentId])

  const saveRollNumber = useCallback((value) => {
    setTypedRoll(value)
    if (studentId) localStorage.setItem(rollKey(studentId), value)
  }, [studentId])

  const reload = useCallback(async () => {
    if (!studentId) { setEvents([]); setTickets([]); setLoaded(false); return }
    const [e, t] = await Promise.all([listEvents(studentId), listTickets(studentId)])
    // Announce results that arrive while the student is on another page.
    for (const record of e) {
      const before = seen.current.get(record.eventId)
      if (before && before !== record.status) {
        if (record.status === 'confirmed') toast.success(`Attendance confirmed: ${record.subject}`, { id: record.eventId })
        if (record.status === 'rejected') toast.error(`Attendance not accepted: ${record.message}`, { id: record.eventId })
      }
      seen.current.set(record.eventId, record.status)
    }
    setEvents(e)
    setTickets(t)
    setLoaded(true)
  }, [studentId])

  const refresh = useCallback(async () => {
    if (!studentId) return
    try {
      const result = await refreshTickets(studentId, rollNumber.trim())
      setEnrolment(result)
      setReachable(true)
      // The server answers again: do not wait out the retry delay.
      if (wasUnreachable.current) syncPending(studentId, { force: true })
      wasUnreachable.current = false
    } catch (err) {
      if (!err.response) { setReachable(false); wasUnreachable.current = true }
      await reload() // also drops sessions that have expired
    }
  }, [studentId, rollNumber, reload])

  const sync = useCallback((force) => {
    if (studentId) return syncPending(studentId, { force })
  }, [studentId])

  useEffect(() => subscribeQueue(reload), [reload])
  useEffect(() => { reload() }, [reload])

  useEffect(() => {
    if (!studentId) return
    rememberAuth(studentId, token)
    navigator.storage?.persist?.().catch(() => {})

    const wake = () => { sync(true); refresh() }
    const onOnline = () => { setOnline(true); wake() }
    const onOffline = () => setOnline(false)
    const onVisible = () => { if (document.visibilityState === 'visible') wake() }
    const onWorker = (e) => { if (e.data?.type === 'sync') sync(true); if (e.data?.type === 'synced') reload() }

    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    window.addEventListener('pageshow', wake)
    document.addEventListener('visibilitychange', onVisible)
    navigator.serviceWorker?.addEventListener('message', onWorker)

    const socket = getSocket()
    let jitter
    const onNewSession = () => {
      toast('A class session has started', { icon: '🔔', id: 'session-new' })
      // Spread a whole class's requests over a couple of seconds.
      jitter = setTimeout(refresh, Math.random() * 1500)
    }
    socket?.on('connect', wake)
    socket?.on('session:new', onNewSession)
    socket?.on('session:ended', refresh)

    wake()
    const poll = setInterval(() => { if (document.visibilityState === 'visible') refresh() }, POLL_MS)

    return () => {
      clearInterval(poll)
      clearTimeout(jitter)
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      window.removeEventListener('pageshow', wake)
      document.removeEventListener('visibilitychange', onVisible)
      navigator.serviceWorker?.removeEventListener('message', onWorker)
      socket?.off('connect', wake)
      socket?.off('session:new', onNewSession)
      socket?.off('session:ended', refresh)
    }
  }, [studentId, token, sync, refresh, reload])

  // Join the session room (for the "session ended" notice).
  useEffect(() => {
    const socket = getSocket()
    if (!socket) return
    const join = () => tickets.forEach(t => socket.emit('student:join-session', { sessionId: t.sessionId }))
    join()
    socket.on('connect', join)
    return () => socket.off('connect', join)
  }, [tickets])

  const record = useCallback(async (input) => {
    const saved = await recordAttendance({ userId: studentId, ...input })
    seen.current.set(saved.eventId, saved.status)
    await reload()
    sync(true)
    return saved
  }, [studentId, reload, sync])

  return (
    <SyncContext.Provider value={{
      events, tickets, loaded, record, refresh, enrolment,
      rollNumber, saveRollNumber,
      pendingCount: events.filter(isPending).length,
      connected: online && reachable,
    }}>
      {children}
    </SyncContext.Provider>
  )
}

export const useSync = () => useContext(SyncContext)
