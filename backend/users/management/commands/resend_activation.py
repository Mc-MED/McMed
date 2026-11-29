from django.core.management.base import BaseCommand, CommandError
from django.contrib.auth import get_user_model

from users.models import ActivationToken
from users.views import send_new_activation_email

User = get_user_model()


class Command(BaseCommand):
    help = 'Sprawdza czy email istnieje w bazie i wysyła nowy link aktywacyjny.'

    def add_arguments(self, parser):
        parser.add_argument('email', type=str)

    def handle(self, *args, **options):
        email = options['email'].strip().lower()

        try:
            user = User.objects.get(email__iexact=email)
        except User.DoesNotExist:
            raise CommandError(f'Nie znaleziono użytkownika z adresem: {email}')

        if user.is_active:
            self.stdout.write(self.style.WARNING(
                f'Konto {email} jest już aktywne. Link aktywacyjny nie jest potrzebny.'
            ))
            return

        # Ten sam link co „Wyślij ponownie” w panelu: kasuje hasło z zapisu, właściciel skrzynki ustawia własne
        send_new_activation_email(user, user.email or email)
        token = ActivationToken.objects.filter(user=user, is_used=False).latest('created_at')

        self.stdout.write(self.style.SUCCESS(
            f'Link aktywacyjny wysłany na {email}\n'
            f'Token ważny do: {token.expires_at.strftime("%d.%m.%Y %H:%M")}'
        ))
