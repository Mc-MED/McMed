from django.core.management import call_command
from django.db import migrations


def create_cache_table(apps, schema_editor):
    # Tabela DatabaseCache (CACHES w settings) — liczniki limitów zapytań i blokady logowania do panelu Django
    call_command('createcachetable', database=schema_editor.connection.alias, verbosity=0)


class Migration(migrations.Migration):
    dependencies = [('users', '0002_password_reset_token')]

    operations = [migrations.RunPython(create_cache_table, migrations.RunPython.noop)]
