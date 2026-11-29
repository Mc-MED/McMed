import { useEffect, useRef, useState } from 'react'
import { useParams } from 'react-router-dom'
import axios from 'axios'

const inputClass = hasError =>
  `w-full border rounded-lg px-3.5 py-2.5 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-red-500 focus:border-transparent transition ${hasError ? 'border-red-400 bg-red-50' : 'border-gray-300'}`

export default function ActivateAccount() {
  const { token } = useParams()
  // loading | password (link wysłany ponownie — trzeba ustawić hasło) | saving | success | error
  const [state, setState] = useState('loading')
  const [message, setMessage] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [errors, setErrors] = useState({})

  // StrictMode w dev odpala efekt dwa razy – aktywujemy tylko raz
  const requested = useRef(false)

  function fail(err) {
    setMessage(err.response?.data?.error || 'Wystąpił błąd. Spróbuj ponownie lub skontaktuj się z nami.')
    setState('error')
  }

  const TOO_MANY = 'Zbyt wiele prób. Odczekaj chwilę i spróbuj ponownie — link nadal działa.'

  useEffect(() => {
    if (requested.current) return
    requested.current = true
    axios.get(`/api/users/activate/${token}/`)
      .then(({ data }) => setState(data?.needs_password ? 'password' : 'success'))
      .catch(fail)
  }, [token])

  async function handleSubmit(e) {
    e.preventDefault()
    const errs = {}
    if (password.length < 8) errs.password = 'Hasło musi mieć min. 8 znaków.'
    if (password !== confirm) errs.confirm = 'Hasła nie są zgodne.'
    if (Object.keys(errs).length) { setErrors(errs); return }

    setState('saving')
    try {
      await axios.post(`/api/users/activate/${token}/`, { password })
      setState('success')
    } catch (err) {
      if (err.response?.data?.password) {
        setErrors({ password: err.response.data.password })
        setState('password')
      } else if (err.response?.status === 429) {
        // Formularz zostaje — po odczekaniu można spróbować tym samym linkiem
        setErrors({ password: TOO_MANY })
        setState('password')
      } else {
        fail(err)
      }
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
      <div className="bg-white rounded-2xl border border-gray-200 p-10 max-w-md w-full text-center shadow-sm">

        {state === 'loading' && (
          <>
            <div className="w-16 h-16 border-4 border-gray-200 border-t-red-600 rounded-full animate-spin mx-auto mb-5" />
            <p className="text-gray-500 text-sm">Aktywowanie konta…</p>
          </>
        )}

        {(state === 'password' || state === 'saving') && (
          <form onSubmit={handleSubmit} className="space-y-4 text-left">
            <div className="text-center mb-2">
              <h2 className="text-2xl font-extrabold text-gray-900 mb-2">Ustaw hasło</h2>
              <p className="text-gray-500 text-sm leading-relaxed">
                Aby aktywować konto, ustaw hasło, którym będziesz się logować.
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Hasło</label>
              <input
                type="password"
                value={password}
                onChange={e => { setPassword(e.target.value); setErrors(er => ({ ...er, password: '' })) }}
                placeholder="min. 8 znaków"
                autoFocus
                autoComplete="new-password"
                className={inputClass(errors.password)}
              />
              {errors.password && <p className="text-red-500 text-xs mt-1">{errors.password}</p>}
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Powtórz hasło</label>
              <input
                type="password"
                value={confirm}
                onChange={e => { setConfirm(e.target.value); setErrors(er => ({ ...er, confirm: '' })) }}
                placeholder="••••••••"
                autoComplete="new-password"
                className={inputClass(errors.confirm)}
              />
              {errors.confirm && <p className="text-red-500 text-xs mt-1">{errors.confirm}</p>}
            </div>
            <button
              type="submit"
              disabled={state === 'saving'}
              className="w-full bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white font-semibold text-sm py-2.5 rounded-lg transition-colors"
            >
              {state === 'saving' ? 'Zapisywanie…' : 'Ustaw hasło i aktywuj konto'}
            </button>
          </form>
        )}

        {state === 'success' && (
          <>
            <div className="w-16 h-16 bg-green-100 rounded-full flex items-center justify-center mx-auto mb-5">
              <svg className="w-8 h-8 text-green-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
              </svg>
            </div>
            <h2 className="text-2xl font-extrabold text-gray-900 mb-3">Konto aktywowane!</h2>
            <p className="text-gray-500 text-sm leading-relaxed mb-6">
              Twoje konto Mc Med jest już aktywne. Możesz się teraz zalogować.
            </p>
            <a
              href="/zaloguj-sie"
              className="inline-block bg-red-600 hover:bg-red-700 text-white font-semibold px-6 py-2.5 rounded-lg transition-colors text-sm"
            >
              Przejdź do logowania
            </a>
          </>
        )}

        {state === 'error' && (
          <>
            <div className="w-16 h-16 bg-red-100 rounded-full flex items-center justify-center mx-auto mb-5">
              <svg className="w-8 h-8 text-red-600" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </div>
            <h2 className="text-2xl font-extrabold text-gray-900 mb-3">Nie udało się</h2>
            <p className="text-gray-500 text-sm leading-relaxed mb-6">{message}</p>
            <a
              href="/"
              className="inline-block bg-gray-800 hover:bg-gray-900 text-white font-semibold px-6 py-2.5 rounded-lg transition-colors text-sm"
            >
              Wróć na stronę główną
            </a>
          </>
        )}

      </div>
    </div>
  )
}
