"""Grupy zorganizowane: za kurs płaci firma, uczestnik zapisuje się z kodem grupy — bez proformy i płatności online."""
import re
import secrets

from .models import EnrollmentGroup

# Bez znaków łatwych do pomylenia (0/O, 1/I/L)
CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
CODE_LENGTH = 8

CODE_REQUIRED_MSG = 'Podaj kod grupy.'
CODE_INVALID_MSG = 'Niepoprawny kod grupy dla wybranego kursu.'


def generate_code():
    while True:
        code = ''.join(secrets.choice(CODE_ALPHABET) for _ in range(CODE_LENGTH))
        if not EnrollmentGroup.objects.filter(code=code).exists():
            return code


def resolve_group(course, data):
    """Grupa z danych formularza (`is_group`, `group_code`) → (grupa albo None, komunikat błędu albo '')."""
    if data.get('is_group') is not True:
        return None, ''
    code = re.sub(r'[\s-]', '', str(data.get('group_code') or '')).upper()
    if not code:
        return None, CODE_REQUIRED_MSG
    group = EnrollmentGroup.objects.filter(course=course, code=code, is_active=True).first()
    return (group, '') if group else (None, CODE_INVALID_MSG)
