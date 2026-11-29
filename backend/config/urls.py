import logging
import re
from pathlib import Path

from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.core.cache import cache
from django.http import HttpResponse
from django.urls import path, include, re_path
from rest_framework_simplejwt.views import TokenBlacklistView, TokenRefreshView

from config.security_headers import add_csp
from config.throttles import client_ip
from users.views import ParticipantTokenView

security_log = logging.getLogger('security')

ADMIN_LOGIN_LOCKOUT = 15 * 60  # s


def spa_index(request):
    index = Path(settings.BASE_DIR) / 'frontend_build' / 'index.html'
    if not index.exists():
        return HttpResponse(
            'Brak zbudowanego frontendu (backend/frontend_build/index.html). '
            'W trybie deweloperskim otwórz aplikację na http://localhost:3000.',
            status=404, content_type='text/plain; charset=utf-8',
        )
    response = HttpResponse(index.read_bytes(), content_type='text/html')
    add_csp(response)
    return response


def admin_login(request, extra_context=None):
    """Logowanie do panelu Django z limitem nieudanych prób z jednego IP (ochrona przed zgadywaniem hasła)."""
    key = f'admin-login-failures:{client_ip(request)}'
    if request.method == 'POST' and cache.get(key, 0) >= settings.ADMIN_LOGIN_MAX_FAILURES:
        security_log.warning('Panel Django: logowanie zablokowane dla %s', client_ip(request))
        return HttpResponse('Zbyt wiele nieudanych prób logowania. Spróbuj ponownie za 15 minut.',
                            status=429, content_type='text/plain; charset=utf-8')
    response = admin.site.login(request, extra_context)
    if request.method == 'POST' and not request.user.is_authenticated:
        # set zamiast incr — incr w DatabaseCache skraca ważność klucza do domyślnych 5 minut
        cache.set(key, cache.get(key, 0) + 1, ADMIN_LOGIN_LOCKOUT)
    elif request.method == 'POST':
        cache.delete(key)   # udane logowanie zeruje licznik
    return response


ADMIN_URL = settings.DJANGO_ADMIN_URL

urlpatterns = [
    path(f'{ADMIN_URL}login/', admin_login, name='admin-login-throttled'),
    path(ADMIN_URL, admin.site.urls),

    # JWT auth
    path('api/auth/token/',           ParticipantTokenView.as_view(), name='token_obtain'),
    path('api/auth/token/refresh/',   TokenRefreshView.as_view(),     name='token_refresh'),
    # Wylogowanie: refresh token na czarną listę
    path('api/auth/token/blacklist/', TokenBlacklistView.as_view(),   name='token_blacklist'),

    # Apps
    path('api/courses/',       include('courses.urls')),
    path('api/payments/',      include('courses.payment_urls')),
    path('api/users/',         include('users.urls')),
    path('api/documents/',     include('documents.urls')),
    path('api/notifications/', include('notifications.urls')),

    # React SPA catch-all
    re_path(rf'^(?!api/|{re.escape(ADMIN_URL)}).*$', spa_index),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
