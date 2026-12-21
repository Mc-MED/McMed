import { useEffect, useState, useMemo } from 'react'
import { useParams, useNavigate } from 'react-router-dom'
import { adminFetchCourse, adminUpdateCourse, adminDeleteCourse, adminFetchEnrollments, adminReorderEnrollments, adminDeleteEnrollment, adminUpdateEnrollment, adminAnonymizeEnrollment, adminSoftDeleteEnrollment, adminFetchCourses, adminDownloadDocument, adminDownloadDocumentPdf, adminDownloadXlsx, adminDownloadAttendanceXlsx, adminFetchInstructors, adminSendEmail, adminSendSms, adminCreateEnrollment, adminDownloadCertificate, adminDownloadCertificatesZip, adminDownloadZaliczeniaZip } from '../../api/admin'
import CourseGroupsTab from '../../components/CourseGroupsTab'
import { paymentStatus } from '../../paymentStatus'
import DeletionReasonModal from '../../components/DeletionReasonModal'
import { DOCUMENT_ACCEPT, DOCUMENT_KINDS, adminDeleteDocument, adminDownloadStatement, adminOpenDocument, adminUploadDocument, checkDocumentFile, uploadErrorMessage } from '../../api/enrollmentDocuments'
import { adminGetCourseFiles, adminUploadCourseFile, adminDownloadCourseFile, adminDeleteCourseFile } from '../../api/documents'
import * as XLSX from 'xlsx'

function formatDate(iso) {
  if (!iso) return '—'
  const [y, m, d] = iso.split('-')
  return `${d}.${m}.${y}`
}

// Data urodzenia z PESEL (miesiąc +20 dla 2000–2099, +40 dla 2100–, +80 dla 1800–)
function peselBirthDate(pesel) {
  if (!/^\d{11}$/.test(pesel || '')) return null
  const yy = +pesel.slice(0, 2)
  let mm   = +pesel.slice(2, 4)
  const dd = +pesel.slice(4, 6)
  const centuries = [[80, 1800], [60, 2200], [40, 2100], [20, 2000], [0, 1900]]
  const match = centuries.find(([o]) => mm > o)
  if (!match) return null  // miesiąc 00 – nieprawidłowy PESEL
  const [offset, century] = match
  mm -= offset
  const date = new Date(century + yy, mm - 1, dd)
  if (date.getMonth() !== mm - 1 || date.getDate() !== dd) return null
  return date
}

// Czy w dniu refIso (lub dziś) osoba nie ukończyła 18 lat — co do dnia
function isUnder18(pesel, refIso) {
  const birth = peselBirthDate(pesel)
  if (!birth) return false
  const ref = refIso ? new Date(refIso + 'T00:00:00') : new Date()
  ref.setHours(0, 0, 0, 0)
  const eighteenth = new Date(birth.getFullYear() + 18, birth.getMonth(), birth.getDate())
  return eighteenth > ref
}

function formatDateTime(iso) {
  if (!iso) return '—'
  const d = new Date(iso)
  return d.toLocaleDateString('pl-PL') + ', ' + d.toLocaleTimeString('pl-PL', { hour: '2-digit', minute: '2-digit' })
}

// ─── Zakładka: Dane kursu ─────────────────────────────────────────────

function CourseForm({ initial, onSaved }) {
  const [form, setForm]           = useState({
    ...initial,
    exam_time: initial.exam_time ? initial.exam_time.slice(0, 5) : '',
    instructor_ids: (initial.instructors || []).map(i => i.id),
  })
  const [errors, setErrors]       = useState({})
  const [status, setStatus]       = useState('idle')
  const [allInstructors, setAllInstructors] = useState([])

  useEffect(() => {
    adminFetchInstructors().then(setAllInstructors).catch(() => {})
  }, [])

  const isRecert = form.course_type === 'recert'

  const instructorsCount = useMemo(() => {
    const n = parseInt(form.max_participants, 10)
    return n > 0 ? Math.ceil(n / 6) : 1
  }, [form.max_participants])

  function handleChange(e) {
    const { name, value, type, checked } = e.target
    setErrors(er => ({ ...er, [name]: '' }))
    setForm(f => ({ ...f, [name]: type === 'checkbox' ? checked : value }))
  }

  function handleDay(i, value) {
    setForm(f => { const d = [...f.course_days]; d[i] = value; return { ...f, course_days: d } })
  }

  function handleInstructorSlot(index, value) {
    setForm(f => {
      const ids = [...f.instructor_ids]
      ids[index] = value ? parseInt(value) : null
      return { ...f, instructor_ids: ids }
    })
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setStatus('loading')
    setErrors({})
    const payload = {
      ...form,
      max_participants: parseInt(form.max_participants),
      price: parseFloat(form.price) || 0,
      course_days: isRecert ? [] : form.course_days.filter(d => d),
      instructor_ids: isRecert ? [] : form.instructor_ids.filter(Boolean),
    }
    try {
      await adminUpdateCourse(initial.id, payload)
      const fresh = await adminFetchCourse(initial.id)
      setForm({ ...fresh, instructor_ids: (fresh.instructors || []).map(i => i.id) })
      setStatus('saved')
      onSaved && onSaved(fresh)
      setTimeout(() => setStatus('idle'), 2500)
    } catch (err) {
      setStatus('error')
      const data = err.response?.data
      if (data && typeof data === 'object') {
        const fe = {}
        for (const [k, v] of Object.entries(data)) fe[k] = Array.isArray(v) ? v[0] : String(v)
        setErrors(fe)
      }
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6 mt-6">

      <Section title="Informacje ogólne">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="field-label">Nr kursu</label>
            <input type="text" name="course_number" value={form.course_number || ''} onChange={handleChange} className="field-input" placeholder="np. 01, 14" />
          </div>
          <div>
            <label className="field-label">Data utworzenia</label>
            <input type="date" name="created_at" value={form.created_at || ''} onChange={handleChange} className="field-input" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="field-label">Typ kursu</label>
            <select name="course_type" value={form.course_type} onChange={handleChange} className="field-input">
              <option value="kpp">Kwalifikowana Pierwsza Pomoc</option>
              <option value="recert">Recertyfikacja</option>
            </select>
          </div>
          <div>
            <label className="field-label">Status</label>
            <select name="is_active" value={String(form.is_active)} onChange={e => setForm(f => ({ ...f, is_active: e.target.value === 'true' }))} className="field-input">
              <option value="true">Aktywny</option>
              <option value="false">Nieaktywny</option>
            </select>
          </div>
        </div>
        <label className="flex items-start gap-2 text-sm text-gray-700 cursor-pointer">
          <input type="checkbox" name="is_visible" checked={!!form.is_visible} onChange={handleChange} className="mt-0.5 accent-red-600" />
          <span>
            <span className="font-medium">Widoczny na liście kursów</span>
            <span className="block text-xs text-gray-400">Odznacza się automatycznie w pierwszym dniu kursu. Zaznacz, aby kurs znów pojawił się na stronie.</span>
          </span>
        </label>
        <Field label="Tytuł kursu" name="name" value={form.name} onChange={handleChange} error={errors.name} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Field label="Adres kursu" name="city" value={form.city} onChange={handleChange} error={errors.city} placeholder="np. 30-001 Kraków, ul. Medyczna 5" />
          <Field label="Liczba kursantów" name="max_participants" value={form.max_participants} onChange={handleChange} error={errors.max_participants} type="number" min="1" />
        </div>
        <Field label="Cena (zł)" name="price" value={form.price} onChange={handleChange} type="number" min="0" step="0.01" required={false} />
      </Section>

      <Section title="Terminy">
        {!isRecert && (
          <div>
            <label className="field-label">Dni kursu <span className="font-normal text-gray-400">(6 dat)</span></label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {(form.course_days.length < 6
                ? [...form.course_days, ...Array(6 - form.course_days.length).fill('')]
                : form.course_days
              ).map((d, i) => (
                <div key={i}>
                  <label className="text-xs text-gray-500 mb-1 block">Dzień {i + 1}</label>
                  <input type="date" value={d} onChange={e => handleDay(i, e.target.value)}
                    className={`field-input ${errors.course_days ? 'border-red-400 bg-red-50' : ''}`} />
                </div>
              ))}
            </div>
            {errors.course_days && <p className="text-red-500 text-xs mt-1">{errors.course_days}</p>}
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Field label="Data egzaminu" name="exam_date" value={form.exam_date || ''} onChange={handleChange} type="date" required={false} />
          <Field label="Godzina egzaminu" name="exam_time" value={form.exam_time || ''} onChange={handleChange} type="time" step="60" required={false} />
          <Field label="Miejsce egzaminu (kod pocztowy, adres)" name="exam_location" value={form.exam_location} onChange={handleChange} required={false} placeholder="np. 30-001 Kraków, ul. Medyczna 5" />
          <Field label="Link do grupy WhatsApp" name="whatsapp_link" value={form.whatsapp_link || ''} onChange={handleChange} required={false} placeholder="https://chat.whatsapp.com/..." />
        </div>
      </Section>

      <Section title={isRecert ? 'Organizacja' : 'Organizacja kursu'}>
        <InstSelect label="Kierownik podmiotu" name="entity_director" value={form.entity_director} onChange={handleChange} instructors={allInstructors} />
        {!isRecert && (
          <InstSelect label="Kierownik merytoryczny kursu" name="academic_director" value={form.academic_director} onChange={handleChange} instructors={allInstructors} />
        )}
      </Section>

      {!isRecert && (
        <Section
          title="Prowadzący"
          subtitle={`${instructorsCount} prowadzący${instructorsCount > 1 ? 'ch' : ''} (1 na każdych 6 kursantów)`}
        >
          {allInstructors.length === 0 ? (
            <p className="text-sm text-gray-400">Brak ratowników w bazie.</p>
          ) : (
            <div className="space-y-3">
              {Array.from({ length: instructorsCount }, (_, i) => (
                <div key={i}>
                  <label className="field-label">Prowadzący {i + 1}</label>
                  <select
                    value={form.instructor_ids[i] ?? ''}
                    onChange={e => handleInstructorSlot(i, e.target.value)}
                    className="field-input"
                  >
                    <option value="">— wybierz ratownika —</option>
                    {allInstructors.map(inst => (
                      <option key={inst.id} value={inst.id}>
                        {inst.full_name}{inst.specializations.length > 0 ? ` (${inst.specializations.join(', ')})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          )}
        </Section>
      )}

      <Section title={isRecert ? 'Komisja egzaminacyjna' : 'Komisja egzaminacyjna i psycholog'}>
        {!isRecert && (
          <InstSelect label="Psycholog" name="psychologist" value={form.psychologist} onChange={handleChange} instructors={allInstructors} required={false} nameOnly />
        )}
        <div className={!isRecert ? 'border-t border-gray-100 pt-4 mt-2' : ''}>
          {!isRecert && (
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Skład komisji egzaminacyjnej</p>
          )}
          <InstSelect label="Przewodniczący komisji" name="committee_chair" value={form.committee_chair} onChange={handleChange} instructors={allInstructors} required={false} />
          <InstSelect label="Członek komisji 1" name="committee_member1" value={form.committee_member1} onChange={handleChange} instructors={allInstructors} required={false} />
          <InstSelect label="Członek komisji 2" name="committee_member2" value={form.committee_member2} onChange={handleChange} instructors={allInstructors} required={false} />
        </div>
      </Section>

      <div className="flex items-center gap-4 pb-8">
        <button type="submit" disabled={status === 'loading'}
          className="bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold px-8 py-3 rounded-xl text-sm transition-colors">
          {status === 'loading' ? 'Zapisywanie…' : 'Zapisz zmiany'}
        </button>
        {status === 'saved' && <span className="text-green-600 text-sm font-medium">Zapisano.</span>}
        {status === 'error' && <span className="text-red-600 text-sm">Błąd zapisu. Sprawdź pola.</span>}
      </div>
    </form>
  )
}

// ─── Excel export ─────────────────────────────────────────────────────

function exportToExcel(enrollments, courseName) {
  const headers = [
    'Lp.', 'Nazwisko', 'Imię', 'PESEL', 'Data urodzenia',
    'Email', 'Telefon',
    'Ulica', 'Nr domu', 'Nr mieszkania', 'Kod pocztowy', 'Miejscowość',
    'Nr certyfikatu', 'Data wydania certyfikatu',
    'Zaliczka', 'Zgoda na zdjęcia', 'Data zapisu',
  ]
  const rows = enrollments.map((e, i) => [
    i + 1,
    e.last_name,
    e.first_name,
    String(e.pesel),
    formatDate(e.birth_date),
    e.email,
    e.phone,
    e.street,
    e.house_number,
    e.apartment_number || '',
    e.zip_code,
    e.city,
    e.cert_number || '',
    formatDate(e.cert_date),
    paymentStatus(e).label,
    e.photo_consent ? 'Tak' : 'Nie',
    formatDateTime(e.created_at),
  ])

  const ws = XLSX.utils.aoa_to_sheet([headers, ...rows])
  ws['!cols'] = [
    { wch: 4 }, { wch: 18 }, { wch: 15 }, { wch: 13 }, { wch: 14 },
    { wch: 26 }, { wch: 13 },
    { wch: 22 }, { wch: 9 }, { wch: 11 }, { wch: 11 }, { wch: 16 },
    { wch: 18 }, { wch: 22 },
    { wch: 10 }, { wch: 16 }, { wch: 18 },
  ]

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, ws, 'Uczestnicy')

  const slug = (courseName || 'kurs').replace(/\s+/g, '_').replace(/[^\w_-]/g, '').slice(0, 40)
  XLSX.writeFile(wb, `uczestnicy_${slug}.xlsx`)
}

// ─── Zakładka: Uczestnicy ─────────────────────────────────────────────

// Skan certyfikatu i podpisane oświadczenie (recertyfikacja): podgląd w tabeli uczestników
function DocumentBadges({ enrollment }) {
  const docs = enrollment.documents || {}
  return (
    <div className="flex gap-1 mt-1" onClick={ev => ev.stopPropagation()}>
      {DOCUMENT_KINDS.map(({ kind, label }) => {
        const doc = docs[kind]
        const short = kind === 'certificate' ? 'Cert.' : 'Ośw.'
        return doc ? (
          <button
            key={kind}
            onClick={() => adminOpenDocument(enrollment.id, kind).catch(() => alert('Nie udało się otworzyć pliku.'))}
            title={`${label}: ${doc.original_name} – otwórz`}
            className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 hover:bg-emerald-100"
          >{short} ✓</button>
        ) : (
          <span key={kind} title={`${label}: brak`} className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-gray-100 text-gray-400">{short} –</span>
        )
      })}
    </div>
  )
}

// Dodawanie / podmiana / usuwanie dokumentów w oknie edycji uczestnika
function EnrollmentDocumentsEditor({ enrollment, onChange }) {
  const [docs, setDocs]   = useState(enrollment.documents || {})
  const [busy, setBusy]   = useState('')
  const [error, setError] = useState('')

  async function run(kind, action) {
    setBusy(kind)
    setError('')
    try {
      const next = await action()
      setDocs(next)
      onChange(next)
    } catch (err) {
      setError(uploadErrorMessage(err))
    } finally {
      setBusy('')
    }
  }

  function upload(kind, file) {
    if (!file) return
    const msg = checkDocumentFile(file)
    if (msg) { setError(msg); return }
    run(kind, () => adminUploadDocument(enrollment.id, kind, file))
  }

  return (
    <div className="mt-4 space-y-2">
      {DOCUMENT_KINDS.map(({ kind, label }) => {
        const doc = docs[kind]
        return (
          <div key={kind} className="flex flex-wrap items-center justify-between gap-3 text-sm">
            <div className="min-w-0">
              <span className="text-gray-700">{label}: </span>
              {doc ? (
                <button type="button" onClick={() => adminOpenDocument(enrollment.id, kind).catch(() => setError('Nie udało się otworzyć pliku.'))} className="text-blue-600 hover:underline break-all">
                  {doc.original_name || 'plik'}
                </button>
              ) : <span className="text-gray-400">brak</span>}
              {doc && (
                <span className="text-xs text-gray-400"> · {new Date(doc.uploaded_at).toLocaleDateString('pl-PL')}{doc.uploaded_by_admin ? ' (admin)' : ''}</span>
              )}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {doc && (
                <button type="button" disabled={busy === kind} onClick={() => run(kind, () => adminDeleteDocument(enrollment.id, kind))} className="text-xs text-gray-400 hover:text-red-600 disabled:opacity-50">Usuń</button>
              )}
              <label className={`text-xs font-semibold text-blue-600 hover:underline ${busy === kind ? 'opacity-50 cursor-wait' : 'cursor-pointer'}`}>
                {busy === kind ? 'Wysyłanie…' : doc ? 'Zmień' : 'Dodaj'}
                <input type="file" accept={DOCUMENT_ACCEPT} className="hidden" disabled={busy === kind}
                  onChange={e => { upload(kind, e.target.files[0]); e.target.value = '' }} />
              </label>
            </div>
          </div>
        )
      })}
      <button type="button" onClick={() => adminDownloadStatement(enrollment.id).catch(() => setError('Nie udało się pobrać oświadczenia.'))} className="text-xs text-blue-600 hover:underline">
        Pobierz oświadczenie do podpisu (z danymi uczestnika)
      </button>
      {error && <p className="text-red-600 text-xs">{error}</p>}
    </div>
  )
}

function EditEnrollmentModal({ enrollment, courseType, onSave, onDocuments, onClose }) {
  const [form, setForm] = useState({
    first_name: enrollment.first_name,
    last_name: enrollment.last_name,
    pesel: enrollment.pesel,
    birth_date: enrollment.birth_date,
    email: enrollment.email,
    phone: enrollment.phone,
    zip_code: enrollment.zip_code,
    city: enrollment.city,
    street: enrollment.street,
    house_number: enrollment.house_number,
    apartment_number: enrollment.apartment_number || '',
    cert_number: enrollment.cert_number || '',
    cert_date: enrollment.cert_date || '',
    photo_consent: enrollment.photo_consent,
    payment_status: enrollment.payment_status || 'none',
  })
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  function set(e) {
    const { name, value, type, checked } = e.target
    setForm(f => ({ ...f, [name]: type === 'checkbox' ? checked : value }))
  }

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const payload = { ...form, birth_date: form.birth_date || null, cert_date: form.cert_date || null }
      if (!payload.pesel) delete payload.pesel
      const res = await adminUpdateEnrollment(enrollment.id, payload)
      onSave(res.data)
    } catch (err) {
      const emailErr = err.response?.data?.email
      setError(emailErr ? [].concat(emailErr).join(' ') : 'Błąd zapisu. Sprawdź dane.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h2 className="text-base font-bold text-gray-900">Edytuj dane uczestnika</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-2xl leading-none">×</button>
        </div>
        <form onSubmit={submit} className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label">Imię <span className="text-red-500">*</span></label>
              <input name="first_name" value={form.first_name} onChange={set} className="field-input" required />
            </div>
            <div>
              <label className="field-label">Nazwisko <span className="text-red-500">*</span></label>
              <input name="last_name" value={form.last_name} onChange={set} className="field-input" required />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label">PESEL {enrollment.pesel && <span className="text-red-500">*</span>}</label>
              {enrollment.pesel
                ? <input name="pesel" value={form.pesel} onChange={set} className="field-input font-mono" maxLength={11} required />
                : <input disabled value="usunięto" className="field-input text-gray-300 italic bg-gray-50 cursor-not-allowed" />
              }
            </div>
            <div>
              <label className="field-label">Data urodzenia {enrollment.birth_date && <span className="text-red-500">*</span>}</label>
              <input type="date" name="birth_date" value={form.birth_date || ''} onChange={set} className="field-input" required={!!enrollment.birth_date} />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label">E-mail</label>
              <input type="email" name="email" value={form.email} onChange={set} className="field-input" />
            </div>
            <div>
              <label className="field-label">Telefon</label>
              <input name="phone" value={form.phone} onChange={set} className="field-input" />
            </div>
          </div>
          <div className="border-t border-gray-100 pt-4">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Adres</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="field-label">Kod pocztowy <span className="text-red-500">*</span></label>
                <input name="zip_code" value={form.zip_code} onChange={set} className="field-input" required />
              </div>
              <div className="col-span-2">
                <label className="field-label">Miejscowość <span className="text-red-500">*</span></label>
                <input name="city" value={form.city} onChange={set} className="field-input" required />
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3">
              <div>
                <label className="field-label">Ulica <span className="text-red-500">*</span></label>
                <input name="street" value={form.street} onChange={set} className="field-input" required />
              </div>
              <div>
                <label className="field-label">Nr domu <span className="text-red-500">*</span></label>
                <input name="house_number" value={form.house_number} onChange={set} className="field-input" required />
              </div>
              <div>
                <label className="field-label">Nr mieszk.</label>
                <input name="apartment_number" value={form.apartment_number} onChange={set} className="field-input" />
              </div>
            </div>
          </div>
          {courseType === 'recert' && (
            <div className="border-t border-gray-100 pt-4">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Certyfikat (recertyfikacja)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="field-label">Numer certyfikatu</label>
                  <input name="cert_number" value={form.cert_number} onChange={set} className="field-input" placeholder="np. KPP/2021/00123" />
                </div>
                <div>
                  <label className="field-label">Data wydania certyfikatu</label>
                  <input type="date" name="cert_date" value={form.cert_date} onChange={set} className="field-input" />
                </div>
              </div>
              <EnrollmentDocumentsEditor enrollment={enrollment} onChange={onDocuments} />
            </div>
          )}
          <div className="border-t border-gray-100 pt-4 flex items-center gap-8">
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" name="photo_consent" checked={form.photo_consent} onChange={set} className="h-4 w-4 accent-red-600 rounded" />
              <span className="text-sm text-gray-700">Zgoda na zdjęcia</span>
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-gray-700">Płatność:</span>
              <select name="payment_status" value={form.payment_status} onChange={set} className="text-sm border border-gray-300 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500">
                <option value="none">Brak</option>
                <option value="deposit">Zaliczka</option>
                <option value="paid">Opłacony</option>
              </select>
            </div>
          </div>
          {error && <p className="text-red-600 text-sm">{error}</p>}
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={saving}
              className="bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold px-7 py-2.5 rounded-xl text-sm transition-colors">
              {saving ? 'Zapisywanie…' : 'Zapisz zmiany'}
            </button>
            <button type="button" onClick={onClose} className="text-gray-500 hover:text-gray-800 px-4 py-2.5 text-sm font-medium">Anuluj</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function TransferModal({ enrollment, courses, currentCourseId, onTransfer, onClose }) {
  const [targetId, setTargetId] = useState('')
  const [busy, setBusy]         = useState(false)
  const [error, setError]       = useState('')

  const available = (courses || []).filter(c => String(c.id) !== String(currentCourseId))

  async function handleTransfer() {
    if (!targetId) return
    setBusy(true)
    setError('')
    try {
      await adminUpdateEnrollment(enrollment.id, { course: parseInt(targetId) })
      onTransfer(enrollment.id)
    } catch {
      setError('Nie udało się przenieść. Kurs może być pełny.')
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl max-w-md w-full p-6" onClick={e => e.stopPropagation()}>
        <div className="flex flex-wrap items-center justify-between mb-4 gap-3">
          <h2 className="text-base font-bold text-gray-900">Przenieś uczestnika</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-2xl leading-none">×</button>
        </div>
        <p className="text-sm text-gray-600 mb-4">
          Przenosisz: <span className="font-semibold text-gray-900">{enrollment.last_name} {enrollment.first_name}</span>
        </p>
        <label className="field-label">Kurs docelowy <span className="text-red-500">*</span></label>
        {courses === null ? (
          <p className="text-sm text-gray-400 my-3">Ładowanie kursów…</p>
        ) : (
          <select value={targetId} onChange={e => setTargetId(e.target.value)} className="field-input mb-4">
            <option value="">— wybierz kurs —</option>
            {available.map(c => (
              <option key={c.id} value={c.id}>
                {c.name} · {c.city} ({formatDate(c.start_date)})
                {c.spots_left <= 0 ? ' — PEŁNY' : ` · ${c.spots_left} miejsc`}
              </option>
            ))}
          </select>
        )}
        {error && <p className="text-red-600 text-sm mb-3">{error}</p>}
        <div className="flex flex-wrap gap-3">
          <button onClick={handleTransfer} disabled={!targetId || busy || courses === null}
            className="bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold px-6 py-2.5 rounded-xl text-sm transition-colors">
            {busy ? 'Przenoszenie…' : 'Przenieś'}
          </button>
          <button onClick={onClose} className="text-gray-500 hover:text-gray-800 px-4 py-2.5 text-sm font-medium">Anuluj</button>
        </div>
      </div>
    </div>
  )
}

function AddParticipantModal({ courseId, courseType, onSave, onClose }) {
  const [form, setForm] = useState({
    course: courseId,
    first_name: '',
    last_name: '',
    pesel: '',
    birth_date: '',
    email: '',
    phone: '',
    zip_code: '',
    city: '',
    street: '',
    house_number: '',
    apartment_number: '',
    cert_number: '',
    cert_date: '',
    payment_status: 'none',
    photo_consent: false,
  })
  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState('')

  function set(e) {
    const { name, value, type, checked } = e.target
    setForm(f => ({ ...f, [name]: type === 'checkbox' ? checked : value }))
  }

  async function submit(e) {
    e.preventDefault()
    setSaving(true)
    setError('')
    try {
      const payload = { ...form, cert_date: form.cert_date || null, birth_date: form.birth_date || null }
      const res = await adminCreateEnrollment(payload)
      onSave(res.data)
    } catch (err) {
      const data = err.response?.data
      if (data && typeof data === 'object') {
        const msgs = Object.values(data).flat().join(' ')
        setError(msgs || 'Błąd zapisu.')
      } else {
        setError('Błąd zapisu. Sprawdź dane.')
      }
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-gray-100">
          <h2 className="text-base font-bold text-gray-900">Dodaj uczestnika</h2>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700 text-2xl leading-none">×</button>
        </div>
        <form onSubmit={submit} className="p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label">Imię</label>
              <input name="first_name" value={form.first_name} onChange={set} className="field-input" />
            </div>
            <div>
              <label className="field-label">Nazwisko</label>
              <input name="last_name" value={form.last_name} onChange={set} className="field-input" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label">PESEL</label>
              <input name="pesel" value={form.pesel} onChange={set} className="field-input font-mono" maxLength={11} />
            </div>
            <div>
              <label className="field-label">Data urodzenia</label>
              <input type="date" name="birth_date" value={form.birth_date} onChange={set} className="field-input" />
            </div>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label">E-mail</label>
              <input type="email" name="email" value={form.email} onChange={set} className="field-input" />
            </div>
            <div>
              <label className="field-label">Telefon</label>
              <input name="phone" value={form.phone} onChange={set} className="field-input" />
            </div>
          </div>
          <div className="border-t border-gray-100 pt-4">
            <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Adres</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              <div>
                <label className="field-label">Kod pocztowy</label>
                <input name="zip_code" value={form.zip_code} onChange={set} className="field-input" />
              </div>
              <div className="col-span-2">
                <label className="field-label">Miejscowość</label>
                <input name="city" value={form.city} onChange={set} className="field-input" />
              </div>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-3">
              <div>
                <label className="field-label">Ulica</label>
                <input name="street" value={form.street} onChange={set} className="field-input" />
              </div>
              <div>
                <label className="field-label">Nr domu</label>
                <input name="house_number" value={form.house_number} onChange={set} className="field-input" />
              </div>
              <div>
                <label className="field-label">Nr mieszk.</label>
                <input name="apartment_number" value={form.apartment_number} onChange={set} className="field-input" />
              </div>
            </div>
          </div>
          {courseType === 'recert' && (
            <div className="border-t border-gray-100 pt-4">
              <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">Certyfikat (recertyfikacja)</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="field-label">Numer certyfikatu</label>
                  <input name="cert_number" value={form.cert_number} onChange={set} className="field-input" placeholder="np. KPP/2021/00123" />
                </div>
                <div>
                  <label className="field-label">Data wydania certyfikatu</label>
                  <input type="date" name="cert_date" value={form.cert_date} onChange={set} className="field-input" />
                </div>
              </div>
            </div>
          )}
          <div className="border-t border-gray-100 pt-4 flex items-center gap-8">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-gray-700">Płatność:</span>
              <select name="payment_status" value={form.payment_status} onChange={set} className="text-sm border border-gray-300 rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-red-500">
                <option value="none">Brak</option>
                <option value="deposit">Zaliczka</option>
                <option value="paid">Opłacony</option>
              </select>
            </div>
            <label className="flex items-center gap-2 cursor-pointer select-none">
              <input type="checkbox" name="photo_consent" checked={form.photo_consent} onChange={set} className="h-4 w-4 accent-red-600 rounded" />
              <span className="text-sm text-gray-700">Zgoda na zdjęcia</span>
            </label>
          </div>
          {error && <p className="text-red-600 text-sm">{error}</p>}
          <div className="flex items-center gap-3 pt-2">
            <button type="submit" disabled={saving}
              className="bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold px-7 py-2.5 rounded-xl text-sm transition-colors">
              {saving ? 'Dodawanie…' : 'Dodaj uczestnika'}
            </button>
            <button type="button" onClick={onClose} className="text-gray-500 hover:text-gray-800 px-4 py-2.5 text-sm font-medium">Anuluj</button>
          </div>
        </form>
      </div>
    </div>
  )
}

function EnrollmentTable({ courseId, courseName, examDate, startDate, courseType }) {
  // Wiek liczymy na dzień rozpoczęcia kursu (recertyfikacja: dzień egzaminu)
  const ageRefDate = courseType === 'recert' ? examDate : startDate
  const [enrollments, setEnrollments] = useState([])
  const [loading, setLoading]         = useState(true)

  // email mode
  const [emailMode, setEmailMode]   = useState(false)
  const [selected, setSelected]     = useState(new Set())
  const [subject, setSubject]       = useState('')
  const [body, setBody]             = useState('')
  const [attachments, setAttachments] = useState([])
  const [sending, setSending]       = useState(false)
  const [sendResult, setSendResult] = useState(null)

  // sms mode
  const [smsMode, setSmsMode]         = useState(false)
  const [smsMessage, setSmsMessage]   = useState('')
  const [smsSending, setSmsSending]   = useState(false)
  const [smsSendResult, setSmsSendResult] = useState(null)

  // inline actions
  const [confirm, setConfirm]             = useState(null) // { type: 'remove'|'delete', id }
  const [processingId, setProcessingId]   = useState(null)
  const [togglingDeposit, setTogglingDeposit] = useState(null)
  const [downloadingCert, setDownloadingCert] = useState(null)
  const [reordering, setReordering]           = useState(false)
  const [reorderError, setReorderError]       = useState('')

  // modals
  const [editingEnrollment, setEditingEnrollment]   = useState(null)
  const [transferEnrollment, setTransferEnrollment] = useState(null)
  const [allCourses, setAllCourses]                 = useState(null)
  const [deletionModal, setDeletionModal]           = useState(null) // enrollment object
  const [addingParticipant, setAddingParticipant]   = useState(false)

  useEffect(() => {
    adminFetchEnrollments(courseId)
      .then(setEnrollments)
      .finally(() => setLoading(false))
  }, [courseId])

  const PAYMENT_CYCLE = { none: 'deposit', deposit: 'paid', paid: 'none' }

  async function handleToggleDeposit(enrollment) {
    if (togglingDeposit) return
    const newVal = PAYMENT_CYCLE[enrollment.payment_status] || 'deposit'
    setTogglingDeposit(enrollment.id)
    setEnrollments(prev => prev.map(e => e.id === enrollment.id ? { ...e, payment_status: newVal } : e))
    try {
      await adminUpdateEnrollment(enrollment.id, { payment_status: newVal })
    } catch {
      setEnrollments(prev => prev.map(e => e.id === enrollment.id ? { ...e, payment_status: enrollment.payment_status } : e))
    } finally {
      setTogglingDeposit(null)
    }
  }

  // Kolejność na liście = Lp. we wszystkich dokumentach kursu
  async function saveOrder(next) {
    if (reordering) return
    const previous = enrollments
    setReordering(true)
    setReorderError('')
    setEnrollments(next)
    try {
      setEnrollments(await adminReorderEnrollments(courseId, next.map(e => e.id)))
    } catch (err) {
      setEnrollments(previous)
      setReorderError(err.response?.data?.detail || 'Nie udało się zapisać kolejności.')
    } finally {
      setReordering(false)
    }
  }

  function moveEnrollment(from, to) {
    const target = Math.max(0, Math.min(enrollments.length - 1, to))
    if (!Number.isInteger(target) || target === from) return
    const next = [...enrollments]
    const [moved] = next.splice(from, 1)
    next.splice(target, 0, moved)
    saveOrder(next)
  }

  function sortAlphabetically() {
    if (!confirm('Ustawić uczestników alfabetycznie? Numery Lp. w dokumentach zmienią się zgodnie z nową kolejnością.')) return
    const name = e => `${e.last_name} ${e.first_name}`
    saveOrder([...enrollments].sort((a, b) => name(a).localeCompare(name(b), 'pl')))
  }

  async function handleDelete(id) {
    setProcessingId(id)
    try {
      await adminDeleteEnrollment(id)
      setEnrollments(prev => prev.filter(e => e.id !== id))
      setSelected(prev => { const s = new Set(prev); s.delete(id); return s })
    } finally {
      setProcessingId(null)
      setConfirm(null)
    }
  }

  async function handleRemoveFromCourse(id) {
    setProcessingId(id)
    try {
      await adminUpdateEnrollment(id, { course: null })
      setEnrollments(prev => prev.filter(e => e.id !== id))
      setSelected(prev => { const s = new Set(prev); s.delete(id); return s })
    } finally {
      setProcessingId(null)
      setConfirm(null)
    }
  }

  async function handleSoftDelete(id, reason) {
    setProcessingId(id)
    try {
      await adminSoftDeleteEnrollment(id, reason)
      setEnrollments(prev => prev.filter(e => e.id !== id))
      setSelected(prev => { const s = new Set(prev); s.delete(id); return s })
      setDeletionModal(null)
      setConfirm(null)
    } finally {
      setProcessingId(null)
    }
  }

  async function handleAnonymize(id) {
    setProcessingId(id)
    try {
      const res = await adminAnonymizeEnrollment(id)
      setEnrollments(prev => prev.map(e => e.id === id ? res.data : e))
    } finally {
      setProcessingId(null)
      setConfirm(null)
    }
  }

  async function openTransfer(enrollment) {
    setTransferEnrollment(enrollment)
    if (allCourses === null) {
      try {
        const courses = await adminFetchCourses()
        setAllCourses(courses)
      } catch {
        setAllCourses([])
      }
    }
  }

  function toggleEmailMode() {
    setEmailMode(m => !m)
    setSmsMode(false)
    setSelected(new Set())
    setSendResult(null)
  }

  function toggleSmsMode() {
    setSmsMode(m => !m)
    setEmailMode(false)
    setSelected(new Set())
    setSmsSendResult(null)
  }

  function toggleSelect(id) {
    setSelected(prev => {
      const s = new Set(prev)
      s.has(id) ? s.delete(id) : s.add(id)
      return s
    })
  }

  function selectAll()   { setSelected(new Set(enrollments.map(e => e.id))) }
  function deselectAll() { setSelected(new Set()) }

  async function handleSend() {
    if (!subject.trim() || !body.trim() || selected.size === 0) return
    setSending(true)
    setSendResult(null)
    try {
      const res = await adminSendEmail([...selected], subject, body, attachments)
      setSendResult(res.data)
    } catch (err) {
      setSendResult({ error: true, detail: err.response?.data?.detail })
    } finally {
      setSending(false)
    }
  }

  async function handleSendSms() {
    if (!smsMessage.trim() || selected.size === 0) return
    setSmsSending(true)
    setSmsSendResult(null)
    try {
      const res = await adminSendSms([...selected], smsMessage)
      setSmsSendResult(res.data)
    } catch {
      setSmsSendResult({ error: true })
    } finally {
      setSmsSending(false)
    }
  }

  if (loading) return <div className="p-12 text-center text-gray-400 text-sm">Ładowanie…</div>

  const count = enrollments.length
  const suffix = count === 1 ? '' : count < 5 ? 'ów' : 'ów'

  return (
    <div className="mt-6">
      {addingParticipant && (
        <AddParticipantModal
          courseId={parseInt(courseId)}
          courseType={courseType}
          onSave={created => {
            setEnrollments(prev => [...prev, created])
            setAddingParticipant(false)
          }}
          onClose={() => setAddingParticipant(false)}
        />
      )}
      {editingEnrollment && (
        <EditEnrollmentModal
          enrollment={editingEnrollment}
          courseType={courseType}
          onSave={updated => {
            setEnrollments(prev => prev.map(e => e.id === updated.id ? updated : e))
            setEditingEnrollment(null)
          }}
          onDocuments={documents => {
            setEnrollments(prev => prev.map(e => e.id === editingEnrollment.id ? { ...e, documents } : e))
          }}
          onClose={() => setEditingEnrollment(null)}
        />
      )}
      {transferEnrollment && (
        <TransferModal
          enrollment={transferEnrollment}
          courses={allCourses}
          currentCourseId={courseId}
          onTransfer={id => {
            setEnrollments(prev => prev.filter(e => e.id !== id))
            setTransferEnrollment(null)
          }}
          onClose={() => setTransferEnrollment(null)}
        />
      )}
      {deletionModal && (
        <DeletionReasonModal
          participantName={`${deletionModal.last_name} ${deletionModal.first_name}`}
          onConfirm={reason => handleSoftDelete(deletionModal.id, reason)}
          onClose={() => setDeletionModal(null)}
        />
      )}

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between mb-4 gap-3">
        <p className="text-sm text-gray-500">
          {count} uczestnik{suffix}
          {reorderError && <span className="ml-3 text-red-600">{reorderError}</span>}
        </p>
        <div className="flex flex-wrap gap-2">
          {count > 1 && (
            <button
              onClick={sortAlphabetically}
              disabled={reordering}
              title="Ustawia Lp. według nazwisk"
              className="text-sm font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-50"
            >
              Ustaw alfabetycznie
            </button>
          )}
          <button
            onClick={() => exportToExcel(enrollments, courseName)}
            className="flex items-center gap-1.5 text-sm font-semibold text-white bg-green-600 hover:bg-green-700 active:bg-green-800 whitespace-nowrap px-4 py-2 rounded-lg transition-colors"
          >
            <span>↓</span> Pobierz listę (.xlsx)
          </button>
          <button
            onClick={toggleEmailMode}
            className={`flex items-center gap-1.5 text-sm font-semibold whitespace-nowrap px-4 py-2 rounded-lg transition-colors ${
              emailMode
                ? 'bg-gray-200 hover:bg-gray-300 text-gray-700'
                : 'bg-blue-600 hover:bg-blue-700 text-white'
            }`}
          >
            {emailMode ? 'Anuluj' : '✉ Wyślij maila'}
          </button>
          <button
            onClick={toggleSmsMode}
            className={`flex items-center gap-1.5 text-sm font-semibold whitespace-nowrap px-4 py-2 rounded-lg transition-colors ${
              smsMode
                ? 'bg-gray-200 hover:bg-gray-300 text-gray-700'
                : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }`}
          >
            {smsMode ? 'Anuluj' : '📱 Wyślij SMS'}
          </button>
          <button
            onClick={() => setAddingParticipant(true)}
            className="flex items-center gap-1.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 active:bg-red-800 whitespace-nowrap px-4 py-2 rounded-lg transition-colors"
          >
            + Dodaj uczestnika
          </button>
        </div>
      </div>

      {/* Panel SMS */}
      {smsMode && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 mb-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold text-emerald-900">
              Wybrano: <span className="text-emerald-700">{selected.size}</span> z {count}
            </p>
            <div className="flex gap-3 text-xs text-emerald-700">
              <button onClick={selectAll} className="hover:underline font-medium">Zaznacz wszystkich</button>
              <button onClick={deselectAll} className="hover:underline">Odznacz wszystkich</button>
            </div>
          </div>
          <div className="relative">
            <textarea
              placeholder="Treść SMS *"
              value={smsMessage}
              onChange={e => setSmsMessage(e.target.value)}
              maxLength={160}
              rows={4}
              className="w-full border border-emerald-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-400 bg-white resize-none"
            />
            <span className={`absolute bottom-2 right-3 text-xs ${smsMessage.length > 140 ? 'text-orange-500' : 'text-gray-400'}`}>
              {smsMessage.length}/160
            </span>
          </div>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-3">
              <button
                onClick={handleSendSms}
                disabled={smsSending || selected.size === 0 || !smsMessage.trim()}
                className="bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2 rounded-lg transition-colors"
              >
                {smsSending ? 'Wysyłanie…' : `Wyślij do wybranych (${selected.size})`}
              </button>
              {smsSendResult && !smsSendResult.error && (
                <span className="text-sm text-green-700 font-medium">
                  Wysłano: {smsSendResult.sent}
                  {smsSendResult.failed?.length > 0 && `, błędy: ${smsSendResult.failed.length}`}
                </span>
              )}
              {smsSendResult?.error && (
                <span className="text-sm text-red-600">Błąd wysyłki SMS.</span>
              )}
            </div>
            {smsSendResult?.failed?.length > 0 && (
              <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 space-y-1">
                {smsSendResult.failed.map((f, i) => (
                  <p key={i} className="text-xs text-red-700">
                    <span className="font-semibold">{f.name || `#${f.id}`}:</span> {f.error}
                  </p>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Panel email */}
      {emailMode && (
        <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 mb-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm font-semibold text-blue-900">
              Wybrano: <span className="text-blue-700">{selected.size}</span> z {count}
            </p>
            <div className="flex gap-3 text-xs text-blue-700">
              <button onClick={selectAll} className="hover:underline font-medium">Zaznacz wszystkich</button>
              <button onClick={deselectAll} className="hover:underline">Odznacz wszystkich</button>
            </div>
          </div>
          <input
            type="text"
            placeholder="Temat wiadomości *"
            value={subject}
            onChange={e => setSubject(e.target.value)}
            className="w-full border border-blue-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white"
          />
          <textarea
            placeholder="Treść wiadomości *"
            value={body}
            onChange={e => setBody(e.target.value)}
            rows={5}
            className="w-full border border-blue-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 bg-white resize-y"
          />
          <div className="space-y-1">
            <label className="inline-flex items-center gap-2 text-sm text-blue-700 font-medium cursor-pointer hover:underline">
              📎 Dodaj załącznik
              <input
                type="file"
                multiple
                className="hidden"
                onChange={e => {
                  const files = [...e.target.files]
                  setAttachments(prev => [...prev, ...files])
                  e.target.value = ''
                }}
              />
            </label>
            {attachments.map((file, i) => (
              <div key={i} className="flex items-center gap-2 text-xs text-blue-900">
                <span className="truncate">{file.name}</span>
                <span className="text-blue-500 shrink-0">({(file.size / 1024 / 1024).toFixed(1)} MB)</span>
                <button
                  onClick={() => setAttachments(prev => prev.filter((_, j) => j !== i))}
                  className="text-red-600 hover:underline shrink-0"
                >
                  usuń
                </button>
              </div>
            ))}
            {attachments.reduce((sum, f) => sum + f.size, 0) > 15 * 1024 * 1024 && (
              <p className="text-xs text-red-600">Załączniki razem mogą mieć najwyżej 15 MB.</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              onClick={handleSend}
              disabled={sending || selected.size === 0 || !subject.trim() || !body.trim()}
              className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-sm font-semibold px-5 py-2 rounded-lg transition-colors"
            >
              {sending ? 'Wysyłanie…' : `Wyślij do wybranych (${selected.size})`}
            </button>
            {sendResult && !sendResult.error && (
              <span className="text-sm text-green-700 font-medium">
                Wysłano: {sendResult.sent}
                {sendResult.failed?.length > 0 && `, błędy: ${sendResult.failed.length}`}
              </span>
            )}
            {sendResult?.error && (
              <span className="text-sm text-red-600">{sendResult.detail || 'Błąd wysyłki. Sprawdź konfigurację e-mail.'}</span>
            )}
          </div>
          {sendResult?.failed?.length > 0 && (
            <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 space-y-1">
              {sendResult.failed.map((f, i) => (
                <p key={i} className="text-xs text-red-700">
                  <span className="font-semibold">{f.name || `#${f.id}`}:</span> {f.error}
                </p>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tabela */}
      {enrollments.length === 0 ? (
        <div className="p-12 text-center text-gray-400 text-sm">Brak zapisanych uczestników na ten kurs.</div>
      ) : (
      <div className="bg-white rounded-xl border border-gray-200 overflow-x-auto">
        <table className="w-full min-w-max lg:min-w-0 text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50 text-left">
              {(emailMode || smsMode) && <th className="px-4 py-3.5 w-10"></th>}
              <th className="px-4 py-3.5 font-semibold text-gray-600 w-24" title="Numer w dokumentach kursu. Wpisz inny numer albo użyj strzałek, żeby przenieść uczestnika.">Lp.</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Uczestnik</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">PESEL</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Data ur.</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Data egzaminu</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Kontakt</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Adres</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Certyfikat</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Zaliczka</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Zgoda foto</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Zapisano</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600 text-right">Akcje</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {enrollments.map((e, idx) => (
              <tr
                key={e.id}
                className={`hover:bg-gray-50 transition-colors ${(emailMode || smsMode) && selected.has(e.id) ? emailMode ? 'bg-blue-50 hover:bg-blue-50' : 'bg-emerald-50 hover:bg-emerald-50' : ''}`}
                onClick={(emailMode || smsMode) ? () => toggleSelect(e.id) : undefined}
                style={(emailMode || smsMode) ? { cursor: 'pointer' } : undefined}
              >
                {(emailMode || smsMode) && (
                  <td className="px-4 py-4" onClick={ev => ev.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selected.has(e.id)}
                      onChange={() => toggleSelect(e.id)}
                      className={`h-4 w-4 rounded ${emailMode ? 'accent-blue-600' : 'accent-emerald-600'}`}
                    />
                  </td>
                )}
                <td className="px-4 py-4 whitespace-nowrap" onClick={ev => ev.stopPropagation()}>
                  <div className="flex items-center gap-1">
                    <input
                      key={`${e.id}-${idx}`}
                      type="number"
                      min="1"
                      max={enrollments.length}
                      defaultValue={idx + 1}
                      disabled={reordering}
                      aria-label={`Lp. – ${e.last_name} ${e.first_name}`}
                      onKeyDown={ev => { if (ev.key === 'Enter') ev.currentTarget.blur() }}
                      onBlur={ev => {
                        const to = parseInt(ev.currentTarget.value, 10) - 1
                        if (Number.isInteger(to) && to !== idx) moveEnrollment(idx, to)
                        else ev.currentTarget.value = idx + 1
                      }}
                      className="w-11 text-center text-sm tabular-nums text-gray-700 border border-gray-200 rounded px-1 py-0.5 focus:outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <div className="flex flex-col leading-none">
                      <button
                        onClick={() => moveEnrollment(idx, idx - 1)}
                        disabled={reordering || idx === 0}
                        title="Przenieś wyżej"
                        className="text-[10px] text-gray-400 hover:text-gray-900 disabled:opacity-20 disabled:hover:text-gray-400"
                      >▲</button>
                      <button
                        onClick={() => moveEnrollment(idx, idx + 1)}
                        disabled={reordering || idx === enrollments.length - 1}
                        title="Przenieś niżej"
                        className="text-[10px] text-gray-400 hover:text-gray-900 disabled:opacity-20 disabled:hover:text-gray-400"
                      >▼</button>
                    </div>
                  </div>
                </td>
                <td className="px-5 py-4 font-medium text-gray-900">{e.last_name} {e.first_name}</td>
                <td className="px-5 py-4 text-gray-600 font-mono tracking-wide whitespace-nowrap">
                  {e.pesel || <span className="text-gray-300 italic">usunięto</span>}
                  {isUnder18(e.pesel, ageRefDate) && (
                    <span className="ml-1.5 font-sans font-bold text-red-600" title="Uczestnik nie ukończy 18 lat do dnia rozpoczęcia kursu">!</span>
                  )}
                </td>
                <td className="px-5 py-4 text-gray-600 whitespace-nowrap">{e.birth_date ? formatDate(e.birth_date) : <span className="text-gray-300 italic">usunięto</span>}</td>
                <td className="px-5 py-4 text-gray-600 whitespace-nowrap">{examDate ? formatDate(examDate) : <span className="text-gray-300 italic">—</span>}</td>
                <td className="px-5 py-4 text-gray-600 text-xs leading-relaxed">
                  <div>{e.email}</div>
                  <div>{e.phone || <span className="text-gray-300 italic">usunięto</span>}</div>
                </td>
                <td className="px-5 py-4 text-gray-600 text-xs leading-relaxed">
                  <div>{e.street} {e.house_number}{e.apartment_number ? `/${e.apartment_number}` : ''}</div>
                  <div>{e.zip_code} {e.city}</div>
                </td>
                <td className="px-5 py-4 text-gray-600 text-xs leading-relaxed">
                  {e.cert_number || e.cert_date ? (
                    <>
                      {e.cert_number && <div className="font-mono">{e.cert_number}</div>}
                      {e.cert_date && <div className="text-gray-400">{formatDate(e.cert_date)}</div>}
                    </>
                  ) : <span className="text-gray-300">—</span>}
                  {courseType === 'recert' && <DocumentBadges enrollment={e} />}
                </td>
                <td className="px-5 py-4">
                  <button
                    onClick={ev => { ev.stopPropagation(); if (!emailMode) handleToggleDeposit(e) }}
                    disabled={togglingDeposit === e.id || emailMode}
                    title={[e.group_name && `Grupa: ${e.group_name}`, !emailMode && 'Kliknij, aby zmienić'].filter(Boolean).join(' · ')}
                    className={`text-xs font-semibold px-2.5 py-1 rounded-full transition-opacity ${
                      togglingDeposit === e.id ? 'opacity-40 cursor-wait' : emailMode ? '' : 'hover:opacity-70 cursor-pointer'
                    } ${paymentStatus(e).cls}`}
                  >
                    {paymentStatus(e).label}
                  </button>
                </td>
                <td className="px-5 py-4">
                  <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${e.photo_consent ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
                    {e.photo_consent ? 'Tak' : 'Nie'}
                  </span>
                </td>
                <td className="px-5 py-4 text-gray-400 text-xs whitespace-nowrap">{formatDateTime(e.created_at)}</td>
                <td className="px-4 py-4 text-right">
                  {!emailMode && !smsMode && (
                    confirm?.id === e.id ? (
                      confirm.type === 'anonymize' ? (
                        <div className="text-right">
                          <p className="text-xs text-gray-600 mb-2 max-w-[260px] ml-auto leading-relaxed">
                            Czy usunąć wszystkie dane wrażliwe użytkownika? Dane zostaną usunięte trwale.
                          </p>
                          <div className="flex gap-2 justify-end">
                            <button
                              onClick={() => handleAnonymize(e.id)}
                              disabled={processingId === e.id}
                              className="text-xs font-semibold px-3 py-1.5 rounded-md bg-red-600 text-white hover:bg-red-700 disabled:opacity-50 transition-colors"
                            >
                              {processingId === e.id ? '…' : 'Tak, usuń dane'}
                            </button>
                            <button onClick={() => setConfirm(null)} className="text-xs font-semibold px-3 py-1.5 rounded-md bg-gray-100 text-gray-600 hover:bg-gray-200 transition-colors">Anuluj</button>
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2 justify-end whitespace-nowrap">
                          <span className="text-xs text-gray-500">
                            {confirm.type === 'softdelete' ? 'Usunąć uczestnika?' : 'Usunąć z kursu?'}
                          </span>
                          <button
                            onClick={() => confirm.type === 'softdelete' ? handleSoftDelete(e.id, '') : handleRemoveFromCourse(e.id)}
                            disabled={processingId === e.id}
                            className="text-xs font-semibold text-red-600 hover:text-red-800 disabled:opacity-50"
                          >
                            {processingId === e.id ? '…' : 'Tak'}
                          </button>
                          <button onClick={() => setConfirm(null)} className="text-xs text-gray-400 hover:text-gray-600">Nie</button>
                        </div>
                      )
                    ) : (
                      <div className="flex flex-col items-end gap-1.5">
                        <div className="flex gap-1.5">
                          <button onClick={() => setEditingEnrollment(e)} className="text-xs font-semibold px-2.5 py-1 rounded-md bg-blue-100 text-blue-700 hover:bg-blue-200 transition-colors">Edytuj</button>
                          <button onClick={() => openTransfer(e)} className="text-xs font-semibold px-2.5 py-1 rounded-md bg-amber-100 text-amber-700 hover:bg-amber-200 transition-colors">Przenieś</button>
                          <button
                            onClick={async () => {
                              setDownloadingCert(e.id)
                              try { await adminDownloadCertificate(e.id, e.last_name, e.first_name) }
                              catch { alert('Błąd pobierania certyfikatu. Sprawdź czy plik certyfikat.docx istnieje w szablonach.') }
                              finally { setDownloadingCert(null) }
                            }}
                            disabled={downloadingCert === e.id}
                            className="text-xs font-semibold px-2.5 py-1 rounded-md bg-emerald-100 text-emerald-700 hover:bg-emerald-200 disabled:opacity-50 transition-colors"
                          >
                            {downloadingCert === e.id ? '…' : 'Certyfikat'}
                          </button>
                          <button
                            onClick={async () => {
                              const newVal = !e.certificate_visible
                              setEnrollments(prev => prev.map(x => x.id === e.id ? { ...x, certificate_visible: newVal } : x))
                              try { await adminUpdateEnrollment(e.id, { certificate_visible: newVal }) }
                              catch { setEnrollments(prev => prev.map(x => x.id === e.id ? { ...x, certificate_visible: !newVal } : x)) }
                            }}
                            title={e.certificate_visible ? 'Uczestnik widzi certyfikat w swoim panelu — kliknij, aby ukryć' : 'Udostępnij certyfikat w panelu uczestnika'}
                            className={`text-xs font-semibold px-2.5 py-1 rounded-md transition-colors ${
                              e.certificate_visible
                                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                            }`}
                          >
                            {e.certificate_visible ? '✓ Certyfikat widoczny' : 'Pokaż certyfikat'}
                          </button>
                        </div>
                        <div className="flex gap-1.5">
                          <button onClick={() => setConfirm({ type: 'remove', id: e.id })} className="text-xs font-semibold px-2.5 py-1 rounded-md bg-gray-100 text-gray-600 hover:bg-gray-200 transition-colors">Usuń z kursu</button>
                          <button
                            onClick={() => e.payment_status !== 'none' ? setDeletionModal(e) : setConfirm({ type: 'softdelete', id: e.id })}
                            className="text-xs font-semibold px-2.5 py-1 rounded-md bg-red-100 text-red-600 hover:bg-red-200 transition-colors"
                          >
                            Usuń uczestnika
                          </button>
                        </div>
                        {e.pesel && <button onClick={() => setConfirm({ type: 'anonymize', id: e.id })} className="text-xs font-semibold px-2.5 py-1 rounded-md bg-purple-100 text-purple-700 hover:bg-purple-200 transition-colors">Usuń dane wrażliwe</button>}
                      </div>
                    )
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}
    </div>
  )
}

// ─── Główny widok ─────────────────────────────────────────────────────

export default function CourseDetail() {
  const { id }    = useParams()
  const navigate  = useNavigate()
  const [course, setCourse]   = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')
  const [tab, setTab]         = useState('dane')
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [deleting, setDeleting]           = useState(false)

  useEffect(() => {
    adminFetchCourse(id)
      .then(setCourse)
      .catch(() => setError('Nie udało się pobrać kursu.'))
      .finally(() => setLoading(false))
  }, [id])

  async function handleDeleteCourse() {
    setDeleting(true)
    try {
      await adminDeleteCourse(id)
      navigate('/admin/courses')
    } catch {
      setDeleting(false)
      setDeleteConfirm(false)
    }
  }

  if (loading) return <div className="p-4 sm:p-6 lg:p-8 text-gray-400 text-sm">Ładowanie…</div>
  if (error)   return <div className="p-4 sm:p-6 lg:p-8 text-red-600 text-sm">{error}</div>

  return (
    <div className="p-4 sm:p-6 lg:p-8">
      <button onClick={() => navigate('/admin/courses')}
        className="text-sm text-gray-400 hover:text-red-600 transition-colors mb-6 block">
        ← Wróć do listy kursów
      </button>

      <div className="flex flex-wrap items-start justify-between mb-2 gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-gray-900">{course.name}</h1>
          <p className="text-gray-400 text-sm mt-1">
            {course.city} · {formatDate(course.start_date)} – {formatDate(course.end_date)}
          </p>
        </div>
        <div className="flex items-center gap-3 mt-1">
          <span className={`text-xs font-semibold px-3 py-1.5 rounded-full ${course.is_active ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'}`}>
            {course.is_active ? 'Aktywny' : 'Nieaktywny'}
          </span>
          {deleteConfirm ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-gray-500">Na pewno usunąć kurs?</span>
              <button
                onClick={handleDeleteCourse}
                disabled={deleting}
                className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-600 text-white hover:bg-red-700 disabled:opacity-60 transition-colors"
              >
                {deleting ? 'Usuwanie…' : 'Tak, usuń'}
              </button>
              <button onClick={() => setDeleteConfirm(false)} className="text-xs text-gray-400 hover:text-gray-700">Anuluj</button>
            </div>
          ) : (
            <button
              onClick={() => setDeleteConfirm(true)}
              className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 transition-colors"
            >
              Usuń kurs
            </button>
          )}
        </div>
      </div>

      {/* Zakładki */}
      <div className="flex gap-1 border-b border-gray-200 mt-6 overflow-x-auto overflow-y-hidden -mx-4 px-4 sm:mx-0 sm:px-0">
        {[['dane', 'Dane kursu'], ['uczestnicy', `Uczestnicy (${course.max_participants - course.spots_left}/${course.max_participants})`], ['grupy', 'Grupy zorganizowane'], ['egzamin', 'Egzamin'], ['dokumenty', 'Dokumenty'], ['obsluga', 'Obsługa kursu']].map(([key, label]) => (
          <button key={key} onClick={() => setTab(key)}
            className={`px-4 py-2.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors border-b-2 -mb-px ${
              tab === key ? 'border-red-600 text-red-600' : 'border-transparent text-gray-500 hover:text-gray-800'
            }`}>
            {label}
          </button>
        ))}
      </div>

      {tab === 'dane' && <div className="max-w-4xl"><CourseForm initial={course} onSaved={setCourse} /></div>}
      {tab === 'uczestnicy' && <EnrollmentTable courseId={id} courseName={course.name} examDate={course.exam_date} startDate={course.start_date} courseType={course.course_type} />}
      {tab === 'grupy' && <div className="max-w-4xl"><CourseGroupsTab courseId={id} /></div>}
      {tab === 'egzamin' && <div className="max-w-5xl"><ExamTab courseId={id} course={course} /></div>}
      {tab === 'dokumenty' && <div className="max-w-4xl"><DocumentsTab courseId={id} courseType={course.course_type} /></div>}
      {tab === 'obsluga' && <div className="max-w-4xl"><CourseManagementTab courseId={id} courseType={course.course_type} /></div>}
    </div>
  )
}

// ─── Zakładka: Dokumenty ──────────────────────────────────────────────

const DOCUMENTS_KPP = [
  { filename: 'oswiadczenie', label: 'Oświadczenie', description: '' },
  { filename: 'sprzet',       label: 'Sprzęt',       description: '' },
  { filename: 'sale',         label: 'Sale',          description: '' },
  { filename: 'wniosek',      label: 'Wniosek',       description: '' },
  { filename: 'prosba',       label: 'Prośba',        description: '' },
  { filename: 'instruktorzy', label: 'Instruktorzy',  description: '' },
]

const DOCUMENTS_RECERT = [
  { filename: 'prosba-recertyfikacja', label: 'Prośba o recertyfikację', description: '' },
  { filename: 'informacja-kpp',        label: 'Informacja KPP',          description: '' },
]

const XLSX_DOCUMENTS = [
  { filename: 'program', label: 'Program zajęć', description: '' },
]

const EXAM_SCORE_OPTIONS  = ['3', '3.5', '4', '4.5', '5']
const THEORY_GRADE_OPTIONS = ['2', '3', '3.5', '4', '4.5', '5']
const THEORY_MAX_POINTS   = 30

const EXAM_SUBTABS = [
  { id: 'teoretyczny', label: 'Teoretyczny' },
  { id: 'praktyczny',  label: 'Praktyczny' },
  { id: 'zbiorczy',    label: 'Zbiorczy' },
]

// Komisja egzaminacyjna — każdy członek wystawia własne oceny z egzaminu praktycznego,
// a ich średnia trafia do jego kolumny w ocenie zbiorczej
export const COMMITTEE_ROLES = [
  { id: 'chair',   label: 'Przewodniczący komisji', courseField: 'committee_chair' },
  { id: 'member1', label: 'Członek komisji',        courseField: 'committee_member1' },
  { id: 'member2', label: 'Członek komisji',        courseField: 'committee_member2' },
]
const PRACTICAL_TASKS = [['rko', 'RKO'], ['zad1', 'ZAD 1'], ['zad2', 'ZAD 2']]
export const practicalFields = role => PRACTICAL_TASKS.map(([task]) => `exam_${role}_${task}`)

function examColumns(subtab, course, practicalRole) {
  if (subtab === 'teoretyczny') return [
    { field: 'exam_theory_attempt1', label: 'I podejście',    type: 'points' },
    { field: 'exam_theory_attempt2', label: 'II podejście',   type: 'points' },
    { field: 'exam_theory_grade',    label: 'Ocena końcowa',  type: 'select', options: THEORY_GRADE_OPTIONS },
  ]
  if (subtab === 'praktyczny') {
    if (!practicalRole) return []
    return PRACTICAL_TASKS.map(([task, label]) => (
      { field: `exam_${practicalRole}_${task}`, label, type: 'select', options: EXAM_SCORE_OPTIONS }
    ))
  }
  return [
    { field: 'exam_committee_chair',   label: '1. Przewodniczący komisji', person: course?.committee_chair,   type: 'select', options: EXAM_SCORE_OPTIONS },
    { field: 'exam_committee_member1', label: '2. Członek komisji',        person: course?.committee_member1, type: 'select', options: EXAM_SCORE_OPTIONS },
    { field: 'exam_committee_member2', label: '3. Członek komisji',        person: course?.committee_member2, type: 'select', options: EXAM_SCORE_OPTIONS },
  ]
}

const COMMITTEE_GRADE_FIELDS = examColumns('zbiorczy').map(c => c.field)
const ALL_EXAM_FIELDS = [
  ...examColumns('teoretyczny').map(c => c.field),
  ...COMMITTEE_ROLES.flatMap(r => practicalFields(r.id)),
  ...COMMITTEE_GRADE_FIELDS,
]
const toScore = v => v != null ? String(parseFloat(v)) : ''

// Używany też w panelu prowadzącego: własne API, edycja tylko wybranych pól, bez losowania
export function ExamTab({
  courseId, course,
  fetchEnrollments = adminFetchEnrollments,
  updateEnrollment = adminUpdateEnrollment,
  editableFields = null,
  showFillRandom = true,
  initialSubtab = 'teoretyczny',
  practicalRoles = COMMITTEE_ROLES.map(r => r.id),   // role komisji, których oceny praktyczne widać
}) {
  const [subtab, setSubtab]           = useState(initialSubtab)
  const [practicalRole, setPracticalRole] = useState(practicalRoles[0] ?? null)
  const [enrollments, setEnrollments] = useState([])
  const [loading, setLoading]         = useState(true)
  const [scores, setScores]           = useState({})   // { [enrollmentId]: { [apiField]: '4.5' } }
  const [saving, setSaving]           = useState({})   // { [enrollmentId-field]: true }
  const [filling, setFilling]         = useState(false)

  useEffect(() => {
    fetchEnrollments(courseId)
      .then(data => {
        const active = data.filter(e => !e.is_deleted)
        setEnrollments(active)
        const init = {}
        active.forEach(e => {
          init[e.id] = {}
          ALL_EXAM_FIELDS.forEach(f => { init[e.id][f] = toScore(e[f]) })
        })
        setScores(init)
      })
      .finally(() => setLoading(false))
  }, [courseId])

  const columns = examColumns(subtab, course, practicalRole)
  const showAvg = subtab !== 'teoretyczny'
  const isEditable = field => !editableFields || editableFields.includes(field)
  const subtabReadOnly = columns.every(c => !isEditable(c.field))

  function avg(id) {
    const s = scores[id] || {}
    const vals = columns.map(c => parseFloat(s[c.field])).filter(v => !isNaN(v))
    if (!vals.length) return ''
    const raw = vals.reduce((a, b) => a + b, 0) / vals.length
    const rounded = Math.round(raw * 2) / 2
    return rounded % 1 === 0 ? String(rounded) : rounded.toFixed(1)
  }

  function setScore(enrollmentId, field, value) {
    setScores(prev => ({ ...prev, [enrollmentId]: { ...prev[enrollmentId], [field]: value } }))
  }

  // Ocenę zbiorczą członka komisji przelicza backend po zapisie jego ocen praktycznych
  function applyCommitteeGrades(enrollmentId, data) {
    setScores(prev => ({
      ...prev,
      [enrollmentId]: { ...prev[enrollmentId], ...Object.fromEntries(COMMITTEE_GRADE_FIELDS.map(f => [f, toScore(data[f])])) },
    }))
  }

  async function save(enrollmentId, field, value, prevValue) {
    const key = `${enrollmentId}-${field}`
    setSaving(prev => ({ ...prev, [key]: true }))
    try {
      const res = await updateEnrollment(enrollmentId, { [field]: value === '' ? null : parseFloat(value) })
      applyCommitteeGrades(enrollmentId, res.data)
    } catch {
      setScore(enrollmentId, field, prevValue)
    } finally {
      setSaving(prev => ({ ...prev, [key]: false }))
    }
  }

  function handleSelect(enrollmentId, field, value) {
    const prevValue = scores[enrollmentId]?.[field] ?? ''
    setScore(enrollmentId, field, value)
    save(enrollmentId, field, value, prevValue)
  }

  // Punkty z testu: zapis po opuszczeniu pola, tylko liczby całkowite 0–30
  const [pointsBefore, setPointsBefore] = useState({})
  function handlePointsBlur(enrollmentId, field, value) {
    const key = `${enrollmentId}-${field}`
    const prevValue = pointsBefore[key] ?? ''
    if (value === prevValue) return
    const n = Number(value)
    if (value !== '' && (!Number.isInteger(n) || n < 0 || n > THEORY_MAX_POINTS)) {
      setScore(enrollmentId, field, prevValue)
      return
    }
    save(enrollmentId, field, value, prevValue)
  }

  async function handleFillRandom() {
    const label = EXAM_SUBTABS.find(t => t.id === subtab).label.toLowerCase()
    if (!confirm(`Wypełnić losowo egzamin ${label} wszystkich uczestników? Obecne wyniki w tej zakładce zostaną nadpisane.`)) return
    const pickFrom = arr => arr[Math.floor(Math.random() * arr.length)]
    const randomValue = col => {
      if (col.type === 'points') {
        // II podejście tylko gdy pierwsze się nie udało — przy losowaniu zostawiamy puste
        // Losujemy wynik zdający: 27–30 pkt
        return col.field === 'exam_theory_attempt2' ? '' : String(27 + Math.floor(Math.random() * (THEORY_MAX_POINTS - 27 + 1)))
      }
      if (col.field === 'exam_theory_grade') return '5'
      return pickFrom(col.options)
    }
    const prevScores = scores
    const next = { ...scores }
    enrollments.forEach(e => {
      next[e.id] = { ...next[e.id] }
      columns.forEach(c => { next[e.id][c.field] = randomValue(c) })
    })
    setScores(next)
    setFilling(true)
    try {
      const responses = await Promise.all(enrollments.map(e => updateEnrollment(e.id, Object.fromEntries(
        columns.map(c => [c.field, next[e.id][c.field] === '' ? null : parseFloat(next[e.id][c.field])])
      ))))
      responses.forEach((res, i) => applyCommitteeGrades(enrollments[i].id, res.data))
    } catch {
      setScores(prevScores)
      alert('Nie udało się zapisać wszystkich wyników. Odśwież stronę i sprawdź wyniki.')
    } finally {
      setFilling(false)
    }
  }

  const inputClass = key => `w-20 text-center text-sm border rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-red-400 transition-colors ${
    saving[key] ? 'border-yellow-400 bg-yellow-50' : 'border-gray-200 bg-white'
  }`

  // Zwykła funkcja (nie komponent), żeby pole punktów nie traciło fokusu przy każdym re-renderze
  function renderCell(enrollmentId, col) {
    const key = `${enrollmentId}-${col.field}`
    const val = scores[enrollmentId]?.[col.field] ?? ''
    if (!isEditable(col.field)) {
      if (val === '') return <span className="text-gray-300">—</span>
      return (
        <span className="font-medium text-gray-700">
          {val.replace('.', ',')}{col.type === 'points' && <span className="text-xs text-gray-400">/{THEORY_MAX_POINTS}</span>}
        </span>
      )
    }
    if (col.type === 'points') {
      return (
        <div className="inline-flex items-center gap-1">
          <input
            type="number"
            min="0"
            max={THEORY_MAX_POINTS}
            step="1"
            value={val}
            onFocus={() => setPointsBefore(prev => ({ ...prev, [key]: val }))}
            onChange={e => setScore(enrollmentId, col.field, e.target.value)}
            onBlur={e => handlePointsBlur(enrollmentId, col.field, e.target.value)}
            className={inputClass(key)}
          />
          <span className="text-xs text-gray-400">/{THEORY_MAX_POINTS}</span>
        </div>
      )
    }
    // Stara ocena spoza skali (sprzed zmiany) — pokazujemy ją, żeby nie zniknęła z widoku
    const options = val !== '' && !col.options.includes(val) ? [val, ...col.options] : col.options
    return (
      <select
        value={val}
        onChange={e => handleSelect(enrollmentId, col.field, e.target.value)}
        disabled={saving[key]}
        className={inputClass(key)}
      >
        <option value="">—</option>
        {options.map(o => <option key={o} value={o}>{o.replace('.', ',')}</option>)}
      </select>
    )
  }

  if (loading) return <p className="text-gray-400 text-sm mt-8">Ładowanie…</p>
  if (!enrollments.length) return <p className="text-gray-400 text-sm mt-8">Brak uczestników na tym kursie.</p>

  return (
    <div className="mt-6">
      <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
        <div className="inline-flex bg-gray-100 rounded-lg p-1">
          {EXAM_SUBTABS.map(t => (
            <button
              key={t.id}
              onClick={() => setSubtab(t.id)}
              className={`text-sm font-semibold px-4 py-1.5 rounded-md transition-colors ${
                subtab === t.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500 hover:text-gray-800'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
        {showFillRandom && columns.length > 0 && (
          <button
            onClick={handleFillRandom}
            disabled={filling}
            className="text-sm font-semibold whitespace-nowrap px-4 py-2 rounded-lg border border-gray-200 text-gray-600 hover:bg-gray-50 disabled:opacity-50 transition-colors"
          >
            {filling ? 'Zapisywanie…' : 'Wypełnij losowo'}
          </button>
        )}
      </div>
      {subtab === 'praktyczny' && practicalRoles.length > 1 && (
        <div className="flex gap-2 mb-3 flex-wrap">
          {COMMITTEE_ROLES.filter(r => practicalRoles.includes(r.id)).map(r => (
            <button
              key={r.id}
              onClick={() => setPracticalRole(r.id)}
              className={`text-left text-sm px-3 py-1.5 rounded-lg border transition-colors ${
                practicalRole === r.id ? 'border-red-600 bg-red-50 text-red-700' : 'border-gray-200 text-gray-600 hover:bg-gray-50'
              }`}
            >
              <span className="font-semibold">{r.label}</span>
              <span className="block text-xs">{course?.[r.courseField] || 'nie wybrano'}</span>
            </button>
          ))}
        </div>
      )}
      {subtab === 'praktyczny' && practicalRoles.length === 1 && (
        <p className="text-sm text-gray-500 mb-3">
          Twoje oceny jako: <span className="font-semibold text-gray-800">
            {COMMITTEE_ROLES.find(r => r.id === practicalRole)?.label.toLowerCase()}
          </span>
        </p>
      )}
      {subtab === 'praktyczny' && !practicalRole ? (
        <p className="text-gray-400 text-sm mt-8">
          Nie jesteś w komisji egzaminacyjnej tego kursu — oceny z egzaminu praktycznego wpisują jej członkowie.
        </p>
      ) : (<>
      <div className="bg-white rounded-2xl border border-gray-200 overflow-x-auto shadow-sm">
        <table className="w-full min-w-max lg:min-w-0 text-sm">
          <thead>
            <tr className="border-b border-gray-100 bg-gray-50 text-left">
              <th className="px-5 py-3.5 font-semibold text-gray-600 w-12">Lp.</th>
              <th className="px-5 py-3.5 font-semibold text-gray-600">Imię i nazwisko</th>
              {columns.map(c => (
                <th key={c.field} className="px-5 py-3.5 font-semibold text-gray-600 text-center align-top">
                  {c.label}
                  {subtab === 'zbiorczy' && (
                    <div className={`text-xs font-normal mt-0.5 ${c.person ? 'text-gray-500' : 'text-gray-300 italic'}`}>
                      {c.person || 'nie wybrano'}
                    </div>
                  )}
                </th>
              ))}
              {showAvg && <th className="px-5 py-3.5 font-semibold text-gray-600 text-center align-top">Średnia</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {enrollments.map((e, i) => {
              const average = showAvg ? avg(e.id) : ''
              return (
                <tr key={e.id} className="hover:bg-gray-50 transition-colors">
                  <td className="px-5 py-3 text-gray-400 font-medium">{String(i + 1).padStart(2, '0')}</td>
                  <td className="px-5 py-3 font-medium text-gray-900">
                    {e.last_name} {e.first_name}
                  </td>
                  {columns.map(c => (
                    <td key={c.field} className="px-5 py-3 text-center">{renderCell(e.id, c)}</td>
                  ))}
                  {showAvg && (
                    <td className="px-5 py-3 text-center">
                      {average
                        ? <span className={`font-bold text-sm ${parseFloat(average) >= 3 ? 'text-emerald-600' : 'text-red-600'}`}>{average}</span>
                        : <span className="text-gray-300">—</span>
                      }
                    </td>
                  )}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-gray-400 mt-3">
        {subtabReadOnly
          ? 'Tylko do odczytu.'
          : subtab === 'teoretyczny'
          ? 'Punkty zapisywane po opuszczeniu pola, ocena końcowa od razu po wybraniu. Oceny: 2; 3; 3,5; 4; 4,5; 5.'
          : subtab === 'praktyczny'
          ? 'Oceny zapisywane automatycznie po wybraniu. Średnia trafia do kolumny tego członka komisji w ocenie zbiorczej.'
          : 'Oceny członków komisji wyliczane z ich ocen z egzaminu praktycznego; można je poprawić ręcznie.'}
      </p>
      </>)}
    </div>
  )
}

function DocumentsTab({ courseId, courseType }) {
  const DOCUMENTS = courseType === 'recert' ? DOCUMENTS_RECERT : DOCUMENTS_KPP
  const [downloading, setDownloading] = useState(null)
  const [downloaded, setDownloaded]   = useState(new Set())
  const [error, setError]             = useState('')

  // Pliki kursu
  const [courseFiles, setCourseFiles]     = useState([])
  const [uploadLabel, setUploadLabel]     = useState('')
  const [uploadFile, setUploadFile]       = useState(null)
  const [uploading, setUploading]         = useState(false)
  const [uploadError, setUploadError]     = useState('')
  const [deletingFile, setDeletingFile]   = useState(null)
  const [downloadingFile, setDownloadingFile] = useState(null)

  useEffect(() => {
    adminGetCourseFiles(courseId).then(setCourseFiles).catch(() => {})
  }, [courseId])

  async function handleUpload(e) {
    e.preventDefault()
    if (!uploadFile) return
    setUploading(true)
    setUploadError('')
    try {
      const created = await adminUploadCourseFile(courseId, uploadFile, uploadLabel || uploadFile.name)
      setCourseFiles(prev => [...prev, created])
      setUploadLabel('')
      setUploadFile(null)
      e.target.reset()
    } catch {
      setUploadError('Nie udało się przesłać pliku.')
    } finally {
      setUploading(false)
    }
  }

  async function handleDownloadFile(cf) {
    setDownloadingFile(cf.id)
    try {
      const response = await adminDownloadCourseFile(cf.id)
      const url = window.URL.createObjectURL(new Blob([response.data], { type: response.headers['content-type'] }))
      const a = document.createElement('a')
      a.href = url
      const ext = cf.filename.includes('.') ? '.' + cf.filename.split('.').pop() : ''
      a.download = `${cf.label}${ext}`
      a.click()
      window.URL.revokeObjectURL(url)
    } catch {
      setUploadError('Nie udało się pobrać pliku.')
    } finally {
      setDownloadingFile(null)
    }
  }

  async function handleDeleteFile(cf) {
    setDeletingFile(cf.id)
    try {
      await adminDeleteCourseFile(cf.id)
      setCourseFiles(prev => prev.filter(f => f.id !== cf.id))
    } catch {
      setUploadError('Nie udało się usunąć pliku.')
    } finally {
      setDeletingFile(null)
    }
  }

  async function handleDownload(filename, label) {
    setDownloading(filename)
    setError('')
    try {
      await adminDownloadDocument(courseId, filename, label)
      setDownloaded(prev => new Set([...prev, filename]))
    } catch {
      setError('Nie udało się pobrać dokumentu.')
    } finally {
      setDownloading(null)
    }
  }

  async function handleDownloadPdf(filename, label) {
    const key = `pdf_${filename}`
    setDownloading(key)
    setError('')
    try {
      await adminDownloadDocumentPdf(courseId, filename, label)
      setDownloaded(prev => new Set([...prev, key]))
    } catch {
      setError('Nie udało się pobrać dokumentu PDF. Upewnij się, że Microsoft Word jest zainstalowany na serwerze.')
    } finally {
      setDownloading(null)
    }
  }

  async function handleDownloadXlsx(filename, label) {
    setDownloading(`xlsx_${filename}`)
    setError('')
    try {
      await adminDownloadXlsx(courseId, filename, label)
      setDownloaded(prev => new Set([...prev, `xlsx_${filename}`]))
    } catch {
      setError('Nie udało się pobrać dokumentu.')
    } finally {
      setDownloading(null)
    }
  }

  return (
    <div className="mt-6 space-y-3">
      {DOCUMENTS.map(({ filename, label, description }) => {
        const isDoneDocx = downloaded.has(filename)
        const isDonePdf  = downloaded.has(`pdf_${filename}`)
        const isLoadingDocx = downloading === filename
        const isLoadingPdf  = downloading === `pdf_${filename}`
        return (
          <div key={filename} className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">{label}</p>
              {description && <p className="text-xs text-gray-400 mt-0.5">{description}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => handleDownload(filename, label)}
                disabled={isLoadingDocx || isLoadingPdf}
                className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
                  isDoneDocx ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700 active:bg-red-800'
                }`}
              >
                {isLoadingDocx ? 'Pobieranie…' : isDoneDocx ? '✓ .docx' : '↓ Pobierz .docx'}
              </button>
              <button
                onClick={() => handleDownloadPdf(filename, label)}
                disabled={isLoadingDocx || isLoadingPdf}
                className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
                  isDonePdf ? 'bg-green-600 hover:bg-green-700' : 'bg-gray-600 hover:bg-gray-700 active:bg-gray-800'
                }`}
              >
                {isLoadingPdf ? 'Pobieranie…' : isDonePdf ? '✓ .pdf' : '↓ Pobierz .pdf'}
              </button>
            </div>
          </div>
        )
      })}
      {XLSX_DOCUMENTS.map(({ filename, label, description }) => {
        const key = `xlsx_${filename}`
        const isDone = downloaded.has(key)
        const isLoading = downloading === key
        return (
          <div key={key} className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">{label}</p>
              {description && <p className="text-xs text-gray-400 mt-0.5">{description}</p>}
            </div>
            <button
              onClick={() => handleDownloadXlsx(filename, label)}
              disabled={isLoading}
              className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
                isDone ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700 active:bg-red-800'
              }`}
            >
              {isLoading ? 'Pobieranie…' : isDone ? '✓ Pobrane' : '↓ Pobierz .xlsx'}
            </button>
          </div>
        )
      })}
      {error && <p className="text-red-600 text-sm">{error}</p>}

      {/* ── Pliki kursu ── */}
      <div className="mt-8 border-t border-gray-100 pt-6">
        <h3 className="text-sm font-bold text-gray-700 mb-4">Pliki kursu</h3>

        {courseFiles.length > 0 && (
          <div className="space-y-2 mb-5">
            {courseFiles.map(cf => (
              <div key={cf.id} className="bg-white rounded-xl border border-gray-200 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold text-gray-900">{cf.label}</p>
                  <p className="text-xs text-gray-400">{cf.filename}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={() => handleDownloadFile(cf)}
                    disabled={downloadingFile === cf.id || deletingFile === cf.id}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 transition-colors"
                  >
                    {downloadingFile === cf.id ? '…' : '↓ Pobierz'}
                  </button>
                  <button
                    onClick={() => handleDeleteFile(cf)}
                    disabled={downloadingFile === cf.id || deletingFile === cf.id}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-600 disabled:opacity-50 transition-colors"
                  >
                    {deletingFile === cf.id ? '…' : 'Usuń'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleUpload} className="bg-gray-50 rounded-xl border border-dashed border-gray-300 p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="field-label">Nazwa pliku</label>
              <input
                type="text"
                value={uploadLabel}
                onChange={e => setUploadLabel(e.target.value)}
                placeholder="np. Prośba, Wniosek"
                className="field-input"
              />
            </div>
            <div>
              <label className="field-label">Plik</label>
              <input
                type="file"
                onChange={e => setUploadFile(e.target.files[0] || null)}
                className="field-input text-sm"
                required
              />
            </div>
          </div>
          {uploadError && <p className="text-red-600 text-xs">{uploadError}</p>}
          <button
            type="submit"
            disabled={uploading || !uploadFile}
            className="text-sm font-semibold whitespace-nowrap px-4 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white disabled:opacity-50 transition-colors"
          >
            {uploading ? 'Przesyłanie…' : '+ Dodaj plik'}
          </button>
        </form>
      </div>
    </div>
  )
}

// ─── Zakładka: Obsługa kursu ──────────────────────────────────────────

const MANAGEMENT_DOCUMENTS_KPP = [
  { filename: 'sprawozdanie-egzamin', label: 'Sprawozdanie z egzaminu KPP', description: '' },
]

const MANAGEMENT_DOCUMENTS_RECERT = [
  { filename: 'sprawozdanie-egzamin-rec', label: 'Sprawozdanie z egzaminu recertyfikacyjnego', description: '' },
]

const MANAGEMENT_XLSX_DOCUMENTS_KPP = [
  { filename: 'egzamin', label: 'Karty oceny egzaminu', description: 'Teoria, praktyczny, zbiorczy i zestawienie do sprawozdania – z ocenami wpisanymi w zakładce Egzamin' },
]

const MANAGEMENT_XLSX_DOCUMENTS_RECERT = [
  { filename: 'obsluga-egzaminu-rec', label: 'Obsługa egzaminu recertyfikacyjnego', description: 'Dane, teoria, praktyczny, zbiorczy i zestawienie do sprawozdania – z ocenami wpisanymi w zakładce Egzamin' },
]

function CourseManagementTab({ courseId, courseType }) {
  const DOCUMENTS      = courseType === 'recert' ? MANAGEMENT_DOCUMENTS_RECERT      : MANAGEMENT_DOCUMENTS_KPP
  const XLSX_DOCUMENTS = courseType === 'recert' ? MANAGEMENT_XLSX_DOCUMENTS_RECERT : MANAGEMENT_XLSX_DOCUMENTS_KPP
  const [downloading, setDownloading] = useState(null)
  const [downloaded, setDownloaded]   = useState(new Set())
  const [error, setError]             = useState('')

  async function handleDownloadZaliczeniaZip() {
    const key = 'zaliczenia_zip'
    setDownloading(key)
    setError('')
    try {
      await adminDownloadZaliczeniaZip(courseId, 'zaliczenia_tematow_KPP')
      setDownloaded(prev => new Set([...prev, key]))
    } catch (err) {
      const msg = err.response?.data?.detail
      setError(msg || 'Nie udało się pobrać zaliczeń. Sprawdź czy szablon zaliczenia_tematow_KPP.docx istnieje.')
    } finally {
      setDownloading(null)
    }
  }

  const isLoadingZaliczeniaZip = downloading === 'zaliczenia_zip'
  const isDoneZaliczeniaZip    = downloaded.has('zaliczenia_zip')

  async function handleDownload(filename, label) {
    setDownloading(filename)
    setError('')
    try {
      await adminDownloadDocument(courseId, filename, label)
      setDownloaded(prev => new Set([...prev, filename]))
    } catch {
      setError('Nie udało się pobrać dokumentu.')
    } finally {
      setDownloading(null)
    }
  }

  async function handleDownloadPdf(filename, label) {
    const key = `pdf_${filename}`
    setDownloading(key)
    setError('')
    try {
      await adminDownloadDocumentPdf(courseId, filename, label)
      setDownloaded(prev => new Set([...prev, key]))
    } catch {
      setError('Nie udało się pobrać dokumentu PDF.')
    } finally {
      setDownloading(null)
    }
  }

  async function handleDownloadManagementXlsx(filename, label) {
    const key = `mgmt_xlsx_${filename}`
    setDownloading(key)
    setError('')
    try {
      await adminDownloadXlsx(courseId, filename, label)
      setDownloaded(prev => new Set([...prev, key]))
    } catch {
      setError('Nie udało się pobrać dokumentu.')
    } finally {
      setDownloading(null)
    }
  }

  async function handleDownloadAttendance() {
    const key = 'obecnosc'
    setDownloading(key)
    setError('')
    try {
      await adminDownloadAttendanceXlsx(courseId, 'obecnosc', 'obecnosc')
      setDownloaded(prev => new Set([...prev, key]))
    } catch (err) {
      const msg = err.response?.data?.detail
      setError(msg || 'Nie udało się pobrać karty obecności.')
    } finally {
      setDownloading(null)
    }
  }

  async function handleDownloadCertificatesZip() {
    const key = 'certyfikaty_zip'
    setDownloading(key)
    setError('')
    try {
      await adminDownloadCertificatesZip(courseId)
      setDownloaded(prev => new Set([...prev, key]))
    } catch (err) {
      const msg = err.response?.data?.detail
      setError(msg || 'Nie udało się pobrać certyfikatów. Sprawdź czy szablon certyfikat.docx istnieje.')
    } finally {
      setDownloading(null)
    }
  }

  const isLoadingAttendance   = downloading === 'obecnosc'
  const isDoneAttendance      = downloaded.has('obecnosc')
  const isLoadingCertZip      = downloading === 'certyfikaty_zip'
  const isDoneCertZip         = downloaded.has('certyfikaty_zip')

  return (
    <div className="mt-6 space-y-3">
      <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-gray-900">Karta obecności uczestników</p>
          <p className="text-xs text-gray-400 mt-0.5">Osobny arkusz dla każdego uczestnika z jego danymi</p>
        </div>
        <button
          onClick={handleDownloadAttendance}
          disabled={isLoadingAttendance}
          className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
            isDoneAttendance ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700 active:bg-red-800'
          }`}
        >
          {isLoadingAttendance ? 'Pobieranie…' : isDoneAttendance ? '✓ Pobrane' : '↓ Pobierz .xlsx'}
        </button>
      </div>

      <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-gray-900">Certyfikaty wszystkich uczestników</p>
          <p className="text-xs text-gray-400 mt-0.5">Jeden plik .zip z certyfikatem .docx dla każdego uczestnika</p>
        </div>
        <button
          onClick={handleDownloadCertificatesZip}
          disabled={isLoadingCertZip}
          className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
            isDoneCertZip ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700 active:bg-red-800'
          }`}
        >
          {isLoadingCertZip ? 'Generowanie…' : isDoneCertZip ? '✓ Pobrane' : '↓ Pobierz certyfikaty (.zip)'}
        </button>
      </div>

      {courseType === 'kpp' && (
        <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-gray-900">Zaliczenia tematów KPP</p>
            <p className="text-xs text-gray-400 mt-0.5">Jeden plik .zip z dokumentem zaliczenia dla każdego uczestnika</p>
          </div>
          <button
            onClick={handleDownloadZaliczeniaZip}
            disabled={isLoadingZaliczeniaZip}
            className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
              isDoneZaliczeniaZip ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700 active:bg-red-800'
            }`}
          >
            {isLoadingZaliczeniaZip ? 'Generowanie…' : isDoneZaliczeniaZip ? '✓ Pobrane' : '↓ Pobierz zaliczenia (.zip)'}
          </button>
        </div>
      )}

      {DOCUMENTS.map(({ filename, label, description }) => {
        const isDoneDocx    = downloaded.has(filename)
        const isDonePdf     = downloaded.has(`pdf_${filename}`)
        const isLoadingDocx = downloading === filename
        const isLoadingPdf  = downloading === `pdf_${filename}`
        return (
          <div key={filename} className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">{label}</p>
              {description && <p className="text-xs text-gray-400 mt-0.5">{description}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => handleDownload(filename, label)}
                disabled={isLoadingDocx || isLoadingPdf}
                className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
                  isDoneDocx ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700 active:bg-red-800'
                }`}
              >
                {isLoadingDocx ? 'Pobieranie…' : isDoneDocx ? '✓ .docx' : '↓ Pobierz .docx'}
              </button>
              <button
                onClick={() => handleDownloadPdf(filename, label)}
                disabled={isLoadingDocx || isLoadingPdf}
                className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
                  isDonePdf ? 'bg-green-600 hover:bg-green-700' : 'bg-gray-600 hover:bg-gray-700 active:bg-gray-800'
                }`}
              >
                {isLoadingPdf ? 'Pobieranie…' : isDonePdf ? '✓ .pdf' : '↓ Pobierz .pdf'}
              </button>
            </div>
          </div>
        )
      })}
      {XLSX_DOCUMENTS.map(({ filename, label, description }) => {
        const key       = `mgmt_xlsx_${filename}`
        const isDone    = downloaded.has(key)
        const isLoading = downloading === key
        return (
          <div key={key} className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-gray-900">{label}</p>
              {description && <p className="text-xs text-gray-400 mt-0.5">{description}</p>}
            </div>
            <button
              onClick={() => handleDownloadManagementXlsx(filename, label)}
              disabled={isLoading}
              className={`flex items-center gap-1.5 text-sm font-semibold text-white whitespace-nowrap px-4 py-2 rounded-lg transition-colors disabled:opacity-60 ${
                isDone ? 'bg-green-600 hover:bg-green-700' : 'bg-red-600 hover:bg-red-700 active:bg-red-800'
              }`}
            >
              {isLoading ? 'Pobieranie…' : isDone ? '✓ Pobrane' : '↓ Pobierz .xlsx'}
            </button>
          </div>
        )
      })}
      {error && <p className="text-red-600 text-sm">{error}</p>}
    </div>
  )
}

// ─── Helpers ──────────────────────────────────────────────────────────

function Section({ title, subtitle, children }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm space-y-4">
      <div className="mb-2">
        <h2 className="text-base font-bold text-gray-900">{title}</h2>
        {subtitle && <p className="text-xs text-gray-400 mt-0.5">{subtitle}</p>}
      </div>
      {children}
    </div>
  )
}

function Field({ label, name, value, onChange, error, required = true, type = 'text', placeholder, ...rest }) {
  return (
    <div>
      <label className="field-label">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <input type={type} name={name} value={value} onChange={onChange} placeholder={placeholder}
        className={`field-input ${error ? 'border-red-400 bg-red-50' : ''}`} {...rest} />
      {error && <p className="text-red-500 text-xs mt-1">{error}</p>}
    </div>
  )
}

function InstSelect({ label, name, value, onChange, error, required = true, instructors = [], nameOnly = false }) {
  return (
    <div>
      <label className="field-label">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <select
        name={name}
        value={value}
        onChange={onChange}
        className={`field-input ${error ? 'border-red-400 bg-red-50' : ''}`}
      >
        <option value="">— wybierz —</option>
        {instructors.map(inst => {
          const val = nameOnly ? `${inst.first_name} ${inst.last_name}` : inst.full_name
          return (
            <option key={inst.id} value={val}>
              {inst.full_name}{inst.specializations.length > 0 ? ` (${inst.specializations.join(', ')})` : ''}
            </option>
          )
        })}
      </select>
      {error && <p className="text-red-500 text-xs mt-1">{error}</p>}
    </div>
  )
}
