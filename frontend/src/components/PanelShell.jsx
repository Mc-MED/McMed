import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'

/**
 * Wspólny układ paneli (admin, prowadzący).
 * Od lg: stały pasek boczny. Poniżej: górny pasek z przyciskiem menu, nawigacja wysuwana z lewej.
 */
export default function PanelShell({ subtitle, nav, header = null, footer = null }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()

  // Przejście na inną stronę zamyka menu na telefonie
  useEffect(() => { setOpen(false) }, [pathname])

  // Otwarte menu blokuje przewijanie strony pod spodem
  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : ''
    return () => { document.body.style.overflow = '' }
  }, [open])

  const sidebar = (
    <>
      <div className="px-6 py-5 border-b border-gray-200">
        <span className="text-xl font-extrabold text-gray-900 tracking-tight">Mc Med</span>
        <p className="text-xs text-gray-400 mt-0.5">{subtitle}</p>
        {header}
      </div>
      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {nav.map(({ to, label, icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-red-50 text-red-700'
                  : 'text-gray-600 hover:bg-gray-100 hover:text-gray-900'
              }`
            }
          >
            <span>{icon}</span>
            {label}
          </NavLink>
        ))}
      </nav>
      {footer && <div className="px-6 py-4 border-t border-gray-200 space-y-2">{footer}</div>}
    </>
  )

  return (
    <div className="lg:flex min-h-screen bg-gray-50">
      {/* Pasek boczny — komputer */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-white border-r border-gray-200 flex-col sticky top-0 h-screen">
        {sidebar}
      </aside>

      {/* Górny pasek — telefon / tablet */}
      <header className="lg:hidden sticky top-0 z-30 flex items-center gap-3 bg-white border-b border-gray-200 px-4 h-14">
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Otwórz menu"
          className="-ml-2 p-2 rounded-lg text-gray-700 hover:bg-gray-100 active:bg-gray-200"
        >
          <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        <span className="text-lg font-extrabold text-gray-900 tracking-tight">Mc Med</span>
        <span className="text-xs text-gray-400 truncate">{subtitle}</span>
      </header>

      {/* Wysuwane menu — telefon / tablet */}
      {open && (
        <div className="lg:hidden fixed inset-0 z-40">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-white shadow-xl flex flex-col">
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Zamknij menu"
              className="absolute top-4 right-3 p-2 rounded-lg text-gray-500 hover:bg-gray-100"
            >
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
            {sidebar}
          </aside>
        </div>
      )}

      <main className="flex-1 min-w-0">
        <Outlet />
      </main>
    </div>
  )
}
