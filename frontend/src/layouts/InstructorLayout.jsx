import { useEffect, useState } from 'react'
import { Navigate, useNavigate } from 'react-router-dom'
import PanelShell from '../components/PanelShell'
import NotFound from '../pages/NotFound'
import { fetchMe } from '../api/instructor'
import { logout } from '../api/session'

const NAV = [
  { to: '/prowadzacy/kursy', label: 'Kursy', icon: '📋' },
]

export default function InstructorLayout() {
  const navigate = useNavigate()
  const isAuthenticated = !!localStorage.getItem('access_token')
  const [me, setMe] = useState(null)

  useEffect(() => {
    if (isAuthenticated) fetchMe().then(setMe).catch(() => {})
  }, [isAuthenticated])

  function handleLogout() {
    logout()
    navigate('/prowadzacy')
  }

  if (!isAuthenticated) return <Navigate to="/prowadzacy" replace />
  if (me?.role === 'admin') return <Navigate to="/admin" replace />
  if (me?.role === 'participant') return <NotFound />

  return (
    <PanelShell
      subtitle="Panel prowadzącego"
      nav={NAV}
      header={me?.first_name && <p className="text-sm font-medium text-gray-700 mt-2">{me.first_name}</p>}
      footer={
        <button
          onClick={handleLogout}
          className="flex items-center justify-center w-full text-xs font-semibold text-orange-500 border-2 border-orange-400 px-3 py-1.5 rounded-lg transition-colors hover:text-orange-600 hover:border-orange-500 hover:bg-orange-50 active:bg-orange-100 active:scale-95"
        >
          Wyloguj
        </button>
      }
    />
  )
}
