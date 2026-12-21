import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { fetchCourses, submitEnrollment, resendActivation } from '../../api/courses'
import { fetchMyProfile, enrollMe } from '../../api/participant'
import { DOCUMENT_ACCEPT, checkDocumentFile, uploadDocumentByToken, uploadMyDocument } from '../../api/enrollmentDocuments'
import { startPayment } from '../../api/payments'

const EMPTY = {
  course: '',
  website: '',  // pułapka na boty — ukryte pole, człowiek go nie wypełni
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
  password: '',
  confirm_password: '',
  photo_consent: false,
  terms_accepted: false,
  data_consent: false,
  schedule_consent: false,
  cert_validity_consent: false,
  employment_consent: false,
  is_group: false,  // grupa zorganizowana — płaci firma, zapis bez płatności i proformy
  group_code: '',
  invoice_company: false,
  company_name: '',
  company_nip: '',
  company_zip_code: '',
  company_city: '',
  company_street: '',
}

const COMPANY_KEYS = ['invoice_company', 'company_name', 'company_nip', 'company_zip_code', 'company_city', 'company_street']

// Grupa zorganizowana: kod zamiast danych do faktury (faktura jest dla firmy, która zgłosiła grupę)
function billingData(form) {
  if (form.is_group) return { is_group: true, group_code: form.group_code.trim(), invoice_company: false }
  return Object.fromEntries(COMPANY_KEYS.map(k => [k, form[k]]))
}

function validateBilling(form) {
  const e = {}
  if (form.is_group) {
    if (!form.group_code.trim()) e.group_code = 'Podaj kod grupy.'
    return e
  }
  if (!form.invoice_company) return e
  if (!form.company_name.trim())   e.company_name = 'Podaj nazwę firmy.'
  if (!/^\d{10}$/.test(form.company_nip.replace(/[-\s]/g, ''))) e.company_nip = 'NIP musi mieć 10 cyfr.'
  if (!/^\d{2}-\d{3}$/.test(form.company_zip_code)) e.company_zip_code = 'Format: XX-XXX'
  if (!form.company_city.trim())   e.company_city = 'Podaj miejscowość.'
  if (!form.company_street.trim()) e.company_street = 'Podaj ulicę i numer.'
  return e
}

export default function EnrollForm() {
  const [searchParams] = useSearchParams()
  const [courses, setCourses]   = useState([])
  const [form, setForm]         = useState({ ...EMPTY, course: searchParams.get('kurs') || '' })
  const [errors, setErrors]     = useState({})
  const [status, setStatus]     = useState('idle') // idle | loading | success | error
  const [serverError, setServerError] = useState('')
  const [enrolledEmail, setEnrolledEmail] = useState('')
  const [resendState, setResendState] = useState('idle') // idle | loading | sent | error
  const [emailExists, setEmailExists] = useState(null)  // null | {active: bool}
  const [paymentUrl, setPaymentUrl]   = useState('')
  const [paymentMethod, setPaymentMethod] = useState('online') // online | cash (jak w § 4 regulaminu)
  // Skan certyfikatu (recertyfikacja, opcjonalny) — wysyłany osobno zaraz po zapisie
  const [certFile, setCertFile]       = useState(null)
  const [enrolledRecert, setEnrolledRecert] = useState(false)
  const [certUploadFailed, setCertUploadFailed] = useState(false)

  // Zalogowany uczestnik
  const [isLoggedIn, setIsLoggedIn]   = useState(() => !!localStorage.getItem('participant_access_token'))
  const [accountEmail, setAccountEmail] = useState('')
  const [profile, setProfile]         = useState(null)
  const [profileLoading, setProfileLoading] = useState(() => !!localStorage.getItem('participant_access_token'))
  const [quickCourse, setQuickCourse] = useState(searchParams.get('kurs') || '')
  const [quickError, setQuickError]   = useState('')
  const [hasPreviousEnrollment, setHasPreviousEnrollment] = useState(false)

  useEffect(() => {
    fetchCourses().then(setCourses).catch(() => {})
    const token = localStorage.getItem('participant_access_token')
    if (token) {
      setIsLoggedIn(true)
      try {
        const payload = JSON.parse(atob(token.split('.')[1]))
        const email = payload.email || payload.username || ''
        setAccountEmail(email)
        setForm(f => ({ ...f, email }))
      } catch {}
      fetchMyProfile()
        .then(data => {
          const hasFullData = !!(
            data?.first_name && data?.phone &&
            data?.zip_code && data?.city && data?.street && data?.house_number
          )
          setProfile(hasFullData ? data : null)
          setHasPreviousEnrollment(!!data?.has_previous)
        })
        .catch(() => {})
        .finally(() => setProfileLoading(false))
    }
  }, [])

  function formatDate(iso) {
    if (!iso) return ''
    const [y, m, d] = iso.split('-')
    return `${d}.${m}.${y}`
  }

  function formatCourseDays(course) {
    if (!course) return ''
    if (course.course_type === 'recert') return formatDate(course.exam_date || course.start_date)
    const filled = (course.course_days || []).filter(d => d).sort()
    if (!filled.length) {
      if (course.start_date && course.end_date && course.start_date !== course.end_date)
        return `${formatDate(course.start_date)} – ${formatDate(course.end_date)}`
      return formatDate(course.start_date || course.end_date)
    }
    const groups = {}, order = []
    filled.forEach(iso => {
      const [y, m, d] = iso.split('-')
      const key = `${y}-${m}`
      if (!groups[key]) { groups[key] = { y, m, days: [] }; order.push(key) }
      groups[key].days.push(d)
    })
    return order.map(k => `${groups[k].days.join(', ')}.${groups[k].m}.${groups[k].y}`).join(' – ')
  }

  function handleChange(e) {
    const { name, value, type, checked } = e.target
    setForm(f => ({ ...f, [name]: type === 'checkbox' ? checked : value }))
    if (name === 'course') {
      setErrors(er => ({ ...er, course: '', group_code: '', cert_validity_consent: '', employment_consent: '', schedule_consent: '' }))
    } else {
      setErrors(er => ({ ...er, [name]: '' }))
    }
    if (name === 'email') setEmailExists(null)
  }

  function validate(courseType) {
    const e = {}
    if (!form.course)        e.course       = 'Wybierz kurs.'
    if (!form.first_name.trim()) e.first_name = 'Podaj imię.'
    if (!form.last_name.trim())  e.last_name  = 'Podaj nazwisko.'
    if (!/^\d{11}$/.test(form.pesel)) e.pesel = 'PESEL musi mieć 11 cyfr.'
    if (!form.birth_date)    e.birth_date   = 'Podaj datę urodzenia.'
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email)) e.email = 'Podaj poprawny adres email.'
    if (!form.phone.trim())  e.phone = 'Podaj numer telefonu.'
    if (!/^\d{2}-\d{3}$/.test(form.zip_code)) e.zip_code = 'Format: XX-XXX'
    if (!form.city.trim())       e.city       = 'Podaj miejscowość.'
    if (!form.street.trim())     e.street     = 'Podaj ulicę.'
    if (!form.house_number.trim()) e.house_number = 'Podaj numer domu.'
    if (!form.terms_accepted)      e.terms_accepted    = 'Akceptacja regulaminu i polityki prywatności jest wymagana.'
    if (!form.schedule_consent)    e.schedule_consent  = 'Potwierdzenie zapoznania się z harmonogramem jest wymagane.'
    if (!form.data_consent)        e.data_consent = 'Zgoda na przetwarzanie danych jest wymagana.'
    if (form.password.length < 8)  e.password = 'Hasło musi mieć min. 8 znaków.'
    if (form.password !== form.confirm_password) e.confirm_password = 'Hasła nie są zgodne.'
    if (courseType === 'recert') {
      if (!form.cert_number.trim()) e.cert_number = 'Podaj numer certyfikatu.'
      if (!form.cert_date)          e.cert_date   = 'Podaj datę wydania certyfikatu.'
      if (!form.cert_validity_consent) e.cert_validity_consent = 'To oświadczenie jest wymagane.'
      if (!form.employment_consent)    e.employment_consent    = 'To oświadczenie jest wymagane.'
    }
    return { ...e, ...validateBilling(form) }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    const courseMeta = courses.find(c => String(c.id) === String(form.course))
    const errs = validate(courseMeta?.course_type)
    if (Object.keys(errs).length) { setErrors(errs); return }

    setStatus('loading')
    setServerError('')
    setEmailExists(null)

    try {
      const { data } = await submitEnrollment({
        ...form,
        birth_date: form.birth_date || null,
        cert_date:  form.cert_date  || null,
        ...billingData(form),
      })
      await afterEnroll(courseMeta?.course_type, file => uploadDocumentByToken(data.documents_token, 'certificate', file))
      await finishEnroll(data, form.email)
    } catch (err) {
      const data = err.response?.data
      if (data?.email_exists) {
        setEmailExists({ active: data.account_active })
        setStatus('idle')
        return
      }
      setStatus('error')
      if (err.response?.status === 429) {
        setServerError('Zbyt wiele prób zapisu z tego połączenia. Spróbuj ponownie za godzinę lub skontaktuj się z nami.')
      } else if (data?.detail) {
        setServerError(data.detail)
      } else if (data && typeof data === 'object') {
        const fieldErrors = {}
        for (const [key, val] of Object.entries(data)) {
          fieldErrors[key] = Array.isArray(val) ? val[0] : val
        }
        setErrors(fieldErrors)
        setServerError('')
      } else {
        setServerError('Wystąpił błąd. Spróbuj ponownie lub skontaktuj się z nami.')
      }
    }
  }

  function handleCertFile(file) {
    const error = checkDocumentFile(file)
    setErrors(er => ({ ...er, cert_file: error }))
    setCertFile(error ? null : file)
  }

  // Po udanym zapisie: dosłanie skanu. Błąd nie psuje zapisu — plik można dodać na koncie.
  async function afterEnroll(courseType, upload) {
    const recert = courseType === 'recert'
    setEnrolledRecert(recert)
    setCertUploadFailed(false)
    if (!recert || !certFile) return
    try {
      await upload(certFile)
    } catch {
      setCertUploadFailed(true)
    }
  }

  // Płatność online: od razu przekierowanie do Przelewy24. Gdy się nie uda — ekran sukcesu z przyciskiem „Zapłać teraz”.
  async function finishEnroll(data, email) {
    const url = data.payment_url || ''
    setPaymentUrl(url)
    setEnrolledEmail(email)
    const token = url.split('/platnosc/')[1]
    if (paymentMethod === 'online' && token) {
      try {
        const { redirect_url } = await startPayment(token)
        window.location.href = redirect_url
        return
      } catch {}
    }
    setStatus('success')
  }

  async function handleResend() {
    setResendState('loading')
    try {
      await resendActivation(enrolledEmail)
      setResendState('sent')
    } catch {
      setResendState('error')
    }
  }

  if (status === 'success') {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
        <div className="bg-white rounded-2xl border border-gray-200 p-10 max-w-md w-full text-center shadow-sm">
          <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-5">
            <span className="text-3xl">✓</span>
          </div>
          <h2 className="text-2xl font-extrabold text-gray-900 mb-3">Zapisano!</h2>

          {enrolledRecert && (
            <div className={`${certUploadFailed ? 'bg-amber-50 border-amber-200' : 'bg-blue-50 border-blue-100'} border rounded-xl px-4 py-3 text-left mb-6`}>
              {certUploadFailed && (
                <p className="text-sm text-amber-900 font-semibold mb-1">Nie udało się przesłać skanu certyfikatu.</p>
              )}
              <p className="text-sm text-gray-700 leading-relaxed">
                Na swoim koncie pobierzesz oświadczenie do podpisu i dodasz skan lub zdjęcie
                {certFile && !certUploadFailed ? ' podpisanego oświadczenia.' : ' certyfikatu KPP i podpisanego oświadczenia.'}
              </p>
            </div>
          )}

          {form.is_group && (
            <p className="text-sm text-gray-700 bg-gray-50 border border-gray-200 rounded-xl px-4 py-3 text-left mb-6">
              Zapis w ramach grupy zorganizowanej – za kurs płaci firma, nie musisz nic wpłacać.
            </p>
          )}

          {paymentUrl && (
            <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-4 text-left mb-6">
              <p className="text-sm text-gray-700 leading-relaxed mb-3">
                {paymentMethod === 'cash'
                  ? 'Na Twój e-mail wysłaliśmy fakturę proforma. Za kurs zapłacisz gotówką u Organizatora, najpóźniej w dniu rozpoczęcia kursu. Możesz też zapłacić od razu online – po zaksięgowaniu wpłaty otrzymasz fakturę VAT.'
                  : 'Na Twój e-mail wysłaliśmy fakturę proforma. Za kurs możesz zapłacić od razu online – po zaksięgowaniu wpłaty otrzymasz fakturę VAT.'}
              </p>
              <a
                href={paymentUrl}
                className="block text-center bg-red-600 hover:bg-red-700 text-white font-semibold px-6 py-2.5 rounded-lg transition-colors text-sm"
              >
                Zapłać teraz
              </a>
            </div>
          )}

          {isLoggedIn ? (
            <>
              <p className="text-gray-500 text-sm leading-relaxed mb-6">
                Twoje zgłoszenie zostało przyjęte.
              </p>
              <a
                href="/konto"
                className="inline-block bg-red-600 hover:bg-red-700 text-white font-semibold px-6 py-2.5 rounded-lg transition-colors text-sm"
              >
                Wróć do konta
              </a>
            </>
          ) : (
            <>
              <p className="text-gray-500 text-sm leading-relaxed mb-6">
                Twoje zgłoszenie zostało przyjęte. Wysłaliśmy Ci link aktywacyjny
                do konta oraz potwierdzenie zapisu na adres{' '}
                <span className="font-medium text-gray-700">{enrolledEmail}</span>.
              </p>

              <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-left mb-6">
                <p className="text-sm text-amber-800 leading-relaxed">
                  <span className="font-semibold">Nie widzisz maila?</span> Sprawdź folder{' '}
                  <span className="font-medium">SPAM</span> lub{' '}
                  <span className="font-medium">Oferty</span> – wiadomości aktywacyjne
                  czasem tam trafiają.
                </p>
              </div>

              <div className="mb-6">
                {resendState === 'sent' ? (
                  <p className="text-green-600 text-sm font-medium">Link został wysłany ponownie.</p>
                ) : resendState === 'error' ? (
                  <p className="text-red-500 text-sm">Wystąpił błąd. Spróbuj ponownie za chwilę.</p>
                ) : (
                  <div className="text-sm text-gray-400">
                    Nadal nic?{' '}
                    <button
                      onClick={handleResend}
                      disabled={resendState === 'loading'}
                      className="text-red-600 hover:text-red-700 font-medium underline underline-offset-2 disabled:opacity-50"
                    >
                      {resendState === 'loading' ? 'Wysyłanie…' : 'Wyślij link jeszcze raz'}
                    </button>
                  </div>
                )}
              </div>

              <a
                href="/"
                className="inline-block bg-red-600 hover:bg-red-700 text-white font-semibold px-6 py-2.5 rounded-lg transition-colors text-sm"
              >
                Wróć na stronę główną
              </a>
            </>
          )}
        </div>
      </div>
    )
  }

  async function handleQuickEnroll(e) {
    e.preventDefault()
    if (!quickCourse) { setQuickError('Wybierz kurs.'); return }

    const errs = {}
    if (!form.terms_accepted)    errs.terms_accepted    = 'Akceptacja regulaminu i polityki prywatności jest wymagana.'
    if (!form.schedule_consent)  errs.schedule_consent  = 'Potwierdzenie zapoznania się z harmonogramem jest wymagane.'
    const courseMeta = courses.find(c => String(c.id) === String(quickCourse))
    if (courseMeta?.course_type === 'recert') {
      if (!form.cert_number.trim()) errs.cert_number = 'Podaj numer certyfikatu.'
      if (!form.cert_date)          errs.cert_date   = 'Podaj datę wydania certyfikatu.'
      if (!form.cert_validity_consent) errs.cert_validity_consent = 'To oświadczenie jest wymagane.'
      if (!form.employment_consent)    errs.employment_consent    = 'To oświadczenie jest wymagane.'
    }
    Object.assign(errs, validateBilling(form))
    if (Object.keys(errs).length) { setErrors(errs); return }

    setQuickError('')
    setStatus('loading')
    try {
      const { data } = await enrollMe(quickCourse, {
        terms_accepted: form.terms_accepted,
        cert_number: form.cert_number, cert_date: form.cert_date || null, ...billingData(form),
      })
      await afterEnroll(courseMeta?.course_type, file => uploadMyDocument(data.id, 'certificate', file))
      await finishEnroll(data, profile?.email || '')
    } catch (err) {
      setStatus('idle')
      const data = err.response?.data
      if (data?.group_code) { setErrors({ group_code: data.group_code }); return }
      setQuickError(data?.course || data?.terms_accepted || data?.error || 'Wystąpił błąd. Spróbuj ponownie.')
    }
  }

  async function handleFullLoggedInSubmit(e) {
    e.preventDefault()
    const courseMeta = courses.find(c => String(c.id) === String(form.course))
    const errs = {}
    if (!form.course)                 errs.course       = 'Wybierz kurs.'
    if (!form.first_name.trim())      errs.first_name   = 'Podaj imię.'
    if (!form.last_name.trim())       errs.last_name    = 'Podaj nazwisko.'
    if (!/^\d{11}$/.test(form.pesel)) errs.pesel        = 'PESEL musi mieć 11 cyfr.'
    if (!form.birth_date)             errs.birth_date   = 'Podaj datę urodzenia.'
    if (!form.phone.trim())           errs.phone        = 'Podaj numer telefonu.'
    if (!/^\d{2}-\d{3}$/.test(form.zip_code)) errs.zip_code = 'Format: XX-XXX'
    if (!form.city.trim())            errs.city         = 'Podaj miejscowość.'
    if (!form.street.trim())          errs.street       = 'Podaj ulicę.'
    if (!form.house_number.trim())    errs.house_number = 'Podaj numer domu.'
    if (!form.terms_accepted)         errs.terms_accepted    = 'Akceptacja regulaminu i polityki prywatności jest wymagana.'
    if (!form.schedule_consent)       errs.schedule_consent  = 'Potwierdzenie zapoznania się z harmonogramem jest wymagane.'
    if (!hasPreviousEnrollment && !form.data_consent) {
      errs.data_consent = 'Zgoda na przetwarzanie danych jest wymagana.'
    }
    if (courseMeta?.course_type === 'recert') {
      if (!form.cert_number.trim()) errs.cert_number = 'Podaj numer certyfikatu.'
      if (!form.cert_date)          errs.cert_date   = 'Podaj datę wydania certyfikatu.'
      if (!form.cert_validity_consent) errs.cert_validity_consent = 'To oświadczenie jest wymagane.'
      if (!form.employment_consent)    errs.employment_consent    = 'To oświadczenie jest wymagane.'
    }
    Object.assign(errs, validateBilling(form))
    if (Object.keys(errs).length) { setErrors(errs); return }

    setStatus('loading')
    try {
      const { data } = await enrollMe(form.course, {
        terms_accepted: form.terms_accepted,
        first_name: form.first_name, last_name: form.last_name,
        pesel: form.pesel, birth_date: form.birth_date,
        email: form.email, phone: form.phone,
        zip_code: form.zip_code, city: form.city,
        street: form.street, house_number: form.house_number,
        apartment_number: form.apartment_number,
        photo_consent: form.photo_consent,
        cert_number: form.cert_number,
        cert_date: form.cert_date || null,
        ...billingData(form),
      })
      await afterEnroll(courseMeta?.course_type, file => uploadMyDocument(data.id, 'certificate', file))
      await finishEnroll(data, form.email || accountEmail)
    } catch (err) {
      setStatus('idle')
      const data = err.response?.data
      if (data && typeof data === 'object') {
        setErrors(Object.fromEntries(Object.entries(data).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])))
      } else {
        setServerError('Wystąpił błąd. Spróbuj ponownie.')
      }
    }
  }

  // Czekaj na załadowanie profilu żeby nie migotać między formularzami
  if (profileLoading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <p className="text-sm text-gray-400">Ładowanie…</p>
      </div>
    )
  }

  // ── Uproszczony formularz dla zalogowanego uczestnika z profilem ──
  if (isLoggedIn && profile) {
    const selectedCourse = courses.find(c => String(c.id) === String(quickCourse))
    return (
      <div className="min-h-screen bg-gray-50 py-12 px-4">
        <div className="max-w-2xl mx-auto mb-8">
          <a href="/konto" className="text-sm text-gray-400 hover:text-red-600 transition-colors">← Wróć do konta</a>
          <div className="flex items-center gap-3 mt-4 mb-1">
            <span className="text-2xl font-extrabold text-gray-900 tracking-tight">Mc Med</span>
          </div>
          <h1 className="text-3xl font-extrabold text-gray-900 mt-4 mb-1">Zapisz się na kurs</h1>
          <p className="text-gray-500 text-sm">Jesteś zalogowany — Twoje dane zostaną użyte automatycznie.</p>
        </div>

        <form onSubmit={handleQuickEnroll} className="max-w-2xl mx-auto space-y-6">
          <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
            <h2 className="text-base font-bold text-gray-900 mb-4">Wybór kursu</h2>
            <select
              value={quickCourse}
              onChange={e => { setQuickCourse(e.target.value); setQuickError(''); setErrors({}) }}
              className={`w-full border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-red-500 ${quickError ? 'border-red-400 bg-red-50' : 'border-gray-300'}`}
            >
              <option value="">— Wybierz kurs —</option>
              {courses.map(c => (
                <option key={c.id} value={c.id} disabled={c.is_full}>
                  {c.name} | {formatCourseDays(c)}
                  {c.is_full ? ' (brak miejsc)' : ` | ${c.spots_left} miejsc`}
                </option>
              ))}
            </select>
            {quickError && <p className="text-red-500 text-xs mt-1">{quickError}</p>}
            {selectedCourse && (
              <div className="mt-4 p-4 bg-red-50 rounded-lg border border-red-100 text-sm text-gray-700 space-y-1">
                <div><span className="font-medium">Typ:</span> {selectedCourse.course_type_display}</div>
                <div><span className="font-medium">Termin:</span> {formatCourseDays(selectedCourse)}</div>
                <div><span className="font-medium">Miejsce:</span> {selectedCourse.city}</div>
                <div><span className="font-medium">Cena:</span> {selectedCourse.price} zł</div>
                <div><span className="font-medium">Wolne miejsca:</span> {selectedCourse.spots_left}</div>
              </div>
            )}
          </section>

          <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
            <h2 className="text-base font-bold text-gray-900 mb-4">Twoje dane</h2>
            <div className="grid grid-cols-2 gap-x-8 gap-y-3 text-sm">
              <Info label="Imię i nazwisko" value={`${profile.first_name} ${profile.last_name}`} />
              <Info label="Telefon" value={profile.phone} />
              <Info label="Adres" value={`${profile.street} ${profile.house_number}${profile.apartment_number ? `/${profile.apartment_number}` : ''}, ${profile.zip_code} ${profile.city}`} />
            </div>
          </section>

          <GroupSection form={form} errors={errors} onChange={handleChange} />

        {!form.is_group && <InvoiceSection form={form} errors={errors} onChange={handleChange} />}

          <PaymentSection course={selectedCourse} term={formatCourseDays(selectedCourse)} method={paymentMethod} onChange={setPaymentMethod}
            isGroup={form.is_group} terms={form.terms_accepted} onTermsChange={handleChange} termsError={errors.terms_accepted} />

          <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
            <h2 className="text-base font-bold text-gray-900 mb-4">Zgody</h2>
            <div className="space-y-4">
              <ConsentCheckbox
                name="schedule_consent" checked={form.schedule_consent} onChange={handleChange}
                error={errors.schedule_consent}
                label="1. Zapoznałem/am się z harmonogramem zajęć, programem nauczania zgodnymi z Ustawą z dnia 8 września 2006 r. o Państwowym Ratownictwie Medycznym (Dz. U. z dnia 20 październik 2006r. Nr 191, póz. 1410) oraz Obwieszczeniem Ministra Zdrowia z dnia 24 lutego 2021 r. w sprawie ogłoszenia jednolitego tekstu rozporządzenia Ministra Zdrowia w sprawie kursu w zakresie kwalifikowanej pierwszej pomocy (tj. Dz.U. 2021 poz. 411). *"
              />
              <ConsentCheckbox
                name="photo_consent" checked={form.photo_consent} onChange={handleChange}
                label="2. Wyrażam zgodę na nieodpłatną i nieograniczoną czasowo i miejscowo publikację i rozpowszechnianie mojego wizerunku (na zdjęciach wykonanych podczas kursu KPP) przez Administratora Danych Osobowych, którym jest Firma Mc Med, dla celów marketingowych (w tym promocyjnych i reklamowych) związanych z działalnością Administratora danych osobowych."
              />
            </div>
            {selectedCourse?.course_type === 'recert' && (
              <div className="border-t border-gray-100 pt-4 mt-4 grid grid-cols-2 gap-4">
                <Field label="Numer certyfikatu" name="cert_number" value={form.cert_number} onChange={handleChange} error={errors.cert_number} placeholder="np. KPP/2021/00123" />
                <Field label="Data wydania certyfikatu" name="cert_date" value={form.cert_date} onChange={handleChange} error={errors.cert_date} type="date" />
                <div className="col-span-2">
                  <CertFileField file={certFile} onChange={handleCertFile} error={errors.cert_file} />
                </div>
              </div>
            )}
          {selectedCourse?.course_type === 'recert' && (
              <RecertConsents form={form} errors={errors} onChange={handleChange} />
            )}
          </section>

          {quickError && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 text-sm text-amber-900">
              {quickError}
            </div>
          )}

          <button
            type="submit"
            disabled={status === 'loading'}
            className="w-full bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold py-3.5 rounded-xl transition-colors text-sm"
          >
            {status === 'loading' ? 'Wysyłanie…' : submitLabel(paymentMethod, form.is_group)}
          </button>
        </form>
      </div>
    )
  }

  // ── Pełny formularz dla zalogowanego BEZ profilu (usunięte dane) lub niezalogowanego ──

  const selectedCourse = courses.find(c => String(c.id) === String(form.course))

  return (
    <div className="min-h-screen bg-gray-50 py-12 px-4">
      <div className="max-w-2xl mx-auto mb-8">
        <a href={isLoggedIn ? '/konto' : '/'} className="text-sm text-gray-400 hover:text-red-600 transition-colors">
          ← {isLoggedIn ? 'Wróć do konta' : 'Wróć na stronę główną'}
        </a>
        <div className="flex items-center gap-3 mt-4 mb-1">
          <span className="text-2xl font-extrabold text-gray-900 tracking-tight">Mc Med</span>
        </div>
        <h1 className="text-3xl font-extrabold text-gray-900 mt-4 mb-1">Formularz zapisu</h1>
        <p className="text-gray-500 text-sm">
          {isLoggedIn && hasPreviousEnrollment
            ? 'Twoje poprzednie dane zostały usunięte — wypełnij formularz ponownie.'
            : 'Wypełnij poniższy formularz, aby zapisać się na kurs.'}
        </p>
      </div>

      <form onSubmit={isLoggedIn ? handleFullLoggedInSubmit : handleSubmit} className="max-w-2xl mx-auto space-y-6">
        <div aria-hidden="true" style={{ position: 'absolute', left: '-10000px', width: 1, height: 1, overflow: 'hidden' }}>
          <label>Strona www <input type="text" name="website" value={form.website} onChange={handleChange} tabIndex={-1} autoComplete="off" /></label>
        </div>

        {/* Wybór kursu */}
        <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
          <h2 className="text-base font-bold text-gray-900 mb-4">Wybór kursu</h2>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Kurs *</label>
            <select
              name="course"
              value={form.course}
              onChange={handleChange}
              className={`w-full border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-red-500 ${
                errors.course ? 'border-red-400 bg-red-50' : 'border-gray-300'
              }`}
            >
              <option value="">— Wybierz kurs —</option>
              {courses.map(c => (
                <option key={c.id} value={c.id} disabled={c.is_full}>
                  {c.name} | {formatCourseDays(c)}
                  {c.is_full ? ' (brak miejsc)' : ` | ${c.spots_left} miejsc`}
                </option>
              ))}
            </select>
            {errors.course && <p className="text-red-500 text-xs mt-1">{errors.course}</p>}
          </div>

          {selectedCourse && (
            <div className="mt-4 p-4 bg-red-50 rounded-lg border border-red-100 text-sm text-gray-700 space-y-1">
              <div><span className="font-medium">Typ:</span> {selectedCourse.course_type_display}</div>
              <div><span className="font-medium">Termin:</span> {formatCourseDays(selectedCourse)}</div>
              <div><span className="font-medium">Miejsce:</span> {selectedCourse.city}</div>
              <div><span className="font-medium">Cena:</span> {selectedCourse.price} zł</div>
              <div><span className="font-medium">Wolne miejsca:</span> {selectedCourse.spots_left}</div>
            </div>
          )}
        </section>

        {/* Dane osobowe */}
        <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
          <h2 className="text-base font-bold text-gray-900 mb-4">Dane osobowe</h2>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Imię" name="first_name" value={form.first_name} onChange={handleChange} error={errors.first_name} />
            <Field label="Nazwisko" name="last_name" value={form.last_name} onChange={handleChange} error={errors.last_name} />
          </div>
          <div className="grid grid-cols-2 gap-4 mt-4">
            <Field label="PESEL" name="pesel" value={form.pesel} onChange={handleChange} error={errors.pesel} maxLength={11} inputMode="numeric" />
            <Field label="Data urodzenia" name="birth_date" value={form.birth_date} onChange={handleChange} error={errors.birth_date} type="date" />
          </div>
          <div className="grid grid-cols-2 gap-4 mt-4">
            {!isLoggedIn ? (
              <Field label="Adres email" name="email" value={form.email} onChange={handleChange} error={errors.email} type="email" placeholder="jan@example.pl" />
            ) : (
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-1.5">Adres email</label>
                <input
                  type="email"
                  value={form.email}
                  readOnly
                  className="w-full border border-gray-200 rounded-lg px-3 py-2.5 text-sm bg-gray-50 text-gray-500 cursor-default"
                />
                <p className="text-xs text-gray-400 mt-1">Adres powiązany z Twoim kontem.</p>
              </div>
            )}
            <Field label="Nr telefonu" name="phone" value={form.phone} onChange={handleChange} error={errors.phone} type="tel" placeholder="+48 000 000 000" />
          </div>
          {selectedCourse?.course_type === 'recert' && (
            <div className="grid grid-cols-2 gap-4 mt-4 pt-4 border-t border-gray-100">
              <Field label="Numer certyfikatu" name="cert_number" value={form.cert_number} onChange={handleChange} error={errors.cert_number} placeholder="np. KPP/2021/00123" />
              <Field label="Data wydania certyfikatu" name="cert_date" value={form.cert_date} onChange={handleChange} error={errors.cert_date} type="date" />
              <div className="col-span-2">
                <CertFileField file={certFile} onChange={handleCertFile} error={errors.cert_file} />
              </div>
            </div>
          )}

        </section>

        {/* Adres */}
        <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
          <h2 className="text-base font-bold text-gray-900 mb-4">Adres zamieszkania</h2>
          <div className="grid grid-cols-3 gap-4">
            <Field label="Kod pocztowy" name="zip_code" value={form.zip_code} onChange={handleChange} error={errors.zip_code} placeholder="00-000" maxLength={6} />
            <div className="col-span-2">
              <Field label="Miejscowość" name="city" value={form.city} onChange={handleChange} error={errors.city} />
            </div>
          </div>
          <div className="mt-4">
            <Field label="Ulica" name="street" value={form.street} onChange={handleChange} error={errors.street} />
          </div>
          <div className="grid grid-cols-2 gap-4 mt-4">
            <Field label="Nr domu" name="house_number" value={form.house_number} onChange={handleChange} error={errors.house_number} />
            <Field label="Nr mieszkania" name="apartment_number" value={form.apartment_number} onChange={handleChange} error={errors.apartment_number} required={false} />
          </div>
        </section>

        <GroupSection form={form} errors={errors} onChange={handleChange} />

        {!form.is_group && <InvoiceSection form={form} errors={errors} onChange={handleChange} />}

        <PaymentSection course={selectedCourse} term={formatCourseDays(selectedCourse)} method={paymentMethod} onChange={setPaymentMethod}
            isGroup={form.is_group} terms={form.terms_accepted} onTermsChange={handleChange} termsError={errors.terms_accepted} />

        {/* Konto – tylko dla niezalogowanych */}
        {!isLoggedIn && (
          <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
            <h2 className="text-base font-bold text-gray-900 mb-1">Utwórz konto</h2>
            <div className="flex gap-3 bg-red-50 border border-red-100 rounded-xl p-4 mb-5">
              <span className="text-red-500 text-lg flex-shrink-0 mt-0.5">🔑</span>
              <p className="text-sm text-gray-600 leading-relaxed">
                Po co konto? Otrzymasz tu wszelkie informacje związane z kursem
                oraz <span className="font-medium text-gray-800">materiały potrzebne do zajęć</span> –
                harmonogram, podręczniki i wyniki egzaminu, wszystko w jednym miejscu.
              </p>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <Field label="Hasło" name="password" value={form.password} onChange={handleChange} error={errors.password} type="password" placeholder="min. 8 znaków" />
              <Field label="Powtórz hasło" name="confirm_password" value={form.confirm_password} onChange={handleChange} error={errors.confirm_password} type="password" placeholder="••••••••" />
            </div>
          </section>
        )}

        {/* Zgody */}
        <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
          <h2 className="text-base font-bold text-gray-900 mb-4">Zgody</h2>
          <div className="space-y-4">
            <ConsentCheckbox
              name="schedule_consent" checked={form.schedule_consent} onChange={handleChange}
              error={errors.schedule_consent}
              label="1. Zapoznałem/am się z harmonogramem zajęć, programem nauczania zgodnymi z Ustawą z dnia 8 września 2006 r. o Państwowym Ratownictwie Medycznym (Dz. U. z dnia 20 październik 2006r. Nr 191, póz. 1410) oraz Obwieszczeniem Ministra Zdrowia z dnia 24 lutego 2021 r. w sprawie ogłoszenia jednolitego tekstu rozporządzenia Ministra Zdrowia w sprawie kursu w zakresie kwalifikowanej pierwszej pomocy (tj. Dz.U. 2021 poz. 411). *"
            />
            <ConsentCheckbox
              name="photo_consent" checked={form.photo_consent} onChange={handleChange}
              label="2. Wyrażam zgodę na nieodpłatną i nieograniczoną czasowo i miejscowo publikację i rozpowszechnianie mojego wizerunku (na zdjęciach wykonanych podczas kursu KPP) przez Administratora Danych Osobowych, którym jest Firma Mc Med, dla celów marketingowych (w tym promocyjnych i reklamowych) związanych z działalnością Administratora danych osobowych."
            />
            {/* Zgoda RODO: niezalogowani + zalogowani bez historii (pierwsze zapisy) */}
            {(!isLoggedIn || !hasPreviousEnrollment) && (
              <ConsentCheckbox
                name="data_consent" checked={form.data_consent} onChange={handleChange}
                error={errors.data_consent}
                label={
                  <span className="block space-y-2">
                    <span className="block font-medium">3. Zapoznałem/am się z poniższą informacją:</span>
                    <span className="block">Dane osobowe uczestnika są przetwarzane przez McMed w zakresie niezbędnym do organizacji, przeprowadzenia i udokumentowania kursu w zakresie kwalifikowanej pierwszej pomocy oraz egzaminu końcowego lub egzaminu recertyfikacyjnego.</span>
                    <span className="block">Podstawę przetwarzania danych stanowi w szczególności art. 6 ust. 1 lit. c Rozporządzenia Parlamentu Europejskiego i Rady (UE) 2016/679 (RODO), tj. przetwarzanie niezbędne do wypełnienia obowiązku prawnego ciążącego na administratorze, wynikającego z przepisów regulujących organizację i dokumentowanie kursów w zakresie kwalifikowanej pierwszej pomocy.</span>
                    <span className="block">Zgodnie z § 10a rozporządzenia Ministra Zdrowia z dnia 19 marca 2007 r. w sprawie kursu w zakresie kwalifikowanej pierwszej pomocy, protokół z egzaminu oraz wymagana dokumentacja kursu są przechowywane przez podmiot prowadzący kurs przez okres 5 lat, licząc od końca roku kalendarzowego, w którym został przeprowadzony egzamin.</span>
                    <span className="block">Po upływie wymaganego okresu przechowywania dokumentacja zawierająca dane osobowe zostanie usunięta lub zniszczona w sposób zapewniający ochronę danych przed nieuprawnionym dostępem, ujawnieniem lub wykorzystaniem.</span>
                    <span className="block">Osobie, której dane dotyczą, przysługują prawa określone w RODO, z uwzględnieniem ograniczeń wynikających z obowiązujących przepisów prawa. Żądanie usunięcia danych nie może zostać zrealizowane w zakresie, w jakim dalsze ich przetwarzanie jest niezbędne do wykonania obowiązku prawnego ciążącego na administratorze. *</span>
                  </span>
                }
              />
            )}
          </div>
          {selectedCourse?.course_type === 'recert' && (
            <RecertConsents form={form} errors={errors} onChange={handleChange} />
          )}
        </section>

        {emailExists?.active === true && (
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
            <p className="text-sm font-semibold text-amber-900 mb-1">Masz już konto w Mc Med</p>
            <p className="text-sm text-amber-800 mb-3 leading-relaxed">
              Na ten adres e-mail jest założone aktywne konto. Zaloguj się, aby zapisać się na kolejny kurs.
            </p>
            <div className="flex flex-wrap gap-3">
              <a
                href={`/zaloguj-sie?email=${encodeURIComponent(form.email)}&redirect=/konto`}
                className="inline-block bg-red-600 hover:bg-red-700 text-white text-sm font-semibold px-4 py-2 rounded-lg transition-colors"
              >
                Zaloguj się
              </a>
              <a
                href={`/zapomnialem-hasla?email=${encodeURIComponent(form.email)}`}
                className="inline-block border border-amber-300 text-amber-900 text-sm font-medium px-4 py-2 rounded-lg hover:bg-amber-100 transition-colors"
              >
                Nie pamiętam hasła
              </a>
            </div>
          </div>
        )}

        {emailExists?.active === false && (
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4">
            <p className="text-sm font-semibold text-blue-900 mb-1">Konto oczekuje na aktywację</p>
            <p className="text-sm text-blue-800 leading-relaxed">
              Konto o adresie <span className="font-medium">{form.email}</span> już istnieje,
              ale nie zostało jeszcze aktywowane. Sprawdź skrzynkę mailową i kliknij link aktywacyjny. Sprawdź też folder SPAM.
            </p>
          </div>
        )}

        {serverError && (
          <p className="text-red-600 text-sm bg-red-50 border border-red-200 rounded-lg px-4 py-3">
            {serverError}
          </p>
        )}

        <button
          type="submit"
          disabled={status === 'loading'}
          className="w-full bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-bold py-3.5 rounded-xl transition-colors text-sm"
        >
          {status === 'loading' ? 'Wysyłanie…' : submitLabel(paymentMethod, form.is_group)}
        </button>
      </form>
    </div>
  )
}

// Przycisk zamówienia zgodnie z ustawą o prawach konsumenta: „z obowiązkiem zapłaty”
function submitLabel(method, isGroup) {
  if (isGroup) return 'Zapisz się na kurs'
  return method === 'online'
    ? 'Zamawiam z obowiązkiem zapłaty – przejdź do płatności'
    : 'Zamawiam z obowiązkiem zapłaty'
}

function formatPrice(price) {
  return Number(price).toLocaleString('pl-PL', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' zł'
}

// „Koszyk”: kurs, cena i sposób płatności — tuż przed akceptacją regulaminu i przyciskiem zamówienia
function PaymentSection({ course, term, method, onChange, isGroup, terms, onTermsChange, termsError }) {
  const options = [
    {
      value: 'online',
      title: 'Płatność online – Przelewy24',
      desc: 'Szybki przelew, BLIK lub karta płatnicza. Po złożeniu zamówienia przejdziesz od razu do płatności.',
      logo: true,
    },
    {
      value: 'cash',
      title: 'Gotówka u Organizatora',
      desc: 'Płatność najpóźniej w dniu rozpoczęcia kursu. Fakturę proforma wyślemy e-mailem.',
    },
  ]
  return (
    <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
      <h2 className="text-base font-bold text-gray-900 mb-4">{isGroup ? 'Podsumowanie' : 'Podsumowanie i płatność'}</h2>
      {course ? (
        <div className="flex items-start justify-between gap-4 p-4 bg-gray-50 rounded-lg border border-gray-200 text-sm">
          <div>
            <div className="font-semibold text-gray-900">{course.name}</div>
            <div className="text-gray-500 mt-0.5">{term}{course.city ? ` · ${course.city}` : ''}</div>
          </div>
          {isGroup ? (
            <div className="text-right shrink-0 font-semibold text-gray-900">Płaci firma</div>
          ) : (
            <div className="text-right shrink-0">
              <div className="text-xs text-gray-500">Do zapłaty</div>
              <div className="text-lg font-extrabold text-gray-900">{formatPrice(course.price)}</div>
              <div className="text-xs text-gray-500">cena brutto</div>
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-gray-400">{isGroup ? 'Wybierz kurs.' : 'Wybierz kurs, aby zobaczyć cenę.'}</p>
      )}

      {!isGroup && <>
      <p className="text-sm font-semibold text-gray-900 mt-5 mb-2">Sposób płatności</p>
      <div className="space-y-2">
        {options.map(o => (
          <label
            key={o.value}
            className={`flex items-start gap-3 p-4 rounded-lg border cursor-pointer transition-colors ${method === o.value ? 'border-red-500 bg-red-50' : 'border-gray-200 hover:bg-gray-50'}`}
          >
            <input
              type="radio" name="payment_method" value={o.value}
              checked={method === o.value} onChange={() => onChange(o.value)}
              className="mt-0.5 accent-red-600"
            />
            <span className="flex-1">
              <span className="flex items-center justify-between gap-3">
                <span className="text-sm font-medium text-gray-900">{o.title}</span>
                {o.logo && <img src="/przelewy24.svg" alt="Przelewy24" className="h-6 w-auto" />}
              </span>
              <span className="block text-xs text-gray-500 mt-1 leading-relaxed">{o.desc}</span>
            </span>
          </label>
        ))}
      </div>
      </>}

      <div className="border-t border-gray-100 mt-5 pt-5">
        <TermsConsent checked={terms} onChange={onTermsChange} error={termsError} />
      </div>
    </section>
  )
}

function GroupSection({ form, errors, onChange }) {
  return (
    <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
      <h2 className="text-base font-bold text-gray-900 mb-4">Grupa zorganizowana</h2>
      <ConsentCheckbox
        name="is_group" checked={form.is_group} onChange={onChange}
        label="Zapisuję się w ramach grupy zorganizowanej – za kurs płaci firma"
      />
      {form.is_group && (
        <div className="mt-4">
          <Field label="Kod grupy" name="group_code" value={form.group_code} onChange={onChange} error={errors.group_code}
            maxLength={20} autoComplete="off" autoCapitalize="characters" />
          <p className="text-xs text-gray-400 mt-1">Kod otrzymasz od firmy, która zgłosiła grupę na kurs.</p>
        </div>
      )}
    </section>
  )
}

function InvoiceSection({ form, errors, onChange }) {
  return (
    <section className="bg-white rounded-2xl border border-gray-200 p-6 shadow-sm">
      <h2 className="text-base font-bold text-gray-900 mb-4">Dane do faktury</h2>
      <ConsentCheckbox
        name="invoice_company" checked={form.invoice_company} onChange={onChange}
        label="Chcę fakturę na firmę (np. kurs opłaca pracodawca)"
      />
      {!form.invoice_company && (
        <p className="text-xs text-gray-400 mt-2 ml-7">Bez zaznaczenia faktura zostanie wystawiona na Twoje imię i nazwisko.</p>
      )}
      {form.invoice_company && (
        <div className="mt-4 space-y-4">
          <Field label="Nazwa firmy" name="company_name" value={form.company_name} onChange={onChange} error={errors.company_name} />
          <Field label="NIP" name="company_nip" value={form.company_nip} onChange={onChange} error={errors.company_nip} inputMode="numeric" placeholder="0000000000" maxLength={13} />
          <div className="grid grid-cols-3 gap-4">
            <Field label="Kod pocztowy" name="company_zip_code" value={form.company_zip_code} onChange={onChange} error={errors.company_zip_code} placeholder="00-000" maxLength={6} />
            <div className="col-span-2">
              <Field label="Miejscowość" name="company_city" value={form.company_city} onChange={onChange} error={errors.company_city} />
            </div>
          </div>
          <Field label="Ulica i numer" name="company_street" value={form.company_street} onChange={onChange} error={errors.company_street} />
        </div>
      )}
    </section>
  )
}

function Info({ label, value, mono }) {
  return (
    <div>
      <div className="text-xs text-gray-400 mb-0.5">{label}</div>
      <div className={`font-medium text-gray-800 ${mono ? 'font-mono tracking-wide' : ''}`}>{value || '—'}</div>
    </div>
  )
}

function ConsentCheckbox({ name, checked, onChange, label, error }) {
  return (
    <div>
      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          name={name}
          checked={checked}
          onChange={onChange}
          className="mt-0.5 h-4 w-4 flex-shrink-0 accent-red-600"
        />
        <span className="text-sm text-gray-700 leading-relaxed">{label}</span>
      </label>
      {error && <p className="text-red-500 text-xs mt-1 ml-7">{error}</p>}
    </div>
  )
}

const LANDING_URL = 'https://mcmed.pl'

function TermsConsent({ checked, onChange, error }) {
  const link = 'text-red-600 underline hover:text-red-700'
  return (
    <ConsentCheckbox
      name="terms_accepted" checked={checked} onChange={onChange} error={error}
      label={
        <>
          Zapoznałem/am się z{' '}
          <a href={`${LANDING_URL}/regulamin.html`} target="_blank" rel="noopener noreferrer" className={link}>Regulaminem zapisów i uczestnictwa w kursach</a>
          {' '}oraz{' '}
          <a href={`${LANDING_URL}/polityka-prywatnosci.html`} target="_blank" rel="noopener noreferrer" className={link}>Polityką prywatności</a>
          {' '}i akceptuję ich postanowienia. *
        </>
      }
    />
  )
}

function RecertConsents({ form, errors, onChange }) {
  return (
    <div className="border-t border-gray-100 pt-4 mt-4">
      <p className="text-xs text-gray-500 mb-4 leading-relaxed">
        Zgodnie z art. 4 Rozporządzenia Ministra Zdrowia z dnia 19 marca 2007 r.
        w sprawie kursu w zakresie kwalifikowanej pierwszej pomocy oświadczam, że:
      </p>
      <label className="flex items-start gap-3 cursor-pointer">
        <input
          type="checkbox"
          name="cert_validity_consent"
          checked={form.cert_validity_consent}
          onChange={onChange}
          className="mt-0.5 h-4 w-4 flex-shrink-0 accent-red-600"
        />
        <span className="text-sm text-gray-700 leading-relaxed">
          posiadam zaświadczenie, którego termin ważności upływa nie później niż na 3 miesiące
          od dnia egzaminu *
        </span>
      </label>
      {errors.cert_validity_consent && (
        <p className="text-red-500 text-xs mt-1 ml-7">{errors.cert_validity_consent}</p>
      )}
      <p className="text-xs text-gray-400 ml-7 mt-0.5 mb-0">oraz</p>
      <label className="flex items-start gap-3 cursor-pointer mt-3">
        <input
          type="checkbox"
          name="employment_consent"
          checked={form.employment_consent}
          onChange={onChange}
          className="mt-0.5 h-4 w-4 flex-shrink-0 accent-red-600"
        />
        <span className="text-sm text-gray-700 leading-relaxed">
          jestem zatrudniony/a w jednostkach współpracujących z systemem, o których mowa w art. 15
          ust. 1 ustawy, lub pełnię w nich służbę, lub jestem ich członkiem *
        </span>
      </label>
      {errors.employment_consent && (
        <p className="text-red-500 text-xs mt-1 ml-7">{errors.employment_consent}</p>
      )}
    </div>
  )
}

function Field({ label, name, value, onChange, error, required = true, type = 'text', ...rest }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1.5">
        {label} {required && <span className="text-red-500">*</span>}
      </label>
      <input
        type={type}
        name={name}
        value={value}
        onChange={onChange}
        className={`w-full border rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:ring-2 focus:ring-red-500 ${
          error ? 'border-red-400 bg-red-50' : 'border-gray-300'
        }`}
        {...rest}
      />
      {error && <p className="text-red-500 text-xs mt-1">{error}</p>}
    </div>
  )
}

function CertFileField({ file, onChange, error }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-1.5">
        Skan lub zdjęcie certyfikatu <span className="font-normal text-gray-400">(opcjonalnie)</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <label className="cursor-pointer border border-gray-300 hover:border-red-400 rounded-lg px-3 py-2 text-sm text-gray-700 transition-colors">
          {file ? 'Zmień plik' : 'Wybierz plik'}
          <input
            type="file"
            accept={DOCUMENT_ACCEPT}
            className="hidden"
            onChange={e => { onChange(e.target.files[0] || null); e.target.value = '' }}
          />
        </label>
        {file ? (
          <span className="text-sm text-gray-700 break-all">
            {file.name}
            <button type="button" onClick={() => onChange(null)} className="ml-2 text-xs text-gray-400 hover:text-red-600 underline">usuń</button>
          </span>
        ) : (
          <span className="text-xs text-gray-400">PDF, JPG lub PNG, maks. 10 MB. Możesz dodać go później na koncie.</span>
        )}
      </div>
      {error && <p className="text-red-500 text-xs mt-1">{error}</p>}
    </div>
  )
}
