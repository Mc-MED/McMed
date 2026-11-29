"""Content-Security-Policy dla aplikacji React (index.html z backend/frontend_build).

Tokeny JWT leżą w localStorage, więc CSP ogranicza skutki ewentualnego XSS: skrypty tylko z własnej domeny,
połączenia tylko do własnego API, strona nie da się osadzić w ramce (clickjacking).
"""
CSP = '; '.join([
    "default-src 'self'",
    # wasm — dekodery obrazów w pdf.js (podgląd PDF)
    "script-src 'self' 'wasm-unsafe-eval'",
    # React wstawia style inline (atrybut style)
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self' blob:",
    "worker-src 'self' blob:",
    # podgląd PDF w nowej karcie (blob:) dziedziczy tę politykę
    "frame-src 'self' blob:",
    "object-src 'self' blob:",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
])


def add_csp(headers):
    headers['Content-Security-Policy'] = CSP
    headers['X-Frame-Options'] = 'DENY'


def whitenoise_headers(headers, path, url):
    """WHITENOISE_ADD_HEADERS_FUNCTION — index.html serwowany przez WhiteNoise (adres /)."""
    if path.endswith('.html'):
        add_csp(headers)
