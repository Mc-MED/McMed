from rest_framework.throttling import AnonRateThrottle, BaseThrottle


class AuthRateThrottle(AnonRateThrottle):
    scope = 'auth'


class PasswordResetRateThrottle(AnonRateThrottle):
    scope = 'password_reset'


class SetPasswordRateThrottle(AnonRateThrottle):
    """Ustawienie hasła (aktywacja, reset, zaproszenie prowadzącego) — osobny limit, żeby hasła odrzucone przez
    walidatory nie zużywały limitu wysyłki maili (password_reset 3/h)."""
    scope = 'set_password'


class EnrollRateThrottle(AnonRateThrottle):
    """Publiczny zapis na kurs — chroni przed zajmowaniem miejsc fałszywymi zapisami.

    Liczy tylko udane zapisy (record_success po utworzeniu zapisu): błędy w formularzu nie zużywają limitu,
    a grupa z jednej sieci (np. biuro) może się zapisać."""
    scope = 'enroll'

    def throttle_success(self):
        return True

    def record_success(self, request, view):
        # Zalogowany (Authorization w nagłówku) nie ma klucza w AnonRateThrottle — nic do zapisania
        if self.get_cache_key(request, view) is None:
            return
        if self.allow_request(request, view):
            self.history.insert(0, self.now)
            self.cache.set(self.key, self.history, self.duration)


def client_ip(request):
    """Adres klienta tak samo jak w limitach DRF (NUM_PROXIES), także dla zwykłych widoków Django."""
    return BaseThrottle().get_ident(request)
