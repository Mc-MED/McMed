import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { adminFetchCourses, adminUpdateCourse } from '../../api/admin'

function formatDate(iso) {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}.${m}.${y}`
}

const isKpp = c => c.course_type === 'kpp'

// Zakres dat kursu: KPP — od pierwszego do ostatniego dnia, recertyfikacja — dzień egzaminu
function courseRange(c) {
  if (c.course_type === 'recert') return [c.exam_date, c.exam_date]
  return [c.start_date, c.end_date || c.start_date]
}

const sortKey = c => courseRange(c)[0] || ''


function isPast(c) {
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  const ref = c.course_type === 'recert' ? c.exam_date : c.end_date
  if (!ref) return false
  return new Date(ref) < today
}

export default function CourseList() {
  const navigate = useNavigate()
  const [courses, setCourses]   = useState([])
  const [loading, setLoading]   = useState(true)
  const [error, setError]       = useState('')
  const [showPast, setShowPast] = useState(false)
  const [toggling, setToggling] = useState(null) // `${id}-field`

  useEffect(() => {
    adminFetchCourses()
      .then(setCourses)
      .catch(() => setError('Nie udało się pobrać kursów. Sprawdź czy jesteś zalogowany.'))
      .finally(() => setLoading(false))
  }, [])

  // Najpóźniejsza data na górze
  const byDateDesc = (a, b) => sortKey(b).localeCompare(sortKey(a))
  const upcoming = courses.filter(c => !isPast(c)).sort(byDateDesc)
  const past     = courses.filter(c =>  isPast(c)).sort(byDateDesc)

  async function handleToggleConsent(e, course, field) {
    e.stopPropagation()
    const key = `${course.id}-${field}`
    if (toggling === key) return
    const newVal = !course[field]
    setToggling(key)
    setCourses(prev => prev.map(c => c.id === course.id ? { ...c, [field]: newVal } : c))
    try {
      await adminUpdateCourse(course.id, { [field]: newVal })
    } catch {
      setCourses(prev => prev.map(c => c.id === course.id ? { ...c, [field]: !newVal } : c))
    } finally {
      setToggling(null)
    }
  }

  const ConsentToggle = ({ course, field, label }) => {
    const key = `${course.id}-${field}`
    const active = course[field]
    return (
      <button
        onClick={ev => handleToggleConsent(ev, course, field)}
        disabled={toggling === key}
        title={active ? `${label}: zaznaczone` : `${label}: niezaznaczone`}
        className={`w-24 flex items-center gap-1 text-xs font-semibold px-2 py-1 rounded-md border transition-colors ${
          toggling === key ? 'opacity-40 cursor-wait' : 'cursor-pointer'
        } ${
          active
            ? 'bg-emerald-50 border-emerald-200 text-emerald-700 hover:bg-emerald-100'
            : 'bg-gray-50 border-gray-200 text-gray-400 hover:bg-gray-100'
        }`}
      >
        <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 ${
          active ? 'bg-emerald-500 border-emerald-500' : 'border-gray-300 bg-white'
        }`}>
          {active && <svg viewBox="0 0 10 8" className="w-2.5 h-2.5 fill-white"><path d="M1 4l2.5 2.5L9 1"/></svg>}
        </span>
        {label}
      </button>
    )
  }

  const spotsBadge = c => (
    <span className={`text-xs font-semibold px-2.5 py-1 rounded-full whitespace-nowrap ${
      c.is_full
        ? 'bg-red-50 text-red-600'
        : c.spots_left <= 3
          ? 'bg-orange-50 text-orange-600'
          : 'bg-green-50 text-green-700'
    }`}>
      {c.is_full ? 'Brak miejsc' : `${c.spots_left} / ${c.max_participants}`}
    </span>
  )

  const courseDates = c => c.course_type === 'recert'
    ? formatDate(c.exam_date)
    : <>
        {formatDate(c.start_date)}
        {c.end_date && c.end_date !== c.start_date && ` – ${formatDate(c.end_date)}`}
      </>

  // Telefon: karty zamiast tabeli z 8 kolumnami
  const CourseCards = ({ rows, muted }) => (
    <div className="md:hidden space-y-3">
      {rows.map(c => (
        <div key={c.id} onClick={() => navigate(`/admin/courses/${c.id}`)}
          className={`bg-white rounded-xl border border-gray-200 p-4 space-y-3 cursor-pointer active:bg-gray-50 ${muted ? 'opacity-60' : ''}`}>
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-semibold text-gray-900 leading-snug">
                {c.course_number && <span className="text-xs font-bold text-gray-400 mr-1.5">#{c.course_number}</span>}
                {c.name}
              </p>
              <p className="text-sm text-gray-500 mt-0.5">{c.city || '—'} · {courseDates(c)}</p>
            </div>
            {spotsBadge(c)}
          </div>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
              c.course_type === 'kpp' ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'
            }`}>
              {c.course_type === 'kpp' ? 'KPP' : 'Recertyfikacja'}
            </span>
            <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
              c.is_active ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'
            }`}>
              {c.is_active ? 'Aktywny' : 'Nieaktywny'}
            </span>
            <span className="ml-auto font-semibold text-gray-900">{c.price ? `${c.price} zł` : '—'}</span>
          </div>
          <div className="flex flex-wrap gap-1.5" onClick={ev => ev.stopPropagation()}>
            <ConsentToggle course={c} field="consents_sent"     label="Wysłane" />
            <ConsentToggle course={c} field="consents_received" label="Zgody"   />
            <ConsentToggle course={c} field="room_booked"       label="Sala"    />
            <ConsentToggle course={c} field="is_visible"        label="Widoczny" />
          </div>
        </div>
      ))}
    </div>
  )

  const CourseTable = ({ rows, muted = false }) => (
    <>
    <CourseCards rows={rows} muted={muted} />
    <div className="hidden md:block bg-white rounded-xl border border-gray-200 overflow-x-auto">
      <table className="w-full min-w-max lg:min-w-0 text-sm">
        <thead>
          <tr className="border-b border-gray-100 bg-gray-50 text-left">
            <th className="px-5 py-3.5 font-semibold text-gray-600">Kurs</th>
            <th className="px-5 py-3.5 font-semibold text-gray-600">Typ</th>
            <th className="px-5 py-3.5 font-semibold text-gray-600">Miasto</th>
            <th className="px-5 py-3.5 font-semibold text-gray-600">Termin</th>
            <th className="px-5 py-3.5 font-semibold text-gray-600">Miejsca</th>
            <th className="px-5 py-3.5 font-semibold text-gray-600">Cena</th>
            <th className="px-5 py-3.5 font-semibold text-gray-600 text-center">Dokumenty</th>
            <th className="px-5 py-3.5 font-semibold text-gray-600">Status</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100">
          {rows.map(c => (
            <tr key={c.id} onClick={() => navigate(`/admin/courses/${c.id}`)}
              className={`transition-colors cursor-pointer ${muted ? 'hover:bg-gray-50 opacity-60' : 'hover:bg-gray-50'}`}>
              <td className="px-5 py-4 font-medium text-gray-900 max-w-xs">
                <div className="flex flex-wrap items-center gap-2">
                  {c.course_number && (
                    <span className="shrink-0 text-xs font-bold text-gray-400 bg-gray-100 rounded px-1.5 py-0.5">
                      #{c.course_number}
                    </span>
                  )}
                  {c.name}
                </div>
              </td>
              <td className="px-5 py-4 text-gray-500">
                <span className={`inline-block text-xs font-semibold px-2.5 py-1 rounded-full ${
                  c.course_type === 'kpp' ? 'bg-red-50 text-red-700' : 'bg-blue-50 text-blue-700'
                }`}>
                  {c.course_type === 'kpp' ? 'KPP' : 'Recertyfikacja'}
                </span>
              </td>
              <td className="px-5 py-4 text-gray-600">{c.city || '—'}</td>
              <td className="px-5 py-4 text-gray-600 whitespace-nowrap">
                {c.course_type === 'recert'
                  ? formatDate(c.exam_date)
                  : <>
                      {formatDate(c.start_date)}
                      {c.end_date && c.end_date !== c.start_date && ` – ${formatDate(c.end_date)}`}
                    </>
                }
              </td>
              <td className="px-5 py-4">{spotsBadge(c)}</td>
              <td className="px-5 py-4 font-semibold text-gray-900 whitespace-nowrap">
                {c.price ? `${c.price} zł` : '—'}
              </td>
              <td className="px-5 py-4">
                <div className="flex flex-col gap-1 items-center" onClick={ev => ev.stopPropagation()}>
                  <ConsentToggle course={c} field="consents_sent"     label="Wysłane" />
                  <ConsentToggle course={c} field="consents_received" label="Zgody"   />
                  <ConsentToggle course={c} field="room_booked"       label="Sala"    />
                </div>
              </td>
              <td className="px-5 py-4">
                <div className="flex flex-col gap-1.5 items-start">
                  <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${
                    c.is_active ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'
                  }`}>
                    {c.is_active ? 'Aktywny' : 'Nieaktywny'}
                  </span>
                  <ConsentToggle course={c} field="is_visible" label="Widoczny" />
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
    </>
  )

  const renderGroup = (title, rows, emptyText, muted = false) => (
    <div className="mb-8 last:mb-0">
      <h2 className="text-sm font-bold uppercase tracking-wide text-gray-500 mb-3">
        {title} <span className="text-gray-400 font-semibold">({rows.length})</span>
      </h2>
      {rows.length > 0
        ? <CourseTable rows={rows} muted={muted} />
        : (
          <div className="bg-white rounded-xl border border-gray-200 p-6 text-center text-gray-400 text-sm">
            {emptyText}
          </div>
        )}
    </div>
  )

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-center justify-between mb-8 gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-gray-900 mb-1">Kursy</h1>
          <p className="text-gray-500 text-sm">
            {!loading && !error && `${upcoming.length} nadchodzące · ${past.length} zakończone`}
          </p>
        </div>
        <Link
          to="/admin/courses/create"
          className="bg-red-600 hover:bg-red-700 text-white text-sm font-semibold whitespace-nowrap px-4 py-2.5 rounded-lg transition-colors"
        >
          + Utwórz kurs
        </Link>
      </div>

      {loading && (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center text-gray-400 text-sm">
          Ładowanie…
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-5 py-4 text-sm">
          {error}
        </div>
      )}

      {!loading && !error && courses.length === 0 && (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center text-gray-400 text-sm">
          Brak kursów. <Link to="/admin/courses/create" className="text-red-600 hover:underline">Utwórz pierwszy kurs →</Link>
        </div>
      )}

      {!loading && !error && courses.length > 0 && (
        <>
          {renderGroup('Kursy KPP', upcoming.filter(isKpp), 'Brak nadchodzących kursów KPP.')}
          {renderGroup('Recertyfikacje', upcoming.filter(c => !isKpp(c)), 'Brak nadchodzących recertyfikacji.')}
        </>
      )}

      {!loading && !error && past.length > 0 && (
        <div className="mt-10">
          <button
            onClick={() => setShowPast(p => !p)}
            className="flex items-center gap-2 text-sm font-semibold text-gray-500 hover:text-gray-700 transition-colors mb-4"
          >
            <span className={`transition-transform ${showPast ? 'rotate-90' : ''}`}>▶</span>
            Zakończone ({past.length})
          </button>
          {showPast && (
            <>
              {renderGroup('Kursy KPP', past.filter(isKpp), 'Brak zakończonych kursów KPP.', true)}
              {renderGroup('Recertyfikacje', past.filter(c => !isKpp(c)), 'Brak zakończonych recertyfikacji.', true)}
            </>
          )}
        </div>
      )}
    </div>
  )
}
