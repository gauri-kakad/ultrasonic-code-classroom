// Enter a teacher's class code, and see the classes already joined.
import React, { useEffect, useState } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'
import { useAuth } from '../../context/AuthContext'
import { useSync } from '../../offline/SyncProvider'

export default function JoinClass() {
  const { user } = useAuth()
  const { refresh, rollNumber, saveRollNumber } = useSync()
  const [classes, setClasses] = useState([])
  const [code, setCode] = useState('')
  const [roll, setRoll] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => api.get('/student/classes')
    .then(r => setClasses(r.data.classes || []))
    .catch(() => {}) // offline: the join form still explains itself on submit

  useEffect(() => { load() }, [])

  const join = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      const typed = user?.rollNumber || roll.trim() || rollNumber
      const { data } = await api.post('/student/join', { code, rollNumber: typed })
      toast.success(data.alreadyJoined
        ? `You are already in ${data.subject}`
        : `Joined ${data.subject} (${data.class}) with ${data.teacherName}`)
      setCode('')
      if (!user?.rollNumber) saveRollNumber(data.rollNumber)
      await load()
      refresh() // pick up a session that is already running
    } catch (err) {
      toast.error(err.response?.data?.message || err.message || 'Could not join the class')
    } finally { setSaving(false) }
  }

  return (
    <div className="card" style={{ padding:20, marginBottom:20 }}>
      <h3 className="card-title" style={{ marginBottom:4 }}>Join a class</h3>
      <p className="hint" style={{ marginTop:0, marginBottom:14 }}>Enter the class code your teacher gave for the subject.</p>
      <form onSubmit={join} style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
        <input className="input mono" aria-label="Class code" placeholder="Class code" value={code} onChange={e=>setCode(e.target.value.toUpperCase())} required maxLength={12} autoComplete="off" style={{ flex:'1 1 150px', width:'auto' }} />
        {!user?.rollNumber && (
          <input className="input" aria-label="Your roll number" placeholder="Your roll number" value={roll || rollNumber} onChange={e=>setRoll(e.target.value)} required style={{ flex:'1 1 150px', width:'auto' }} />
        )}
        <button type="submit" className="btn-primary" disabled={saving}>{saving ? 'Joining...' : 'Join'}</button>
      </form>
      {classes.length > 0 && (
        <div style={{ display:'flex', gap:8, flexWrap:'wrap', marginTop:14 }}>
          {classes.map(c => (
            <span key={c.id} className="chip chip-info">
              {c.class}{c.subjects.length ? ` · ${c.subjects.join(', ')}` : ''} · {c.teacherName}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
