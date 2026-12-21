import math
import os
import uuid
import datetime
from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.db import models
from django.db.models.signals import post_delete
from django.dispatch import receiver
from django.utils import timezone
from django.contrib.auth import get_user_model
from .fields import EncryptedCharField

SPECIALIZATION_CODES = ['L', 'P', 'Ps', 'R', 'Rt', 'Rch', 'Re', 'Rwo', 'Rwy']

SPECIALIZATION_LABELS = {
    'L':   'L – lekarz systemu',
    'P':   'P – pielęgniarka systemu',
    'Ps':  'Ps – psycholog',
    'R':   'R – ratownik',
    'Rt':  'Rt – specjalista z zakresu ratownictwa technicznego',
    'Rch': 'Rch – specjalista z zakresu ratownictwa chemicznego',
    'Re':  'Re – specjalista z zakresu ratownictwa ekologicznego',
    'Rwo': 'Rwo – specjalista z zakresu ratownictwa wodnego',
    'Rwy': 'Rwy – specjalista z zakresu ratownictwa wysokościowego',
}


class PrivateStorage(FileSystemStorage):
    """Katalog czytany z ustawień przy każdym użyciu, nie raz przy starcie."""

    @property
    def base_location(self):
        return settings.PRIVATE_MEDIA_ROOT

    @property
    def location(self):
        return os.path.abspath(self.base_location)


def private_storage():
    """Pliki wydawane tylko przez API (nginx blokuje /media/private/)."""
    return PrivateStorage()


def stamp_path(instance, filename):
    return f'stamps/{uuid.uuid4().hex}.png'


# Członkowie komisji egzaminacyjnej — każdy wystawia własne oceny z egzaminu praktycznego
COMMITTEE_ROLES = ['chair', 'member1', 'member2']
PRACTICAL_TASKS = ['rko', 'zad1', 'zad2']


def practical_field(role, task):
    return f'exam_{role}_{task}'


PRACTICAL_FIELDS = [practical_field(r, t) for r in COMMITTEE_ROLES for t in PRACTICAL_TASKS]


def round_grade(values):
    """Średnia ocen zaokrąglona do 0,5 (połówki w górę); brak ocen → None."""
    vals = [float(v) for v in values if v is not None]
    if not vals:
        return None
    return math.floor(sum(vals) / len(vals) * 2 + 0.5) / 2


class Instructor(models.Model):
    first_name = models.CharField(max_length=100)
    last_name  = models.CharField(max_length=100)
    title      = models.CharField(max_length=100, blank=True)
    profession = models.CharField(max_length=200, blank=True)

    # Specjalizacje
    spec_L   = models.BooleanField(default=False, verbose_name='L – lekarz systemu')
    spec_P   = models.BooleanField(default=False, verbose_name='P – pielęgniarka systemu')
    spec_Ps  = models.BooleanField(default=False, verbose_name='Ps – psycholog')
    spec_R   = models.BooleanField(default=False, verbose_name='R – ratownik')
    spec_Rt  = models.BooleanField(default=False, verbose_name='Rt – ratownictwo techniczne')
    spec_Rch = models.BooleanField(default=False, verbose_name='Rch – ratownictwo chemiczne')
    spec_Re  = models.BooleanField(default=False, verbose_name='Re – ratownictwo ekologiczne')
    spec_Rwo = models.BooleanField(default=False, verbose_name='Rwo – ratownictwo wodne')
    spec_Rwy         = models.BooleanField(default=False, verbose_name='Rwy – ratownictwo wysokościowe')
    years_experience = models.CharField(max_length=100, blank=True, default='', verbose_name='Staż pracy')

    # Konto w panelu prowadzącego
    email = models.EmailField(blank=True, default='')
    user  = models.OneToOneField(
        get_user_model(), on_delete=models.SET_NULL,
        null=True, blank=True, related_name='instructor_profile',
    )

    # Skan pieczątki (PNG z przezroczystym tłem) — wstawiany na certyfikaty, gdy prowadzący jest
    # kierownikiem podmiotu albo w komisji egzaminacyjnej kursu
    stamp = models.FileField(upload_to=stamp_path, storage=private_storage, blank=True)
    # Osobna pieczątka do roli kierownika podmiotu (brak → zwykła `stamp`)
    director_stamp = models.FileField(upload_to=stamp_path, storage=private_storage, blank=True)

    class Meta:
        ordering = ['last_name', 'first_name']

    def __str__(self):
        parts = [p for p in [self.title, self.first_name, self.last_name] if p]
        return ' '.join(parts)

    @property
    def full_name(self):
        return str(self)

    @property
    def specializations(self):
        return [code for code in SPECIALIZATION_CODES if getattr(self, f'spec_{code}')]

    @property
    def specializations_str(self):
        return ', '.join(self.specializations)

    def committee_names(self):
        return {self.full_name, f'{self.first_name} {self.last_name}'}

    def committee_roles(self, course):
        """Role prowadzącego w komisji egzaminacyjnej kursu: 'chair' / 'member1' / 'member2'."""
        names = self.committee_names()
        return [role for role in COMMITTEE_ROLES if getattr(course, f'committee_{role}') in names]

    def panel_courses(self):
        """Kursy, które prowadzący widzi w swoim panelu: jest wśród prowadzących albo w komisji egzaminacyjnej.

        Komisja jest zapisana jako tekst (imię i nazwisko z listy instruktorów), więc dopasowujemy po nazwie.
        """
        names = self.committee_names()
        return Course.objects.filter(
            models.Q(instructors=self)
            | models.Q(committee_chair__in=names)
            | models.Q(committee_member1__in=names)
            | models.Q(committee_member2__in=names)
        ).distinct()


class Course(models.Model):
    TYPE_KPP    = 'kpp'
    TYPE_RECERT = 'recert'
    TYPE_CHOICES = [
        (TYPE_KPP,    'Kwalifikowana Pierwsza Pomoc'),
        (TYPE_RECERT, 'Recertyfikacja'),
    ]

    # Podstawowe
    course_number    = models.CharField(max_length=20, blank=True, default='')
    name             = models.CharField(max_length=200)
    course_type      = models.CharField(max_length=10, choices=TYPE_CHOICES, default=TYPE_KPP)
    city             = models.CharField(max_length=100, blank=True)
    max_participants = models.PositiveIntegerField(default=0)
    price            = models.DecimalField(max_digits=8, decimal_places=2, default=0)
    is_active        = models.BooleanField(default=True)
    created_at       = models.DateField(default=datetime.date.today)

    # Widoczność na publicznej liście – odznacza się sama w pierwszym dniu kursu
    # (recertyfikacja: w dniu egzaminu), admin może ją potem ręcznie przywrócić
    is_visible             = models.BooleanField(default=True)
    visibility_auto_hidden = models.BooleanField(default=False)

    # Terminy – 6 wybranych dat
    course_days = models.JSONField(default=list)
    start_date  = models.DateField(null=True, blank=True)
    end_date    = models.DateField(null=True, blank=True)

    # Egzamin
    exam_date     = models.DateField(null=True, blank=True)
    exam_time     = models.TimeField(null=True, blank=True)
    exam_location = models.CharField(max_length=300, blank=True)

    # Komunikacja
    whatsapp_link = models.CharField(max_length=500, blank=True)

    # Zgody do instytucji
    consents_sent     = models.BooleanField(default=False)
    consents_received = models.BooleanField(default=False)
    room_booked       = models.BooleanField(default=False)

    # Organizacja
    entity_director   = models.CharField(max_length=200, blank=True)
    academic_director = models.CharField(max_length=200, blank=True)

    # Kadra
    instructors      = models.ManyToManyField(Instructor, blank=True, related_name='courses')
    instructor_order = models.JSONField(default=list)  # ordered list of Instructor PKs

    # Inne osoby
    psychologist      = models.CharField(max_length=200, blank=True)
    committee_chair   = models.CharField(max_length=200, blank=True)
    committee_member1 = models.CharField(max_length=200, blank=True)
    committee_member2 = models.CharField(max_length=200, blank=True)

    class Meta:
        ordering = ['start_date']

    def save(self, *args, **kwargs):
        if self.course_days:
            days = sorted(d for d in self.course_days if d)
            self.start_date = days[0]  if days else None
            self.end_date   = days[-1] if days else None
        # Termin przesunięty w przyszłość → kurs znów ukryje się sam w dniu startu
        first_day = self.exam_date if self.course_type == self.TYPE_RECERT else self.start_date
        if isinstance(first_day, str):  # start_date bierze się z course_days (JSON)
            first_day = datetime.date.fromisoformat(first_day)
        if first_day is None or first_day > timezone.now().date():
            self.visibility_auto_hidden = False
        super().save(*args, **kwargs)

    @classmethod
    def hide_started(cls):
        """Jednorazowo odznacza „widoczny” kursom, które się rozpoczęły."""
        today = timezone.now().date()
        cls.objects.filter(visibility_auto_hidden=False).filter(
            models.Q(course_type=cls.TYPE_RECERT, exam_date__lte=today)
            | models.Q(course_type=cls.TYPE_KPP, start_date__lte=today)
        ).update(is_visible=False, visibility_auto_hidden=True)

    def __str__(self):
        return f'{self.name} ({self.start_date})'

    @property
    def spots_left(self):
        return self.max_participants - self.enrollments.filter(is_deleted=False).count()

    @property
    def is_full(self):
        return self.spots_left <= 0

    @property
    def instructors_count(self):
        return math.ceil(self.max_participants / 6) if self.max_participants else 1


class EnrollmentGroup(models.Model):
    """Grupa zorganizowana na kursie — opłaca ją firma, uczestnicy zapisują się z kodem (courses/groups.py)."""
    # SET_NULL: po usunięciu kursu zapisy zostają i nadal wiadomo, że opłaca je firma
    course     = models.ForeignKey(Course, on_delete=models.SET_NULL, null=True, blank=True, related_name='groups')
    name       = models.CharField(max_length=200)
    code       = models.CharField(max_length=20, unique=True)
    is_active  = models.BooleanField(default=True)  # wyłączony kod nie przyjmuje nowych zapisów
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return f'{self.name} ({self.code})'


class Enrollment(models.Model):
    course           = models.ForeignKey(Course, on_delete=models.SET_NULL, null=True, blank=True, related_name='enrollments')
    user             = models.ForeignKey(
                           get_user_model(), on_delete=models.SET_NULL,
                           null=True, blank=True, related_name='enrollments',
                       )
    # Grupa zorganizowana: płaci firma → bez proformy i płatności online
    group            = models.ForeignKey(
                           EnrollmentGroup, on_delete=models.SET_NULL,
                           null=True, blank=True, related_name='enrollments',
                       )
    first_name       = models.CharField(max_length=100)
    last_name        = models.CharField(max_length=100)
    pesel            = EncryptedCharField(blank=True, default='')
    birth_date       = models.DateField(null=True, blank=True)
    email            = models.EmailField(blank=True, default='')
    phone            = models.CharField(max_length=20, blank=True, default='')
    zip_code         = models.CharField(max_length=6)
    city             = models.CharField(max_length=100)
    street           = models.CharField(max_length=200)
    house_number     = models.CharField(max_length=20)
    apartment_number = models.CharField(max_length=20, blank=True)
    cert_number      = models.CharField(max_length=100, blank=True, default='')
    cert_date        = models.DateField(null=True, blank=True)
    # Przypomnienie o recertyfikacji 3 miesiące przed wygaśnięciem certyfikatu (notifications/reminders.py)
    recert_email_sent_at  = models.DateTimeField(null=True, blank=True)
    recert_sms_sent_at    = models.DateTimeField(null=True, blank=True)
    recert_reminder_error = models.TextField(blank=True, default='')
    photo_consent    = models.BooleanField(default=False)
    # Akceptacja regulaminu i polityki prywatności przy zapisie (formularz publiczny / enroll_me);
    # puste dla zapisów dodanych przez admina
    terms_accepted_at = models.DateTimeField(null=True, blank=True)
    # Egzamin praktyczny — średnie z ocen członków komisji (liczone w recompute_practical_grades)
    exam_rko         = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    exam_zad1        = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    exam_zad2        = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    # Egzamin praktyczny — oceny każdego członka komisji
    exam_chair_rko     = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_chair_zad1    = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_chair_zad2    = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_member1_rko   = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_member1_zad1  = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_member1_zad2  = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_member2_rko   = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_member2_zad1  = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_member2_zad2  = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    # Egzamin teoretyczny: punkty z testu (/30) w dwóch podejściach + ocena końcowa
    exam_theory_attempt1 = models.PositiveSmallIntegerField(null=True, blank=True)
    exam_theory_attempt2 = models.PositiveSmallIntegerField(null=True, blank=True)
    exam_theory_grade    = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    # Ocena zbiorcza: ocena od każdego członka komisji
    exam_committee_chair   = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_committee_member1 = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    exam_committee_member2 = models.DecimalField(max_digits=3, decimal_places=1, null=True, blank=True)
    certificate_visible = models.BooleanField(default=False)
    payment_status   = models.CharField(
        max_length=10,
        choices=[('none', 'Brak'), ('deposit', 'Zaliczka'), ('paid', 'Opłacony')],
        default='none',
    )
    # Dane do faktury na firmę (opcjonalne, z formularza zapisu)
    invoice_company  = models.BooleanField(default=False)
    company_name     = models.CharField(max_length=300, blank=True, default='')
    company_nip      = models.CharField(max_length=10, blank=True, default='')
    company_zip_code = models.CharField(max_length=6, blank=True, default='')
    company_city     = models.CharField(max_length=100, blank=True, default='')
    company_street   = models.CharField(max_length=200, blank=True, default='')
    # Publiczny link do płatności online: /platnosc/<payment_token>
    payment_token    = models.UUIDField(default=uuid.uuid4, unique=True, editable=False)
    created_at       = models.DateTimeField(auto_now_add=True)
    # Miejsce na liście kursu — z niego wynika Lp. w dokumentach. Usunięty uczestnik je zachowuje,
    # więc po przywróceniu wraca na to samo miejsce.
    position         = models.PositiveIntegerField(default=0)

    # Soft-delete
    is_deleted      = models.BooleanField(default=False)
    deleted_at      = models.DateTimeField(null=True, blank=True)
    deletion_reason = models.CharField(max_length=15, blank=True, choices=[
        ('forfeit',    'Rezygnacja (bez powodu) – bez zwrotu wpłaty'),
        ('refund',     'Rezygnacja z przyczyn losowych – zwrot wpłaty'),
        ('reschedule', 'Rezygnacja z przyczyn losowych – zmiana terminu'),
    ])

    class Meta:
        ordering = ['position', 'created_at']

    def __str__(self):
        return f'{self.last_name} {self.first_name} – {self.course}'

    @classmethod
    def from_db(cls, db, field_names, values):
        instance = super().from_db(db, field_names, values)
        instance._loaded_course_id = instance.__dict__.get('course_id')
        return instance

    def save(self, *args, **kwargs):
        # Nowy zapis albo przeniesienie na inny kurs → koniec listy tego kursu
        moved = self.pk is not None and self.course_id != getattr(self, '_loaded_course_id', self.course_id)
        if self.course_id and (not self.position or moved):
            last = (Enrollment.objects.filter(course_id=self.course_id).exclude(pk=self.pk)
                    .aggregate(models.Max('position'))['position__max'])
            self.position = (last or 0) + 1
            if kwargs.get('update_fields') is not None:
                kwargs['update_fields'] = [*kwargs['update_fields'], 'position']
        super().save(*args, **kwargs)
        self._loaded_course_id = self.course_id

    def recompute_practical_grades(self, roles):
        """Po zmianie ocen praktycznych członków komisji (roles): średnia członka trafia do jego kolumny
        w ocenie zbiorczej, a exam_rko/zad1/zad2 to średnie danego zadania od całej komisji."""
        for role in roles:
            setattr(self, f'exam_committee_{role}',
                    round_grade(getattr(self, practical_field(role, t)) for t in PRACTICAL_TASKS))
        for task in PRACTICAL_TASKS:
            setattr(self, f'exam_{task}',
                    round_grade(getattr(self, practical_field(r, task)) for r in COMMITTEE_ROLES))


class Invoice(models.Model):
    """Dokument sprzedaży wystawiony w Fakturowni dla zapisu na kurs."""
    KIND_PROFORMA = 'proforma'
    KIND_VAT      = 'vat'

    enrollment     = models.ForeignKey(Enrollment, on_delete=models.CASCADE, related_name='invoices')
    kind           = models.CharField(max_length=10, choices=[(KIND_PROFORMA, 'Proforma'), (KIND_VAT, 'Faktura VAT')])
    fakturownia_id = models.CharField(max_length=50, blank=True, default='')
    number         = models.CharField(max_length=100, blank=True, default='')
    amount_gross   = models.DecimalField(max_digits=8, decimal_places=2, default=0)
    view_url       = models.CharField(max_length=500, blank=True, default='')
    created_at     = models.DateTimeField(auto_now_add=True)
    email_sent     = models.BooleanField(default=False)
    sms_sent       = models.BooleanField(default=False)
    send_error     = models.TextField(blank=True, default='')

    class Meta:
        ordering = ['created_at']

    def __str__(self):
        return f'{self.get_kind_display()} {self.number}'


class Payment(models.Model):
    """Wpłata za kurs: online (Przelewy24) albo oznaczona przez admina (gotówka / przelew tradycyjny)."""
    STATUS_PENDING = 'pending'
    STATUS_PAID    = 'paid'
    STATUS_FAILED  = 'failed'
    STATUS_TEST    = 'test'  # wpłata w sandboxie P24 — bez pieniędzy, bez faktury
    STATUS_ABANDONED = 'abandoned'  # klient rozpoczął kolejną płatność online — ta została porzucona
    STATUS_REFUNDED  = 'refunded'   # nadpłata zwrócona (oznacza admin)
    METHOD_ONLINE   = 'online'
    METHOD_TRANSFER = 'transfer'
    METHOD_CASH     = 'cash'

    enrollment   = models.ForeignKey(Enrollment, on_delete=models.CASCADE, related_name='payments')
    session_id   = models.CharField(max_length=100, unique=True)
    amount       = models.PositiveIntegerField()  # w groszach
    status       = models.CharField(max_length=10, default=STATUS_PENDING, choices=[
                       (STATUS_PENDING, 'Oczekuje'), (STATUS_PAID, 'Opłacona'), (STATUS_FAILED, 'Odrzucona'),
                       (STATUS_TEST, 'Testowa (sandbox P24)'), (STATUS_ABANDONED, 'Porzucona'),
                       (STATUS_REFUNDED, 'Zwrócona')])
    method       = models.CharField(max_length=10, default=METHOD_ONLINE, choices=[
                       (METHOD_ONLINE, 'Online (Przelewy24)'), (METHOD_TRANSFER, 'Przelew tradycyjny'),
                       (METHOD_CASH, 'Gotówka')])
    p24_order_id = models.CharField(max_length=50, blank=True, default='')
    created_at   = models.DateTimeField(auto_now_add=True)
    paid_at      = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ['created_at']


def enrollment_document_path(instance, filename):
    ext = os.path.splitext(filename)[1].lower()
    return f'enrollment_documents/{uuid.uuid4().hex}{ext}'


class EnrollmentDocument(models.Model):
    """Plik dołączony do zapisu na recertyfikację: skan certyfikatu KPP albo podpisane oświadczenie.
    Jeden plik danego rodzaju na zapis — nowy zastępuje poprzedni."""
    KIND_CERTIFICATE = 'certificate'
    KIND_STATEMENT   = 'statement'
    KINDS = [(KIND_CERTIFICATE, 'Certyfikat KPP'), (KIND_STATEMENT, 'Oświadczenie')]

    enrollment    = models.ForeignKey(Enrollment, on_delete=models.CASCADE, related_name='documents')
    kind          = models.CharField(max_length=15, choices=KINDS)
    file          = models.FileField(upload_to=enrollment_document_path, storage=private_storage)
    original_name = models.CharField(max_length=255, blank=True, default='')
    size          = models.PositiveIntegerField(default=0)
    uploaded_by_admin = models.BooleanField(default=False)
    uploaded_at   = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=['enrollment', 'kind'], name='unique_enrollment_document_kind')]

    def __str__(self):
        return f'{self.get_kind_display()} – {self.enrollment}'


@receiver(post_delete, sender=EnrollmentDocument)
def _delete_document_file(sender, instance, **kwargs):
    if instance.file:
        instance.file.storage.delete(instance.file.name)


@receiver(post_delete, sender=Instructor)
def _delete_stamp_file(sender, instance, **kwargs):
    for f in (instance.stamp, instance.director_stamp):
        if f:
            f.storage.delete(f.name)
