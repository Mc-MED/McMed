from django.apps import AppConfig


class UsersConfig(AppConfig):
    default_auto_field = 'django.db.models.BigAutoField'
    name = 'users'

    def ready(self):
        from django.contrib.auth.signals import user_login_failed
        from .security import log_login_failed

        user_login_failed.connect(log_login_failed, dispatch_uid='users.log_login_failed')
