// Service worker. Built into /sw.js by vite.config.js, which fills in the list
// of application files so the app opens and refreshes with no connection.
const VERSION = '__VERSION__'
const PRECACHE = __PRECACHE__
const SHELL = `attendance-shell-${VERSION}`
const FONTS = 'attendance-fonts'

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL)
      .then(cache => cache.addAll(PRECACHE.map(url => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k.startsWith('attendance-shell-') && k !== SHELL).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  )
})

const timeout = (ms) => new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), ms))

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)

  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(caches.open(FONTS).then(async cache => {
      const hit = await cache.match(request)
      if (hit) return hit
      const response = await fetch(request)
      cache.put(request, response.clone())
      return response
    }))
    return
  }

  // Attendance data and live updates are never cached.
  if (url.origin !== self.location.origin) return
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/socket.io')) return

  if (request.mode === 'navigate') {
    // Fresh page when the network answers quickly, saved copy otherwise.
    event.respondWith(
      Promise.race([fetch(request), timeout(3000)])
        .then(response => { if (!response.ok) throw new Error('bad response'); return response })
        .catch(() => caches.match('/index.html', { cacheName: SHELL, ignoreVary: true }))
        .then(response => response || fetch(request))
    )
    return
  }

  event.respondWith(caches.match(request, { cacheName: SHELL, ignoreSearch: true, ignoreVary: true }).then(hit => hit || fetch(request)))
})

// ── Background Sync (only on browsers that support it) ──────────────────────
// Database names and fields match src/offline/db.js and queue.js.
const openDb = () => new Promise((resolve, reject) => {
  const req = indexedDB.open('attendance-offline', 1)
  req.onupgradeneeded = () => req.transaction.abort() // the app creates it
  req.onsuccess = () => resolve(req.result)
  req.onerror = () => reject(req.error)
})

const run = (db, store, mode, action) => new Promise((resolve, reject) => {
  const tx = db.transaction(store, mode)
  const req = action(tx.objectStore(store))
  tx.oncomplete = () => resolve(req.result)
  tx.onerror = () => reject(tx.error)
})

async function syncFromWorker() {
  const windows = await self.clients.matchAll({ type: 'window' })
  if (windows.length) {
    windows.forEach(w => w.postMessage({ type: 'sync' }))
    return
  }

  const db = await openDb()
  const auth = await run(db, 'meta', 'readonly', s => s.get('auth'))
  if (!auth) return
  const events = await run(db, 'events', 'readonly', s => s.getAll())
  let failed = false

  for (const e of events) {
    if (e.userId !== auth.userId || !['saved', 'sending', 'waiting'].includes(e.status)) continue
    try {
      const response = await fetch(`${auth.apiUrl}/attendance/events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.token}` },
        body: JSON.stringify({
          eventId: e.eventId, sessionId: e.sessionId, detectedFrequency: e.detectedFrequency,
          selectedOptionId: e.selectedOptionId, detectedAt: e.detectedAt, selectedAt: e.selectedAt,
          capturedOffline: true, ticket: e.ticket, signature: e.signature,
        }),
      })
      const data = await response.json()
      if (data.eventId !== e.eventId || !['confirmed', 'rejected'].includes(data.status)) { failed = true; continue }
      const { ticket, signature, ...rest } = e
      await run(db, 'events', 'readwrite', s => s.put({
        ...rest, status: data.status, code: data.code, message: data.message,
        retryAllowed: data.retryAllowed, finishedAt: Date.now(),
      }))
    } catch {
      failed = true
    }
  }
  if (failed) throw new Error('retry later') // the browser schedules another try
}

self.addEventListener('sync', (event) => {
  if (event.tag === 'attendance-sync') event.waitUntil(syncFromWorker())
})
