import { useEffect, useState } from 'react'
import { adminFetchInstructors, adminCreateInstructor, adminUpdateInstructor, adminDeleteInstructor, adminInviteInstructor, adminUploadStamp, adminDeleteStamp, adminFetchStamp } from '../../api/admin'

const SPECS = [
  { key: 'spec_L',   label: 'L',   title: 'lekarz systemu' },
  { key: 'spec_P',   label: 'P',   title: 'pielęgniarka systemu' },
  { key: 'spec_Ps',  label: 'Ps',  title: 'psycholog' },
  { key: 'spec_R',   label: 'R',   title: 'ratownik' },
  { key: 'spec_Rt',  label: 'Rt',  title: 'ratownictwo techniczne' },
  { key: 'spec_Rch', label: 'Rch', title: 'ratownictwo chemiczne' },
  { key: 'spec_Re',  label: 'Re',  title: 'ratownictwo ekologiczne' },
  { key: 'spec_Rwo', label: 'Rwo', title: 'ratownictwo wodne' },
  { key: 'spec_Rwy', label: 'Rwy', title: 'ratownictwo wysokościowe' },
]

const EMPTY_FORM = {
  first_name: '', last_name: '', title: '', profession: '', years_experience: '', email: '',
  spec_L: false, spec_P: false, spec_Ps: false, spec_R: false,
  spec_Rt: false, spec_Rch: false, spec_Re: false, spec_Rwo: false, spec_Rwy: false,
}

export default function InstructorList() {
  const [instructors, setInstructors] = useState([])
  const [loading, setLoading]   = useState(true)
  const [panel, setPanel]       = useState(null)   // null | 'create' | {instructor}
  const [form, setForm]         = useState(EMPTY_FORM)
  const [saving, setSaving]     = useState(false)
  const [deleteId, setDeleteId] = useState(null)
  const [inviting, setInviting] = useState(null)   // id instruktora
  const [invited, setInvited]   = useState({})     // { [id]: true } — wysłano w tej sesji

  useEffect(() => { load() }, [])

  async function load() {
    try { setInstructors(await adminFetchInstructors()) } catch {}
    setLoading(false)
  }

  function openCreate() {
    setForm(EMPTY_FORM)
    setPanel('create')
  }

  function openEdit(inst) {
    setForm({ ...EMPTY_FORM, ...inst })
    setPanel(inst)
  }

  function closePanel() { setPanel(null) }

  function handleChange(e) {
    const { name, value, type, checked } = e.target
    setForm(f => ({ ...f, [name]: type === 'checkbox' ? checked : value }))
  }

  async function handleSave(e) {
    e.preventDefault()
    setSaving(true)
    try {
      if (panel === 'create') {
        await adminCreateInstructor(form)
      } else {
        await adminUpdateInstructor(panel.id, form)
      }
      await load()
      closePanel()
    } catch {}
    setSaving(false)
  }

  async function handleInvite(inst) {
    setInviting(inst.id)
    try {
      const updated = await adminInviteInstructor(inst.id)
      setInstructors(prev => prev.map(i => i.id === inst.id ? updated : i))
      setInvited(prev => ({ ...prev, [inst.id]: true }))
    } catch (err) {
      alert(err.response?.data?.detail || 'Nie udało się wysłać dostępu.')
    } finally {
      setInviting(null)
    }
  }

  async function handleDelete(id) {
    try {
      await adminDeleteInstructor(id)
      setDeleteId(null)
      await load()
    } catch {}
  }

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between mb-6 gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-gray-900">Ratownicy</h1>
          <p className="text-sm text-gray-400 mt-0.5">Baza instruktorów do wyboru przy tworzeniu kursu</p>
        </div>
        <button
          onClick={openCreate}
          className="bg-red-600 hover:bg-red-700 text-white text-sm font-semibold whitespace-nowrap px-4 py-2.5 rounded-lg transition-colors"
        >
          + Dodaj ratownika
        </button>
      </div>

      {/* Tabela */}
      <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-x-auto">
        {loading ? (
          <p className="text-center text-gray-400 py-16 text-sm">Ładowanie instruktorów…</p>
        ) : instructors.length === 0 ? (
          <p className="text-center text-gray-400 py-16 text-sm">Brak ratowników w bazie.</p>
        ) : (
          <table className="w-full min-w-max lg:min-w-0 text-sm">
            <thead>
              <tr className="border-b border-gray-100 bg-gray-50">
                <th className="text-left px-5 py-3 font-semibold text-gray-600">Imię i nazwisko</th>
                <th className="text-left px-5 py-3 font-semibold text-gray-600">Tytuł</th>
                <th className="text-left px-5 py-3 font-semibold text-gray-600">Zawód</th>
                <th className="text-left px-5 py-3 font-semibold text-gray-600">Specjalizacje</th>
                <th className="text-left px-5 py-3 font-semibold text-gray-600">Staż (lata)</th>
                <th className="text-left px-5 py-3 font-semibold text-gray-600">Panel prowadzącego</th>
                <th className="text-left px-5 py-3 font-semibold text-gray-600" title="Wstawiane na certyfikaty. Pieczątka kierownika podmiotu jest używana, gdy ratownik jest kierownikiem podmiotu kursu; bez niej wstawiana jest zwykła.">Pieczątki</th>
                <th className="px-5 py-3"></th>
              </tr>
            </thead>
            <tbody>
              {instructors.map(inst => (
                <tr key={inst.id} className="border-b border-gray-50 hover:bg-gray-50 transition-colors">
                  <td className="px-5 py-3 font-medium text-gray-900">{inst.full_name}</td>
                  <td className="px-5 py-3 text-gray-500">{inst.title || '—'}</td>
                  <td className="px-5 py-3 text-gray-500">{inst.profession || '—'}</td>
                  <td className="px-5 py-3">
                    <div className="flex flex-wrap gap-1">
                      {inst.specializations.length === 0 && <span className="text-gray-400">—</span>}
                      {inst.specializations.map(s => (
                        <span key={s} className="bg-red-50 text-red-700 text-xs font-semibold px-2 py-0.5 rounded">
                          {s}
                        </span>
                      ))}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-gray-500">
                    {inst.years_experience != null ? inst.years_experience : '—'}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex flex-col items-start gap-1">
                      <span className="text-xs text-gray-500">{inst.email || <span className="text-gray-300">brak emaila</span>}</span>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded ${
                          inst.has_account ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-400'
                        }`}>
                          {inst.has_account ? 'konto aktywne' : 'brak konta'}
                        </span>
                        <button
                          onClick={() => handleInvite(inst)}
                          disabled={!inst.email || inviting === inst.id}
                          title={inst.email ? 'Wyślij link do ustawienia hasła' : 'Najpierw wpisz email w edycji'}
                          className="text-xs font-semibold px-2.5 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                        >
                          {inviting === inst.id ? 'Wysyłanie…' : invited[inst.id] ? 'Wysłano ✓' : inst.has_account ? 'Wyślij ponownie' : 'Wyślij dostęp'}
                        </button>
                      </div>
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex flex-col gap-3">
                      {[['stamp', 'Prowadzący / komisja'], ['director', 'Kierownik podmiotu']].map(([kind, label]) => (
                        <StampCell
                          key={kind}
                          kind={kind}
                          label={label}
                          instructor={inst}
                          onChange={updated => setInstructors(prev => prev.map(i => i.id === updated.id ? updated : i))}
                        />
                      ))}
                    </div>
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex gap-2 justify-end">
                      <button onClick={() => openEdit(inst)}
                        className="text-xs text-gray-500 hover:text-gray-800 font-medium px-3 py-1.5 rounded-lg hover:bg-gray-100 transition-colors">
                        Edytuj
                      </button>
                      {deleteId === inst.id ? (
                        <div className="flex items-center gap-1">
                          <button onClick={() => handleDelete(inst.id)}
                            className="text-xs text-red-600 hover:text-red-700 font-semibold px-2 py-1.5 rounded-lg hover:bg-red-50 transition-colors">
                            Potwierdź
                          </button>
                          <button onClick={() => setDeleteId(null)}
                            className="text-xs text-gray-400 hover:text-gray-600 px-2 py-1.5 rounded-lg hover:bg-gray-100 transition-colors">
                            Anuluj
                          </button>
                        </div>
                      ) : (
                        <button onClick={() => setDeleteId(inst.id)}
                          className="text-xs text-red-500 hover:text-red-700 font-medium px-3 py-1.5 rounded-lg hover:bg-red-50 transition-colors">
                          Usuń
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Panel boczny */}
      {panel !== null && (
        <div className="fixed inset-0 z-40 flex">
          <div className="flex-1 bg-black/30" onClick={closePanel} />
          <div className="w-full max-w-md bg-white shadow-xl flex flex-col h-full overflow-y-auto">
            <div className="px-6 py-5 border-b border-gray-200 flex items-center justify-between">
              <h2 className="text-lg font-bold text-gray-900">
                {panel === 'create' ? 'Nowy ratownik' : 'Edytuj ratownika'}
              </h2>
              <button onClick={closePanel} className="text-gray-400 hover:text-gray-600 text-xl font-light">✕</button>
            </div>

            <form onSubmit={handleSave} className="flex-1 px-6 py-6 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Field label="Imię *" name="first_name" value={form.first_name} onChange={handleChange} />
                <Field label="Nazwisko *" name="last_name" value={form.last_name} onChange={handleChange} />
              </div>
              <Field label="Tytuł (np. dr, mgr)" name="title" value={form.title} onChange={handleChange} required={false} />
              <Field label="Zawód" name="profession" value={form.profession} onChange={handleChange} required={false} />
              <Field label="Staż pracy (np. Pow. 8 lat)" name="years_experience" value={form.years_experience ?? ''} onChange={handleChange} required={false} />
              <Field label="Email (login do panelu prowadzącego)" name="email" type="email" value={form.email ?? ''} onChange={handleChange} required={false} />

              <div>
                <p className="text-sm font-semibold text-gray-700 mb-3">Specjalizacje</p>
                <div className="space-y-2">
                  {SPECS.map(({ key, label, title }) => (
                    <label key={key} className="flex items-center gap-3 cursor-pointer group">
                      <input
                        type="checkbox"
                        name={key}
                        checked={form[key]}
                        onChange={handleChange}
                        className="h-4 w-4 accent-red-600 rounded"
                      />
                      <span className="text-sm text-gray-700">
                        <span className="font-semibold text-red-700">{label}</span>
                        {' – '}{title}
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-1 bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold py-2.5 rounded-lg text-sm transition-colors"
                >
                  {saving ? 'Zapisywanie…' : 'Zapisz'}
                </button>
                <button type="button" onClick={closePanel}
                  className="px-4 py-2.5 text-sm text-gray-600 hover:text-gray-800 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors">
                  Anuluj
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}

// Podgląd i wgrywanie skanu pieczątki (białe tło usuwa serwer)
function StampCell({ instructor, kind, label, onChange }) {
  const hasStamp = kind === 'director' ? instructor.has_director_stamp : instructor.has_stamp
  const [url, setUrl]       = useState('')
  const [busy, setBusy]     = useState(false)
  const [error, setError]   = useState('')
  const [version, setVersion] = useState(0)

  useEffect(() => {
    if (!hasStamp) { setUrl(''); return }
    let objectUrl = ''
    let active = true
    adminFetchStamp(instructor.id, kind)
      .then(blob => { if (active) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl) } })
      .catch(() => {})
    return () => { active = false; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [instructor.id, kind, hasStamp, version])

  async function run(action) {
    setBusy(true)
    setError('')
    try {
      onChange(await action())
      setVersion(v => v + 1)
    } catch (err) {
      setError(err.response?.data?.detail || 'Nie udało się zapisać pieczątki.')
    } finally {
      setBusy(false)
    }
  }

  function upload(file) {
    if (!file) return
    if (!/\.(jpe?g|png|pdf)$/i.test(file.name)) { setError('Dozwolone pliki: JPG, PNG, PDF.'); return }
    run(() => adminUploadStamp(instructor.id, file, kind))
  }

  return (
    <div className="flex flex-col items-start gap-1 min-w-[120px]">
      <span className="text-[11px] text-gray-400">{label}</span>
      {hasStamp && url && (
        <img src={url} alt={`Pieczątka – ${instructor.full_name}`} className="h-10 max-w-[140px] object-contain" />
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className={`text-xs font-semibold text-red-600 hover:underline ${busy ? 'opacity-50 cursor-wait' : 'cursor-pointer'}`}>
          {busy ? 'Wysyłanie…' : hasStamp ? 'Zmień' : 'Dodaj skan'}
          <input type="file" accept=".jpg,.jpeg,.png,.pdf,image/jpeg,image/png,application/pdf" className="hidden" disabled={busy}
            onChange={e => { upload(e.target.files[0]); e.target.value = '' }} />
        </label>
        {hasStamp && (
          <button onClick={() => run(() => adminDeleteStamp(instructor.id, kind))} disabled={busy}
            className="text-xs text-gray-400 hover:text-red-600 disabled:opacity-50">Usuń</button>
        )}
      </div>
      {error && <p className="text-red-500 text-xs max-w-[180px]">{error}</p>}
    </div>
  )
}

function Field({ label, name, value, onChange, required = true, type = 'text' }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1">{label}</label>
      <input
        type={type}
        name={name}
        value={value}
        onChange={onChange}
        required={required}
        min={type === 'number' ? 0 : undefined}
        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-red-500"
      />
    </div>
  )
}
