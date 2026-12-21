import { useEffect, useState } from 'react'
import { adminCreateGroup, adminDeleteGroup, adminFetchGroups, adminLeaveGroup, adminUpdateGroup } from '../api/admin'

// Zakładka „Grupy zorganizowane” w szczegółach kursu: kody dla firm, które płacą za swoich pracowników
export default function CourseGroupsTab({ courseId }) {
  const [groups, setGroups]   = useState(null)
  const [name, setName]       = useState('')
  const [busy, setBusy]       = useState(false)
  const [error, setError]     = useState('')
  const [copied, setCopied]   = useState(null)
  const [confirm, setConfirm] = useState(null) // `delete-<id grupy>` | `leave-<id zapisu>`

  useEffect(() => {
    adminFetchGroups(courseId).then(setGroups).catch(() => setError('Nie udało się pobrać grup.'))
  }, [courseId])

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      await action()
      setGroups(await adminFetchGroups(courseId))
      return true
    } catch (err) {
      const data = err.response?.data
      setError(data?.detail || data?.name?.[0] || 'Operacja nie powiodła się.')
      return false
    } finally {
      setBusy(false)
      setConfirm(null)
    }
  }

  async function handleCreate(e) {
    e.preventDefault()
    if (!name.trim()) { setError('Podaj nazwę firmy lub grupy.'); return }
    if (await run(() => adminCreateGroup(courseId, name.trim()))) setName('')
  }

  async function copy(group) {
    try {
      await navigator.clipboard.writeText(group.code)
      setCopied(group.id)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      setError('Nie udało się skopiować kodu.')
    }
  }

  return (
    <div className="mt-8 space-y-6">
      <form onSubmit={handleCreate} className="bg-white rounded-2xl border border-gray-200 p-6">
        <h2 className="text-base font-bold text-gray-900 mb-1">Nowa grupa</h2>
        <p className="text-sm text-gray-500 mb-4 leading-relaxed">
          Wygenerowany kod przekaż firmie. Osoby, które podadzą go w formularzu zapisu na ten kurs, zapiszą się
          bez płatności i bez proformy.
        </p>
        <div className="flex flex-wrap gap-3">
          <input
            value={name} onChange={e => setName(e.target.value)} maxLength={200}
            placeholder="Nazwa firmy lub grupy" aria-label="Nazwa firmy lub grupy"
            className="flex-1 min-w-52 border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
          />
          <button type="submit" disabled={busy}
            className="bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold px-5 py-2 rounded-lg transition-colors">
            Wygeneruj kod
          </button>
        </div>
      </form>

      {error && <p className="text-red-600 text-sm bg-red-50 border border-red-200 rounded-lg px-4 py-3">{error}</p>}
      {!groups && !error && <p className="text-sm text-gray-400">Ładowanie…</p>}
      {groups?.length === 0 && <p className="text-sm text-gray-400">Ten kurs nie ma jeszcze grup zorganizowanych.</p>}

      {groups?.map(g => (
        <section key={g.id} className="bg-white rounded-2xl border border-gray-200 p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h3 className="font-bold text-gray-900">{g.name}</h3>
              <p className="text-xs text-gray-400 mt-0.5">
                Utworzona {new Date(g.created_at).toLocaleDateString('pl-PL')} · zapisanych: {g.members.length}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className={`font-mono text-lg font-bold tracking-widest ${g.is_active ? 'text-gray-900' : 'text-gray-300 line-through'}`}>{g.code}</span>
              {g.is_active && (
                <button onClick={() => copy(g)}
                  className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-gray-300 hover:bg-gray-50 text-gray-700">
                  {copied === g.id ? 'Skopiowano' : 'Kopiuj'}
                </button>
              )}
              <button onClick={() => run(() => adminUpdateGroup(g.id, { is_active: !g.is_active }))} disabled={busy}
                title={g.is_active ? 'Nikt więcej nie zapisze się z tym kodem' : ''}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-gray-300 hover:bg-gray-50 text-gray-700 disabled:opacity-50">
                {g.is_active ? 'Wyłącz kod' : 'Włącz kod'}
              </button>
              {g.can_delete && (
                <Confirmed id={`delete-${g.id}`} confirm={confirm} setConfirm={setConfirm} busy={busy}
                  label="Usuń" question="Usunąć grupę?" onConfirm={() => run(() => adminDeleteGroup(g.id))} />
              )}
            </div>
          </div>

          {g.members.length > 0 && (
            <ul className="mt-4 border-t border-gray-100 divide-y divide-gray-100">
              {g.members.map(m => (
                <li key={m.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                  <div>
                    <span className="font-medium text-gray-900">{m.last_name} {m.first_name}</span>
                    <span className="text-xs text-gray-400 ml-2">{[m.email, m.phone].filter(Boolean).join(' · ')}</span>
                  </div>
                  <Confirmed id={`leave-${m.id}`} confirm={confirm} setConfirm={setConfirm} busy={busy}
                    label="Wypisz z grupy" question="Zostanie na kursie, ale zapłaci sam(a). Wypisać?"
                    onConfirm={() => run(() => adminLeaveGroup(m.id))} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  )
}

function Confirmed({ id, confirm, setConfirm, busy, label, question, onConfirm }) {
  if (confirm !== id) return (
    <button onClick={() => setConfirm(id)} className="text-xs text-gray-400 hover:text-red-600 underline underline-offset-2">{label}</button>
  )
  return (
    <span className="inline-flex flex-wrap items-center gap-2 text-xs">
      <span className="text-gray-500">{question}</span>
      <button onClick={onConfirm} disabled={busy} className="font-semibold text-red-600 hover:text-red-700 disabled:opacity-50">Tak</button>
      <button onClick={() => setConfirm(null)} className="text-gray-400 hover:text-gray-700">Anuluj</button>
    </span>
  )
}
