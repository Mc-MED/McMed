import os
from pathlib import Path
from decouple import config

BASE_DIR = Path(__file__).resolve().parent.parent

SECRET_KEY = config('SECRET_KEY')
DEBUG = config('DEBUG', default=False, cast=bool)
ALLOWED_HOSTS = config('ALLOWED_HOSTS', default='localhost,127.0.0.1').split(',')

INSTALLED_APPS = [
    'django.contrib.admin',
    'django.contrib.auth',
    'django.contrib.contenttypes',
    'django.contrib.sessions',
    'django.contrib.messages',
    'django.contrib.staticfiles',
    # Third party
    'rest_framework',
    'rest_framework_simplejwt',
    'rest_framework_simplejwt.token_blacklist',
    'corsheaders',
    # Local
    'courses',
    'users',
    'documents',
    'notifications',
]

MIDDLEWARE = [
    'corsheaders.middleware.CorsMiddleware',
    'django.middleware.security.SecurityMiddleware',
    'whitenoise.middleware.WhiteNoiseMiddleware',
    'django.contrib.sessions.middleware.SessionMiddleware',
    'django.middleware.common.CommonMiddleware',
    'django.middleware.csrf.CsrfViewMiddleware',
    'django.contrib.auth.middleware.AuthenticationMiddleware',
    'django.contrib.messages.middleware.MessageMiddleware',
    'django.middleware.clickjacking.XFrameOptionsMiddleware',
]

ROOT_URLCONF = 'config.urls'

TEMPLATES = [
    {
        'BACKEND': 'django.template.backends.django.DjangoTemplates',
        'DIRS': [],
        'APP_DIRS': True,
        'OPTIONS': {
            'context_processors': [
                'django.template.context_processors.request',
                'django.contrib.auth.context_processors.auth',
                'django.contrib.messages.context_processors.messages',
            ],
        },
    },
]

WSGI_APPLICATION = 'config.wsgi.application'

DATABASES = {
    'default': {
        'ENGINE': 'django.db.backends.postgresql',
        'NAME':     config('DB_NAME',     default='mcmed'),
        'USER':     config('DB_USER',     default='postgres'),
        'PASSWORD': config('DB_PASSWORD', default=''),
        'HOST':     config('DB_HOST',     default='localhost'),
        'PORT':     config('DB_PORT',     default='5432'),
    }
}

AUTH_PASSWORD_VALIDATORS = [
    {'NAME': 'django.contrib.auth.password_validation.UserAttributeSimilarityValidator'},
    {'NAME': 'django.contrib.auth.password_validation.MinimumLengthValidator'},
    {'NAME': 'django.contrib.auth.password_validation.CommonPasswordValidator'},
    {'NAME': 'django.contrib.auth.password_validation.NumericPasswordValidator'},
]

LANGUAGE_CODE = 'pl'
TIME_ZONE = 'Europe/Warsaw'
USE_I18N = True
USE_TZ = True

STATIC_URL = '/static/'
STATIC_ROOT = BASE_DIR / 'staticfiles'
STATICFILES_STORAGE = 'whitenoise.storage.CompressedManifestStaticFilesStorage'
WHITENOISE_ROOT = BASE_DIR / 'frontend_build'
WHITENOISE_INDEX_FILE = True
# CSP także dla index.html serwowanego przez WhiteNoise pod adresem /
from config.security_headers import whitenoise_headers as WHITENOISE_ADD_HEADERS_FUNCTION  # noqa: E402

MEDIA_URL = '/media/'
MEDIA_ROOT = config('MEDIA_ROOT', default=str(BASE_DIR / 'media'))
# Pliki z danymi osobowymi (skany certyfikatów, oświadczenia) — wydawane tylko przez API, nginx ich nie serwuje
PRIVATE_MEDIA_ROOT = config('PRIVATE_MEDIA_ROOT', default=os.path.join(MEDIA_ROOT, 'private'))

DEFAULT_AUTO_FIELD = 'django.db.models.BigAutoField'

# ─── Django REST Framework ───────────────────────────────────────────
REST_FRAMEWORK = {
    'DEFAULT_AUTHENTICATION_CLASSES': (
        'rest_framework_simplejwt.authentication.JWTAuthentication',
    ),
    'DEFAULT_PERMISSION_CLASSES': (
        'rest_framework.permissions.IsAuthenticated',
    ),
    'DEFAULT_THROTTLE_CLASSES': [
        'rest_framework.throttling.AnonRateThrottle',
        'rest_framework.throttling.UserRateThrottle',
    ],
    'DEFAULT_THROTTLE_RATES': {
        'anon':           '200/day',
        'user':           '2000/day',
        'auth':           '5/minute',
        'password_reset': '3/hour',
        'set_password':   '20/hour',
        'enroll':         '20/hour',
    },
    # Liczba zaufanych proxy przed gunicornem (Northflank / nginx). Klient jest rozpoznawany po adresie dopisanym
    # przez nasze proxy, a nie po całym nagłówku X-Forwarded-For — ten ustawia sam klient, więc pozwalał omijać limity.
    'NUM_PROXIES': config('NUM_PROXIES', default=1, cast=int),
}

# Liczniki limitów (throttling) wspólne dla workerów i odporne na restart — tabela tworzona w entrypoint.sh
CACHES = {
    'default': {
        'BACKEND': 'django.core.cache.backends.db.DatabaseCache',
        'LOCATION': 'django_cache',
        # Domyślne 300 wpisów to za mało: każde IP to osobny licznik, a po przekroczeniu limitu Django kasuje
        # trzecią część kluczy — w tym liczniki limitów i blokady logowania. Za dużo też źle: każdy zapis do cache
        # liczy wiersze tabeli (COUNT), a wygasłe wpisy znikają dopiero przy przekroczeniu limitu.
        'OPTIONS': {'MAX_ENTRIES': 20_000},
    }
}

# ─── JWT ─────────────────────────────────────────────────────────────
from datetime import timedelta
SIMPLE_JWT = {
    'ACCESS_TOKEN_LIFETIME':  timedelta(minutes=15),
    'REFRESH_TOKEN_LIFETIME': timedelta(days=7),
    # Każde odświeżenie daje nowy refresh token, a stary trafia na czarną listę (wylogowanie, reset hasła)
    'ROTATE_REFRESH_TOKENS':    True,
    'BLACKLIST_AFTER_ROTATION': True,
}

# ─── CORS ────────────────────────────────────────────────────────────
# API wołają: SPA z tej samej domeny (app.mcmed.pl) i landing (mcmed.pl — lista kursów), lokalnie Vite
CORS_ALLOWED_ORIGINS = [o.strip() for o in config(
    'CORS_ALLOWED_ORIGINS',
    default='https://mcmed.pl,https://www.mcmed.pl,http://localhost:3000,http://127.0.0.1:3000',
).split(',') if o.strip()]

# ─── Email ───────────────────────────────────────────────────────────
EMAIL_BACKEND = config(
    'EMAIL_BACKEND',
    default='django.core.mail.backends.console.EmailBackend'
)
EMAIL_HOST     = config('EMAIL_HOST',     default='')
EMAIL_PORT     = config('EMAIL_PORT',     default=587, cast=int)
EMAIL_USE_TLS  = config('EMAIL_USE_TLS',  default=True,  cast=bool)
EMAIL_USE_SSL  = config('EMAIL_USE_SSL',  default=False, cast=bool)
EMAIL_HOST_USER     = config('EMAIL_HOST_USER',     default='')
EMAIL_HOST_PASSWORD = config('EMAIL_HOST_PASSWORD', default='')
DEFAULT_FROM_EMAIL  = config('DEFAULT_FROM_EMAIL',  default='noreply@mcmed.pl')
BUG_REPORT_EMAIL    = config('BUG_REPORT_EMAIL',    default='')
EMAIL_TIMEOUT  = 10

# ─── Field encryption ────────────────────────────────────────────────
FIELD_ENCRYPTION_KEY = config('FIELD_ENCRYPTION_KEY', default='')

# ─── SMS API ─────────────────────────────────────────────────────────
SMS_API_TOKEN = config('SMS_API_TOKEN', default='')
SMS_API_SENDER = config('SMS_API_SENDER', default='McMed')
# log – treść SMS-a tylko w logu (testy lokalne), live – wysyłka przez SMSAPI
SMS_MODE = config('SMS_MODE', default='live')

# ─── Fakturownia.pl ──────────────────────────────────────────────────
# live – prawdziwe API, fake – fikcyjne numery i PDF (testy bez konta)
FAKTUROWNIA_MODE          = config('FAKTUROWNIA_MODE', default='live')
FAKTUROWNIA_DOMAIN        = config('FAKTUROWNIA_DOMAIN', default='')  # subdomena: <domena>.fakturownia.pl
FAKTUROWNIA_API_TOKEN     = config('FAKTUROWNIA_API_TOKEN', default='')
FAKTUROWNIA_TAX           = config('FAKTUROWNIA_TAX', default='zw')   # 'zw' albo stawka, np. '23'
FAKTUROWNIA_EXEMPT_REASON = config('FAKTUROWNIA_EXEMPT_REASON', default='')
FAKTUROWNIA_PAYMENT_DAYS  = config('FAKTUROWNIA_PAYMENT_DAYS', default=7, cast=int)

# ─── Przelewy24 ──────────────────────────────────────────────────────
# fake – lokalna symulacja płatności (tylko DEBUG), sandbox, production
P24_MODE        = config('P24_MODE', default='fake')
P24_MERCHANT_ID = config('P24_MERCHANT_ID', default='')
P24_POS_ID      = config('P24_POS_ID', default='')
P24_CRC         = config('P24_CRC', default='')
P24_API_KEY     = config('P24_API_KEY', default='')

# ─── Frontend ────────────────────────────────────────────────────────
FRONTEND_URL = config('FRONTEND_URL', default='http://localhost:3000')
# Publiczny adres backendu – Przelewy24 wysyła tu powiadomienie o płatności
BACKEND_URL = config('BACKEND_URL', default='http://localhost:8000')

# ─── Panel Django admin ──────────────────────────────────────────────
DJANGO_ADMIN_URL = config('DJANGO_ADMIN_URL', default='django-admin/').strip('/') + '/'
# Nieudane logowania do panelu Django z jednego IP, po których logowanie jest blokowane na 15 min
ADMIN_LOGIN_MAX_FAILURES = 5

# ─── Logi (stdout → logi Northflanka) ────────────────────────────────
# security — nieudane logowania, blokady; audit — kto zmienił płatności, oceny, zapisy
LOGGING = {
    'version': 1,
    'disable_existing_loggers': False,
    'formatters': {
        'plain': {'format': '%(asctime)s %(levelname)s %(name)s: %(message)s'},
    },
    'handlers': {
        'console': {'class': 'logging.StreamHandler', 'formatter': 'plain'},
    },
    'root': {'handlers': ['console'], 'level': 'WARNING'},
    'loggers': {
        'security': {'handlers': ['console'], 'level': 'INFO', 'propagate': False},
        'audit':    {'handlers': ['console'], 'level': 'INFO', 'propagate': False},
        'django':   {'handlers': ['console'], 'level': 'WARNING', 'propagate': False},
    },
}

# ─── Security headers ────────────────────────────────────────────────
SECURE_CONTENT_TYPE_NOSNIFF = True
X_FRAME_OPTIONS = 'DENY'
SECURE_REFERRER_POLICY = 'strict-origin-when-cross-origin'

if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ('HTTP_X_FORWARDED_PROTO', 'https')
    SECURE_HSTS_SECONDS = 31536000
    SECURE_HSTS_INCLUDE_SUBDOMAINS = True
    SECURE_HSTS_PRELOAD = True
    SESSION_COOKIE_SECURE = True
    CSRF_COOKIE_SECURE = True
