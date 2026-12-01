import React from 'react'
import { isPending } from '../../offline/queue'

const LABELS = {
  saved: ['Saved on phone', 'chip-warn'],
  sending: ['Sending…', 'chip-info'],
  waiting: ['Waiting to sync', 'chip-warn'],
  confirmed: ['Confirmed', 'chip-good'],
  rejected: ['Not accepted', 'chip-bad'],
}

/** Records kept on this phone, newest first. */
export default function SavedRecords({ events }) {
  if (!events.length) return null
  const pending = events.filter(isPending).length
  return (
    <div className="card" style={{ padding: 18, marginBottom: 14 }}>
      <h3 className="card-title">On this phone{pending ? ` · ${pending} awaiting server` : ''}</h3>
      {events.slice(0, 5).map(e => (
        <div key={e.eventId} className="row">
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{e.subject} · {e.class}</div>
            <div className="hint">
              {new Date(e.createdAt).toLocaleString()}
              {e.status === 'rejected' ? ` — ${e.message}` : ''}
            </div>
          </div>
          <span className={`chip ${LABELS[e.status][1]}`}>{LABELS[e.status][0]}</span>
        </div>
      ))}
    </div>
  )
}
