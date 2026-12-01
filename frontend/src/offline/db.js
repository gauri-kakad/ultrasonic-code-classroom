// Small promise wrapper around IndexedDB.
// Store names and keys are also used by the service worker (src/sw.template.js).
const NAME = 'attendance-offline'
const VERSION = 1
let opening = null

function open() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        db.createObjectStore('events', { keyPath: 'eventId' })
        db.createObjectStore('tickets', { keyPath: 'key' })
        db.createObjectStore('meta', { keyPath: 'key' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => { opening = null; reject(req.error) }
    })
  }
  return opening
}

async function run(store, mode, action) {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = action(tx.objectStore(store))
    // Resolve only once the transaction has committed to disk.
    tx.oncomplete = () => resolve(req?.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export const getAll = (store) => run(store, 'readonly', s => s.getAll())
export const get = (store, key) => run(store, 'readonly', s => s.get(key))
export const put = (store, value) => run(store, 'readwrite', s => s.put(value))
export const remove = (store, key) => run(store, 'readwrite', s => s.delete(key))
