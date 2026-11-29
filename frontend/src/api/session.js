import axios from 'axios'

// Wylogowanie: refresh token trafia na czarną listę na serwerze, więc skopiowany token przestaje działać.
// prefix: '' (admin / prowadzący) albo 'participant_'
export function logout(prefix = '') {
  const refresh = localStorage.getItem(`${prefix}refresh_token`)
  localStorage.removeItem(`${prefix}access_token`)
  localStorage.removeItem(`${prefix}refresh_token`)
  if (refresh) axios.post('/api/auth/token/blacklist/', { refresh }).catch(() => {})
}
