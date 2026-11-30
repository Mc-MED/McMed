"""Testy zabezpieczeń z audytu OWASP: limity, hasła, sesje JWT, przejmowanie kont, maile, dokumenty."""
from io import BytesIO, StringIO

from django.contrib.auth import get_user_model
from django.core import mail
from django.core.cache import cache
from django.test import RequestFactory, TestCase, override_settings
from openpyxl import Workbook
from rest_framework.test import APIClient

from config.throttles import client_ip
from courses.models import Course, Enrollment, Instructor
from courses.tests import make_enrollment
from users.emails import send_activation_email, send_password_reset_email
from users.models import ActivationToken, PasswordResetToken

User = get_user_model()

FAKE_SERVICES = dict(FAKTUROWNIA_MODE='fake', SMS_MODE='log', P24_MODE='fake')


def html_part(message):
    return next(content for content, mime in message.alternatives if mime == 'text/html')


class ClientIpTests(TestCase):
    """Klient rozpoznawany po adresie dopisanym przez nasze proxy, a nie po całym X-Forwarded-For."""

    def test_spoofed_forwarded_for_prefix_is_ignored(self):
        rf = RequestFactory()
        a = rf.get('/', HTTP_X_FORWARDED_FOR='1.1.1.1, 9.9.9.9', REMOTE_ADDR='10.0.0.1')
        b = rf.get('/', HTTP_X_FORWARDED_FOR='2.2.2.2, 9.9.9.9', REMOTE_ADDR='10.0.0.1')
        self.assertEqual(client_ip(a), '9.9.9.9')
        self.assertEqual(client_ip(a), client_ip(b))

    def test_login_throttle_cannot_be_bypassed_with_forwarded_for(self):
        cache.clear()
        api = APIClient()
        codes = [
            api.post('/api/auth/token/', {'username': 'x', 'password': 'y'},
                     HTTP_X_FORWARDED_FOR=f'10.0.0.{i}, 9.9.9.9').status_code
            for i in range(7)
        ]
        self.assertEqual(codes[-1], 429)


class EmailEscapingTests(TestCase):
    def test_activation_email_escapes_name(self):
        send_activation_email(to_email='ofiara@example.com', first_name='<a href="https://zla.pl">Zapłać</a>',
                              activation_link='https://app.mcmed.pl/aktywuj/x', course_info={'Kurs': '<b>KPP</b>'})
        html = html_part(mail.outbox[0])
        self.assertNotIn('<a href="https://zla.pl">', html)
        self.assertIn('&lt;a href=', html)
        self.assertNotIn('<b>KPP</b>', html)

    def test_reset_email_escapes_name(self):
        send_password_reset_email(to_email='x@example.com', first_name='<img src=x>', reset_link='https://a/b')
        self.assertNotIn('<img src=x>', html_part(mail.outbox[0]))


@override_settings(**FAKE_SERVICES)
class PasswordPolicyTests(TestCase):
    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.course = Course.objects.create(name='KPP', price='1000.00', max_participants=10)

    def enroll(self, **extra):
        data = dict(
            course=self.course.pk, first_name='Jan', last_name='Kowalski', pesel='90010112345',
            birth_date='1990-01-01', email='jan@example.com', phone='500600700', zip_code='30-001',
            city='Kraków', street='Długa', house_number='1', password='Bezpieczne-haslo-7', terms_accepted=True,
        )
        data.update(extra)
        with self.captureOnCommitCallbacks(execute=True):
            return self.client.post('/api/courses/enrollments/', data, format='json')

    def test_enrollment_rejects_weak_password(self):
        resp = self.enroll(password='12345678')
        self.assertEqual(resp.status_code, 400)
        self.assertIn('password', resp.data)
        self.assertFalse(Enrollment.objects.exists())

    def test_enrollment_honeypot(self):
        self.assertEqual(self.enroll(website='http://spam').status_code, 400)
        self.assertFalse(User.objects.exists())

    def test_failed_attempts_do_not_use_up_enroll_limit(self):
        for _ in range(25):
            self.assertEqual(self.enroll(pesel='123').status_code, 400)
        self.assertEqual(self.enroll().status_code, 201)

    def test_enrollment_with_logged_in_token_does_not_crash(self):
        User.objects.create_user('inny', 'inny@example.com', 'Haslo-testowe-1')
        self.client.force_authenticate(User.objects.get(username='inny'))
        self.assertEqual(self.enroll().status_code, 201)

    def test_non_string_password_is_400(self):
        self.assertEqual(self.enroll(password=12345678).status_code, 400)

    def test_existing_account_reported_before_password_check(self):
        User.objects.create_user('jan@example.com', 'jan@example.com', 'Haslo-testowe-1')
        resp = self.enroll(password='123')
        self.assertTrue(resp.data.get('email_exists'))

    def test_full_course_rejected(self):
        self.course.max_participants = 1
        self.course.save()
        make_enrollment(self.course)
        self.assertEqual(self.enroll().status_code, 400)

    def test_reset_rejects_weak_password_and_revokes_sessions(self):
        user = User.objects.create_user('jan@example.com', 'jan@example.com', 'Stare-haslo-123')
        refresh = self.client.post('/api/auth/token/', {'username': 'jan@example.com',
                                                         'password': 'Stare-haslo-123'}).data['refresh']
        token = PasswordResetToken.objects.create(user=user)
        url = f'/api/users/password-reset/{token.token}/'
        self.assertEqual(self.client.post(url, {'password': 'password'}).status_code, 400)
        self.assertEqual(self.client.post(url, {'password': 'Nowe-haslo-456'}).status_code, 200)
        self.assertEqual(self.client.post('/api/auth/token/refresh/', {'refresh': refresh}).status_code, 401)


class TokenRotationTests(TestCase):
    def setUp(self):
        cache.clear()
        User.objects.create_user('jan', 'jan@example.com', 'Haslo-testowe-1')
        self.client = APIClient()
        self.refresh = self.client.post('/api/auth/token/', {'username': 'jan',
                                                              'password': 'Haslo-testowe-1'}).data['refresh']

    def test_refresh_rotates_and_old_token_stops_working(self):
        resp = self.client.post('/api/auth/token/refresh/', {'refresh': self.refresh})
        self.assertEqual(resp.status_code, 200)
        self.assertIn('refresh', resp.data)
        self.assertEqual(self.client.post('/api/auth/token/refresh/', {'refresh': self.refresh}).status_code, 401)

    def test_logout_blacklists_refresh_token(self):
        self.assertEqual(self.client.post('/api/auth/token/blacklist/', {'refresh': self.refresh}).status_code, 200)
        self.assertEqual(self.client.post('/api/auth/token/refresh/', {'refresh': self.refresh}).status_code, 401)


@override_settings(**FAKE_SERVICES)
class AccountPreHijackingTests(TestCase):
    """Konto założone przez obcą osobę na cudzy adres nie może zachować hasła tej osoby."""

    def setUp(self):
        cache.clear()
        self.client = APIClient()
        self.user = User.objects.create_user('ofiara@example.com', 'ofiara@example.com', 'Haslo-napastnika-1',
                                             is_active=False)

    def login(self, password):
        return self.client.post('/api/auth/token/', {'username': 'ofiara@example.com', 'password': password})

    def test_resend_activation_requires_new_password(self):
        self.client.post('/api/users/resend-activation/', {'email': 'ofiara@example.com'})
        token = ActivationToken.objects.get(user=self.user, is_used=False).token
        url = f'/api/users/activate/{token}/'

        resp = self.client.get(url)
        self.assertEqual(resp.data, {'needs_password': True})
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_active)

        self.assertEqual(self.client.post(url, {'password': '123'}).status_code, 400)
        self.assertEqual(self.client.post(url, {'password': 'Haslo-wlasciciela-2'}).status_code, 200)
        self.assertEqual(self.login('Haslo-napastnika-1').status_code, 401)
        self.assertEqual(self.login('Haslo-wlasciciela-2').status_code, 200)

    def test_regular_activation_link_still_activates_directly(self):
        user = User.objects.create_user('nowy@example.com', 'nowy@example.com', 'Haslo-testowe-1', is_active=False)
        token = ActivationToken.objects.create(user=user)
        resp = self.client.get(f'/api/users/activate/{token.token}/')
        self.assertEqual(resp.status_code, 200)
        user.refresh_from_db()
        self.assertTrue(user.is_active)

    def test_instructor_invite_drops_password_of_inactive_account(self):
        admin = User.objects.create_user('admin', 'admin@example.com', 'x', is_staff=True)
        instructor = Instructor.objects.create(first_name='Anna', last_name='Nowak', email='ofiara@example.com')
        self.client.force_authenticate(admin)
        self.assertEqual(self.client.post(f'/api/courses/instructors/{instructor.pk}/invite/').status_code, 200)
        self.client.force_authenticate(None)
        self.user.refresh_from_db()
        self.assertTrue(self.user.is_active)
        self.assertFalse(self.user.has_usable_password())
        self.assertEqual(self.login('Haslo-napastnika-1').status_code, 401)

    def test_resend_command_and_admin_link_drop_password(self):
        from django.core.management import call_command
        call_command('resend_activation', 'ofiara@example.com', stdout=StringIO())
        self.user.refresh_from_db()
        self.assertFalse(self.user.has_usable_password())

        self.user.set_password('Haslo-napastnika-1')
        self.user.save()
        admin = User.objects.create_user('admin', 'admin@example.com', 'x', is_staff=True)
        self.client.force_authenticate(admin)
        resp = self.client.post('/api/users/admin/generate-reset-link/', {'email': 'ofiara@example.com'})
        self.assertEqual(resp.data['type'], 'activation')
        self.user.refresh_from_db()
        self.assertFalse(self.user.has_usable_password())

    def test_forgot_password_on_inactive_account_sends_activation_link(self):
        mail.outbox.clear()
        self.assertEqual(self.client.post('/api/users/password-reset/', {'email': 'ofiara@example.com'}).status_code, 200)
        self.assertEqual(len(mail.outbox), 1)
        self.assertIn('/aktywuj/', mail.outbox[0].body)

    def test_anonymous_resend_does_not_invalidate_fresh_link(self):
        self.client.post('/api/users/resend-activation/', {'email': 'ofiara@example.com'})
        first = ActivationToken.objects.get(user=self.user, is_used=False).token
        self.client.post('/api/users/resend-activation/', {'email': 'ofiara@example.com'})
        self.assertEqual(self.client.get(f'/api/users/activate/{first}/').data, {'needs_password': True})

    def test_rejected_activation_passwords_do_not_use_up_reset_limit(self):
        self.client.post('/api/users/resend-activation/', {'email': 'ofiara@example.com'})
        url = f'/api/users/activate/{ActivationToken.objects.get(user=self.user, is_used=False).token}/'
        for weak in ['123', 'password', 'qwerty123', '11111111']:
            self.assertEqual(self.client.post(url, {'password': weak}).status_code, 400)
        self.assertEqual(self.client.post(url, {'password': 'Haslo-wlasciciela-2'}).status_code, 200)


class AdminLoginLockoutTests(TestCase):
    def test_locks_after_failed_attempts(self):
        cache.clear()
        for _ in range(5):
            self.client.post('/django-admin/login/', {'username': 'admin', 'password': 'zle'})
        resp = self.client.post('/django-admin/login/', {'username': 'admin', 'password': 'zle'})
        self.assertEqual(resp.status_code, 429)

    def test_successful_login_resets_counter(self):
        cache.clear()
        User.objects.create_superuser('szef', 'szef@example.com', 'Haslo-admina-1')
        for _ in range(4):
            self.client.post('/django-admin/login/', {'username': 'szef', 'password': 'zle'})
        self.client.post('/django-admin/login/', {'username': 'szef', 'password': 'Haslo-admina-1'})
        self.client.logout()
        for _ in range(4):
            self.client.post('/django-admin/login/', {'username': 'szef', 'password': 'zle'})
        resp = self.client.post('/django-admin/login/', {'username': 'szef', 'password': 'Haslo-admina-1'})
        self.assertNotEqual(resp.status_code, 429)

    def test_lockout_lasts_15_minutes(self):
        from unittest import mock
        cache.clear()
        with mock.patch.object(cache, 'set', wraps=cache.set) as cache_set:
            for _ in range(3):
                self.client.post('/django-admin/login/', {'username': 'admin', 'password': 'zle'})
        timeouts = [c.args[2] for c in cache_set.call_args_list if str(c.args[0]).startswith('admin-login-failures')]
        self.assertEqual(timeouts, [15 * 60] * 3)


class DocumentInjectionTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user('admin', 'admin@example.com', 'x', is_staff=True)
        self.client = APIClient()
        self.client.force_authenticate(self.admin)
        self.course = Course.objects.create(name='KPP', price='1000.00')

    def test_certificate_with_special_characters_is_valid_docx(self):
        from docx import Document

        enrollment = make_enrollment(self.course, street='M&M <Długa>', last_name='Kowalski</w:t>')
        resp = self.client.get(f'/api/documents/enrollments/{enrollment.pk}/certyfikat/')
        self.assertEqual(resp.status_code, 200)
        text = '\n'.join(p.text for p in Document(BytesIO(resp.content)).paragraphs)
        self.assertIn('Kowalski</w:t>', text)

    def test_xlsx_values_are_never_formulas(self):
        from documents.views import _set_cell, _xlsx_replace

        ws = Workbook().active
        ws['A1'] = '{{name}}'
        _xlsx_replace(ws, {'name': '=HYPERLINK("http://zla.pl","x")'})
        self.assertEqual(ws['A1'].data_type, 's')
        ws['A2'] = '{{name}}'
        _xlsx_replace(ws, {'name': r'Kowal\1'})   # backslash nie jest odwołaniem do grupy regex
        self.assertEqual(ws['A2'].value, r'Kowal\1')
        _set_cell(ws['A3'], '=1+1')
        self.assertEqual(ws['A3'].data_type, 's')
