"""Hasła, unieważnianie sesji JWT i log nieudanych logowań."""
import logging

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError

security_log = logging.getLogger('security')


def password_errors(password, user=None):
    """Lista komunikatów walidatorów AUTH_PASSWORD_VALIDATORS (pusta = hasło w porządku)."""
    if not isinstance(password, str) or not password:
        return ['Podaj hasło.']
    try:
        validate_password(password, user)
    except ValidationError as e:
        return list(e.messages)
    return []


def revoke_user_tokens(user):
    """Wszystkie refresh tokeny użytkownika na czarną listę — po zmianie hasła stare sesje przestają działać.

    Access token (15 min) wygasa sam.
    """
    from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

    tokens = OutstandingToken.objects.filter(user=user, blacklistedtoken__isnull=True)
    BlacklistedToken.objects.bulk_create([BlacklistedToken(token=t) for t in tokens], ignore_conflicts=True)


def log_login_failed(sender, credentials, request=None, **kwargs):
    from config.throttles import client_ip

    ip = client_ip(request) if request is not None else '-'
    security_log.warning('Nieudane logowanie: login=%r ip=%s', credentials.get('username', ''), ip)
