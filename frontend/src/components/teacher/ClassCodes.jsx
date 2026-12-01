// Join codes the teacher shares with students: one per class and subject.
import React, { useEffect, useState } from 'react'
import api from '../../utils/api'
import toast from 'react-hot-toast'

export default function ClassCodes({ classes }) {
  const [codes, setCodes] = useState([])
  const [cls, setCls] = useState('')
  const [subject, setSubject] = useState('')
  const [saving, setSaving] = useState(false)

  const load = () => api.get('/teacher/codes')
    .then(r => setCodes(r.data.codes || []))
    .catch(e => console.error(e))

  useEffect(() => { load() }, [])

  const create = async (e) => {
    e.preventDefault()
    setSaving(true)
    try {
      const { data } = await api.post('/teacher/codes', { class: cls, subject })
      toast.success(data.existed ? `Code already exists: ${data.code.code}` : `New code: ${data.code.code}`)
      setSubject('')
      await load()
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not create the code')
    } finally { setSaving(false) }
  }

  const copy = async (code) => {
    try {
      await navigator.clipboard.writeText(code)
      toast.success('Code copied')
    } catch { toast.error('Could not copy. Please write it down.') }
  }

  const remove = async (item) => {
    if (!confirm(`Delete code ${item.code}? New students cannot use it any more. Students already joined stay on your list.`)) return
    try {
      await api.delete(`/teacher/codes/${item._id}`)
      await load()
    } catch { toast.error('Error deleting code') }
  }

  return (
    <div className="card" style={{ padding:20, marginBottom:20 }}>
      <h3 className="card-title" style={{ marginBottom:4 }}>Class codes</h3>
      <p className="hint" style={{ marginTop:0, marginBottom:14 }}>Create a code for each subject and share it. Students who enter it appear in this list by themselves.</p>
      <form onSubmit={create} style={{ display:'flex', gap:10, flexWrap:'wrap' }}>
        <input className="input" aria-label="Class for code" placeholder="Class, e.g. CS-3A" list="code-classes" value={cls} onChange={e=>setCls(e.target.value)} required maxLength={60} style={{ flex:'1 1 160px', width:'auto' }} />
        <datalist id="code-classes">{classes.map(c => <option key={c} value={c} />)}</datalist>
        <input className="input" aria-label="Subject for code" placeholder="Subject, e.g. DSA" value={subject} onChange={e=>setSubject(e.target.value)} required maxLength={60} style={{ flex:'1 1 160px', width:'auto' }} />
        <button type="submit" className="btn-ghost" disabled={saving}>{saving ? 'Creating...' : 'Create code'}</button>
      </form>
      {codes.length > 0 && (
        <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(220px,1fr))', gap:10, marginTop:14 }}>
          {codes.map(item => (
            <div key={item._id} data-testid="class-code" style={{ border:'1px solid var(--border)', borderRadius:10, padding:'12px 14px' }}>
              <div style={{ fontSize:12, color:'var(--text3)' }}>{item.class} · {item.subject}</div>
              <div className="mono" style={{ fontSize:22, fontWeight:700, letterSpacing:'0.12em', margin:'4px 0 8px' }}>{item.code}</div>
              <div style={{ display:'flex', gap:6 }}>
                <button type="button" className="btn-sm edit" onClick={()=>copy(item.code)}>Copy</button>
                <button type="button" className="btn-sm del" onClick={()=>remove(item)}>Delete</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
