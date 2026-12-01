// Top navigation bar (the file keeps its old name so page imports are unchanged).
import React from 'react'
import { NavLink, useNavigate } from 'react-router-dom'
import { useAuth } from '../../context/AuthContext'
import { useSync } from '../../offline/SyncProvider'
import toast from 'react-hot-toast'

const teacherNav = [
  { to:'/teacher', label:'Dashboard', exact:true },
  { to:'/teacher/students', label:'Students' },
  { to:'/teacher/attendance', label:'Live Attendance' },
  { to:'/teacher/calibration', label:'Calibration' },
  { to:'/teacher/history', label:'History & Export' },
]
const studentNav = [
  { to:'/student', label:'Dashboard', exact:true },
  { to:'/student/mark', label:'Mark Attendance' },
  { to:'/student/history', label:'My Records' },
]

export default function Sidebar() {
  const { user, logout } = useAuth()
  const { pendingCount } = useSync()
  const navigate = useNavigate()
  const nav = user?.role === 'teacher' ? teacherNav : studentNav

  const handleLogout = () => {
    if (pendingCount && !window.confirm('Attendance saved on this phone has not reached the server yet. It will only be sent after you sign in again. Sign out anyway?')) return
    logout()
    toast.success('Signed out')
    navigate('/login')
  }

  return (
    <header className="topbar">
      <div className="brand">
        <img src="/icon.svg" alt="" width="32" height="32" style={{ borderRadius: 8 }} />
        <span>Ultrasonic Attendance</span>
      </div>
      <nav className="topnav">
        {nav.map(item => (
          <NavLink key={item.to} to={item.to} end={item.exact} className={({ isActive }) => isActive ? 'active' : ''}>
            {item.label}
          </NavLink>
        ))}
      </nav>
      <div className="account">
        {pendingCount > 0 && <span className="chip chip-warn">{pendingCount} to sync</span>}
        <span className="who">{user?.name}{user?.rollNumber ? ` · ${user.rollNumber}` : ''}</span>
        <button onClick={handleLogout} className="btn-ghost">Sign out</button>
      </div>
    </header>
  )
}
