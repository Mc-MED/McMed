import axios from 'axios'

const adminAxios = axios.create()

adminAxios.interceptors.request.use(config => {
  const token = localStorage.getItem('access_token')
  if (token) config.headers.Authorization = `Bearer ${token}`
  return config
})

let refreshing = null

adminAxios.interceptors.response.use(
  res => res,
  async err => {
    const original = err.config
    if (err.response?.status !== 401 || original._retry) {
      return Promise.reject(err)
    }
    original._retry = true

    if (!refreshing) {
      const used = localStorage.getItem('refresh_token')
      refreshing = axios
        .post('/api/auth/token/refresh/', { refresh: used })
        .then(r => {
          localStorage.setItem('access_token', r.data.access)
          // Serwer rotuje refresh token — stary jest już unieważniony
          if (r.data.refresh) localStorage.setItem('refresh_token', r.data.refresh)
          return r.data.access
        })
        .catch(async () => {
          // Inna karta odświeżyła ten sam token (stary trafił na czarną listę) — czekamy chwilę na jej nowy token
          for (let i = 0; i < 10; i++) {
            const current = localStorage.getItem('refresh_token')
            if (current && current !== used) return localStorage.getItem('access_token')
            await new Promise(resolve => setTimeout(resolve, 200))
          }
          localStorage.removeItem('access_token')
          localStorage.removeItem('refresh_token')
          window.location.href = window.location.pathname.startsWith('/prowadzacy') ? '/prowadzacy' : '/panel-42'
          return Promise.reject(new Error('session_expired'))
        })
        .finally(() => { refreshing = null })
    }

    const newToken = await refreshing
    original.headers.Authorization = `Bearer ${newToken}`
    return adminAxios(original)
  },
)

export default adminAxios
