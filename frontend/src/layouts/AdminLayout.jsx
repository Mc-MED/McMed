import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import PanelShell from '../components/PanelShell'
import NotFound from '../pages/NotFound'
import { fetchMe } from '../api/instructor'
import { logout } from '../api/session'

const NAV = [
  { to: '/admin/courses',      label: 'Kursy',            icon: '📋' },
  { to: '/admin/participants', label: 'Uczestnicy',       icon: '👥' },
  { to: '/admin/payments',     label: 'Płatności',        icon: '💳' },
  { to: '/admin/reminders',    label: 'Powiadomienia przypominające', icon: '🔔' },
  { to: '/admin/instructors',  label: 'Instruktorzy',     icon: '🚑' },
  { to: '/admin/links',        label: 'Linki Maciusia',   icon: '🔗' },
  { to: '/admin/materials',    label: 'Materiały',        icon: '📄' },
]

export default function AdminLayout() {
  const navigate = useNavigate()
  const isAuthenticated = !!localStorage.getItem('access_token')
  const [role, setRole] = useState(null)

  useEffect(() => {
    if (isAuthenticated) fetchMe().then(me => setRole(me.role)).catch(() => {})
  }, [isAuthenticated])

  function handleLogout() {
    logout()
    navigate('/panel-42')
  }

  if (!isAuthenticated || role === 'participant') return <NotFound />
  if (role === 'instructor') return <Navigate to="/prowadzacy/kursy" replace />

  const btn = 'flex items-center justify-center w-full text-xs font-semibold text-orange-500 border-2 border-orange-400 px-3 py-1.5 rounded-lg transition-colors hover:text-orange-600 hover:border-orange-500 hover:bg-orange-50 active:bg-orange-100 active:scale-95'
  return (
    <PanelShell
      subtitle="Panel zarządzania"
      nav={NAV}
      footer={
        <>
          <a href="/" className={btn}>← Wróć na stronę główną</a>
          <button onClick={handleLogout} className={btn}>Wyloguj</button>
        </>
      }
    />
  )
}
