// Integrity signature for stored attendance records.
// canonicalEvent() must stay identical to backend/src/utils/ticket.js.
export const canonicalEvent = (e) => [
  e.eventId, e.sessionId, String(e.detectedFrequency), String(e.selectedOptionId),
  String(e.detectedAt), String(e.selectedAt),
].join('|')

const toBytes = (b64) => Uint8Array.from(atob(b64), c => c.charCodeAt(0))
const toBase64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)))

/** Imported as non-extractable, so the raw key is never written to storage. */
export const importEventKey = (b64) =>
  crypto.subtle.importKey('raw', toBytes(b64), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])

export const signEvent = async (key, event) =>
  toBase64(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(canonicalEvent(event))))

export function newEventId() {
  if (crypto.randomUUID) return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map(x => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
