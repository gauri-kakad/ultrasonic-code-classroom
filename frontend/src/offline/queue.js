// The offline-first attendance queue. A record is written to IndexedDB before
// any network request is made, and stays there until the server answers.
//
// Record states:  saved → sending → confirmed | rejected
//                             └──→ waiting (no answer yet, will retry)
import api, { absoluteApiUrl } from '../utils/api'
import * as db from './db'
import { importEventKey, signEvent, newEventId } from './signing'

export const PENDING = ['saved', 'sending', 'waiting']
export const isPending = (e) => PENDING.includes(e.status)

const MAX_BACKOFF_MS = 60000
const KEEP_FINISHED_MS = 7 * 24 * 3600000
const REQUEST_TIMEOUT_MS = 10000

const listeners = new Set()
export const subscribeQueue = (fn) => { listeners.add(fn); return () => listeners.delete(fn) }
const changed = () => listeners.forEach(fn => fn())

const ticketKey = (userId, sessionId) => `${userId}|${sessionId}`

export async function listEvents(userId) {
  const all = await db.getAll('events')
  return all.filter(e => e.userId === userId).sort((a, b) => b.createdAt - a.createdAt)
}

export async function listTickets(userId) {
  const all = await db.getAll('tickets')
  return all
    .filter(t => t.userId === userId && Date.now() + t.serverOffset < t.endsAt)
    .sort((a, b) => b.startedAt - a.startedAt)
}

function shuffle(list) {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = crypto.getRandomValues(new Uint32Array(1))[0] % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

/** Download verification material for the running session(s), while online. */
export async function refreshTickets(userId, rollNumber) {
  const sentAt = Date.now()
  const { data } = await api.get('/attendance/session-ticket', {
    params: rollNumber ? { rollNumber } : {},
    timeout: REQUEST_TIMEOUT_MS,
  })
  if (!data || !Array.isArray(data.sessions)) throw new Error('Unexpected response')
  const serverOffset = Math.round(data.serverTime - (sentAt + Date.now()) / 2)

  const stored = (await db.getAll('tickets')).filter(t => t.userId === userId)
  const keep = new Set()
  for (const s of data.sessions) {
    const key = ticketKey(userId, s.sessionId)
    keep.add(key)
    const previous = stored.find(t => t.key === key)
    await db.put('tickets', {
      key,
      userId,
      sessionId: s.sessionId,
      // The first ticket is kept: its issue time marks when this phone joined.
      ticket: previous?.ticket || s.ticket,
      eventKey: previous?.eventKey || await importEventKey(s.eventKey),
      options: previous?.options || shuffle(s.options),
      detection: s.detection,
      class: s.class,
      subject: s.subject,
      startedAt: Date.parse(s.startedAt),
      endsAt: Date.parse(s.endsAt),
      alreadyMarked: s.alreadyMarked,
      serverOffset,
    })
  }
  for (const t of stored) if (!keep.has(t.key)) await db.remove('tickets', t.key)
  changed()
  return { enrolled: data.enrolled, rollNumber: data.rollNumber, count: data.sessions.length }
}

/** Save the student's choice on the phone. Does not touch the network. */
export async function recordAttendance({ userId, entry, selectedOptionId, detectedFrequency, detectedAt }) {
  const existing = (await listEvents(userId))
    .find(e => e.sessionId === entry.sessionId && (isPending(e) || e.status === 'confirmed'))
  if (existing) return existing

  const payload = {
    eventId: newEventId(),
    sessionId: entry.sessionId,
    detectedFrequency: Math.round(detectedFrequency),
    selectedOptionId,
    detectedAt: Math.round(detectedAt),
    selectedAt: Math.round(Date.now() + entry.serverOffset),
  }
  const record = {
    ...payload,
    userId,
    ticket: entry.ticket,
    signature: await signEvent(entry.eventKey, payload),
    subject: entry.subject,
    class: entry.class,
    capturedOffline: !navigator.onLine,
    status: 'saved',
    attempts: 0,
    nextAttemptAt: 0,
    createdAt: Date.now(),
  }
  await db.put('events', record)
  changed()
  requestBackgroundSync()
  return record
}

const finished = (record, data) => {
  // Drop the proof material once the server has answered.
  const { ticket, signature, ...rest } = record
  return {
    ...rest,
    status: data.status,
    code: data.code,
    message: data.message,
    retryAllowed: data.retryAllowed,
    finishedAt: Date.now(),
  }
}

async function send(record) {
  await db.put('events', { ...record, status: 'sending' })
  changed()
  try {
    const { data } = await api.post('/attendance/events', {
      eventId: record.eventId,
      sessionId: record.sessionId,
      detectedFrequency: record.detectedFrequency,
      selectedOptionId: record.selectedOptionId,
      detectedAt: record.detectedAt,
      selectedAt: record.selectedAt,
      capturedOffline: record.capturedOffline,
      ticket: record.ticket,
      signature: record.signature,
    }, { timeout: REQUEST_TIMEOUT_MS })

    // Only a well-formed answer is final. A captive portal page is not.
    if (data?.eventId !== record.eventId || !['confirmed', 'rejected'].includes(data.status)) {
      throw new Error('Unexpected response')
    }
    await db.put('events', finished(record, data))
    changed()
    return true
  } catch (err) {
    const attempts = record.attempts + 1
    const base = Math.min(MAX_BACKOFF_MS, 2000 * 2 ** Math.min(attempts - 1, 10))
    await db.put('events', {
      ...record,
      status: 'waiting',
      capturedOffline: true,
      attempts,
      nextAttemptAt: Date.now() + Math.min(MAX_BACKOFF_MS, base * (0.8 + Math.random() * 0.4)),
      lastError: err.response?.status ? `Server replied ${err.response.status}` : 'No connection',
    })
    changed()
    return false
  }
}

let running = null
let retryTimer = null
let rerun = null

/**
 * Send every due record. `force` ignores the backoff delay and is used when the
 * connection returns or the app is opened again.
 */
export function syncPending(userId, { force = false } = {}) {
  if (running) {
    rerun = { userId, force: force || rerun?.force }
    return running
  }
  const work = async () => {
    for (const record of await listEvents(userId)) {
      if (!isPending(record)) {
        if (Date.now() - (record.finishedAt || record.createdAt) > KEEP_FINISHED_MS) {
          await db.remove('events', record.eventId)
        }
        continue
      }
      if (!force && record.nextAttemptAt > Date.now()) continue
      if (!localStorage.getItem('token')) break // wait until signed in again
      // The browser is certain there is no network; the "online" event resumes.
      if (!navigator.onLine) break
      await send(record)
    }
  }
  // A lock stops two open tabs from sending at the same moment.
  const locked = navigator.locks
    ? navigator.locks.request('attendance-sync', work)
    : work()

  running = Promise.resolve(locked)
    .catch(err => console.warn('[Sync]', err))
    .finally(async () => {
      running = null
      if (rerun) {
        const next = rerun
        rerun = null
        syncPending(next.userId, next)
        return
      }
      scheduleRetry(userId)
    })
  return running
}

async function scheduleRetry(userId) {
  clearTimeout(retryTimer)
  const waiting = (await listEvents(userId)).filter(isPending)
  if (!waiting.length) return
  if (!navigator.onLine) { requestBackgroundSync(); return }
  const soonest = Math.min(...waiting.map(e => e.nextAttemptAt || 0))
  retryTimer = setTimeout(() => syncPending(userId), Math.max(500, soonest - Date.now()))
  requestBackgroundSync()
}

/** Extra help where supported; the in-page retries above never depend on it. */
async function requestBackgroundSync() {
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    await registration?.sync?.register('attendance-sync')
  } catch { /* unsupported or blocked */ }
}

/** The service worker needs these to finish a sync after the tab is closed. */
export const rememberAuth = (userId, token) =>
  db.put('meta', { key: 'auth', userId, token, apiUrl: absoluteApiUrl() }).catch(() => {})

export const forgetAuth = () => db.remove('meta', 'auth').catch(() => {})
