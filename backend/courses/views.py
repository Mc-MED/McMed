import datetime
import logging
from datetime import timedelta

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.mail import get_connection
from django.db import IntegrityError, transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny, IsAuthenticated, IsAdminUser
from rest_framework.response import Response

from .models import PRACTICAL_TASKS, Course, Enrollment, EnrollmentDocument, EnrollmentGroup, Instructor, Invoice, Payment, practical_field
from .billing import (
    is_recent_pending, issue_proforma, issue_proforma_on_commit, mark_paid_and_invoice, mark_refunded, overpayment,
    payment_link, retry as retry_invoice,
)
from . import fakturownia
from . import enrollment_documents as edocs
from .groups import generate_code, resolve_group
from .permissions import IsInstructor
from .serializers import (
    CourseSerializer, AdminCourseSerializer, EnrollmentGroupSerializer, EnrollmentSerializer,
    PublicEnrollmentSerializer,
    AdminEnrollmentCreateSerializer, InstructorSerializer, MyEnrollmentSerializer,
    InstructorCourseSerializer, InstructorEnrollmentSerializer, COMPANY_FIELDS, TERMS_REQUIRED_MSG, company_errors,
)
from django.http import HttpResponse
from django.shortcuts import get_object_or_404
from rest_framework.exceptions import ValidationError
from users.emails import send_activation_email, send_course_email, send_instructor_invite_email
from users.models import PasswordResetToken
from users.views import sync_account_email, EmailTakenError, EMAIL_TAKEN_MSG, _admin_find_user, _frontend_url
from users.security import password_errors, revoke_user_tokens
from rest_framework.throttling import AnonRateThrottle

from config.throttles import EnrollRateThrottle

logger = logging.getLogger(__name__)
audit = logging.getLogger('audit')

FULL_MSG = 'Brak wolnych miejsc na wybranym kursie.'
GROUP_BILLING_MSG = 'Uczestnik jest w grupie zorganizowanej – za kurs płaci firma.'


def _who(request):
    return f'{request.user.username} (id={request.user.pk})'


def _lock_course_with_spot(course_id):
    """Kurs zablokowany do końca transakcji (równoległe zapisy nie przekroczą limitu miejsc) albo None, gdy pełny."""
    course = Course.objects.select_for_update().get(pk=course_id)
    return None if course.is_full else course

User = get_user_model()


class PublicCourseListView(generics.ListAPIView):
    permission_classes = [AllowAny]
    serializer_class   = CourseSerializer

    def get_queryset(self):
        Course.hide_started()
        return Course.objects.filter(is_active=True, is_visible=True)


class PublicEnrollView(generics.CreateAPIView):
    permission_classes = [AllowAny]
    serializer_class   = PublicEnrollmentSerializer
    # AnonRateThrottle (200/dzień) ogranicza też nieudane próby — EnrollRateThrottle liczy tylko udane zapisy
    throttle_classes   = [AnonRateThrottle, EnrollRateThrottle]

    PENDING_ACCOUNT = {
        'email': 'Konto z tym adresem e-mail już istnieje, ale nie zostało jeszcze aktywowane. Sprawdź skrzynkę mailową.',
        'email_exists': True, 'account_active': False,
    }

    def create(self, request, *args, **kwargs):
        # Ukryte pole formularza — wypełniają je tylko boty
        if request.data.get('website'):
            logging.getLogger('security').warning('Zapis odrzucony (honeypot): %s', request.data.get('email', ''))
            return Response({'detail': 'Nie udało się zapisać. Spróbuj ponownie.'}, status=status.HTTP_400_BAD_REQUEST)

        password = request.data.get('password', '')

        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)

        vd = serializer.validated_data
        group, group_error = resolve_group(vd['course'], request.data)
        if group_error:
            return Response({'group_code': group_error}, status=status.HTTP_400_BAD_REQUEST)
        email      = vd.get('email', '')
        first_name = vd.get('first_name', '')
        last_name  = vd.get('last_name', '')

        existing = User.objects.filter(email__iexact=email).first()
        if existing:
            if existing.is_active:
                msg = 'Posiadasz już konto w systemie. Zaloguj się, aby zapisać się na kolejny kurs.'
                return Response(
                    {'email': msg, 'email_exists': True, 'account_active': True},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            return Response(self.PENDING_ACCOUNT, status=status.HTTP_400_BAD_REQUEST)

        errors = password_errors(password, User(username=email.lower(), email=email,
                                                first_name=first_name, last_name=last_name))
        if errors:
            return Response({'password': ' '.join(errors)}, status=status.HTTP_400_BAD_REQUEST)

        with transaction.atomic():
            if _lock_course_with_spot(vd['course'].pk) is None:
                return Response({'course': FULL_MSG}, status=status.HTTP_400_BAD_REQUEST)
            # Podwójne wysłanie formularza (także na dwa różne kursy): konto założył już równoległy request
            try:
                with transaction.atomic():
                    user = User.objects.create_user(
                        username=email.lower(),
                        email=email,
                        password=password,
                        first_name=first_name,
                        last_name=last_name,
                        is_active=False,
                    )
            except IntegrityError:
                return Response(self.PENDING_ACCOUNT, status=status.HTTP_400_BAD_REQUEST)
            from users.models import ActivationToken
            activation = ActivationToken.objects.create(user=user)
            enrollment = serializer.save(user=user, group=group)

        # Grupa często zapisuje się z jednej sieci (firma) — kod grupy zastępuje limit zapisów z IP
        if group is None:
            EnrollRateThrottle().record_success(request, self)
        self._send_enrollment_email(enrollment, activation.token)
        if group is None:
            issue_proforma_on_commit(enrollment)

        headers = self.get_success_headers(serializer.data)
        return Response({**serializer.data, 'payment_url': '' if group else payment_link(enrollment),
                         'documents_token': str(enrollment.payment_token)},
                        status=status.HTTP_201_CREATED, headers=headers)

    def _send_enrollment_email(self, enrollment, token):
        if not enrollment.email:
            return

        course = enrollment.course
        frontend_url = getattr(settings, 'FRONTEND_URL', 'http://localhost:3000')

        def fmt(d):
            return d.strftime('%d.%m.%Y') if d else '–'

        if course.course_type == Course.TYPE_RECERT:
            termin = fmt(course.exam_date)
        else:
            termin = f'{fmt(course.start_date)} – {fmt(course.end_date)}'
        course_info = {
            'Kurs':    course.name,
            'Termin':  termin,
            'Miejsce': course.city,
        }
        if enrollment.group_id is None:
            course_info['Cena'] = f'{course.price} zł'

        send_activation_email(
            to_email=enrollment.email,
            first_name=enrollment.first_name,
            activation_link=f'{frontend_url}/aktywuj/{token}',
            course_info=course_info,
        )


class AdminCourseListView(generics.ListAPIView):
    permission_classes = [IsAdminUser]
    serializer_class   = AdminCourseSerializer
    queryset           = Course.objects.all()

    def get_queryset(self):
        Course.hide_started()
        return super().get_queryset()


class AdminCourseCreateView(generics.CreateAPIView):
    permission_classes = [IsAdminUser]
    serializer_class   = AdminCourseSerializer


class AdminCourseDetailView(generics.RetrieveUpdateDestroyAPIView):
    permission_classes = [IsAdminUser]
    serializer_class   = AdminCourseSerializer
    queryset           = Course.objects.all()

    def get_queryset(self):
        Course.hide_started()
        return super().get_queryset()
    http_method_names  = ['get', 'patch', 'delete']


class AdminEnrollmentListView(generics.ListAPIView):
    permission_classes = [IsAdminUser]
    serializer_class   = EnrollmentSerializer

    def get_queryset(self):
        qs = Enrollment.objects.select_related('course', 'group').prefetch_related('documents')
        deleted    = self.request.query_params.get('deleted')
        unassigned = self.request.query_params.get('unassigned')
        course_id  = self.request.query_params.get('course')
        if deleted:
            return qs.filter(is_deleted=True)
        qs = qs.filter(is_deleted=False)
        if unassigned:
            return qs.filter(course__isnull=True)
        qs = qs.filter(course__isnull=False)
        if course_id:
            return qs.filter(course_id=course_id)
        # Pozycja na liście ma sens tylko w obrębie jednego kursu
        return qs.order_by('created_at')


class AdminEnrollmentCreateView(generics.CreateAPIView):
    permission_classes = [IsAdminUser]
    serializer_class   = AdminEnrollmentCreateSerializer


class AdminEnrollmentDetailView(generics.RetrieveUpdateDestroyAPIView):
    permission_classes = [IsAdminUser]
    serializer_class   = EnrollmentSerializer
    queryset           = Enrollment.objects.all()
    http_method_names  = ['get', 'patch', 'delete']

    def perform_update(self, serializer):
        audit.info('%s zmienił zapis %s: pola %s', _who(self.request), serializer.instance.pk,
                   sorted(serializer.validated_data))
        # Poprawiony email w zapisie → ten sam email i login w koncie uczestnika
        new_email = serializer.validated_data.get('email')
        user = serializer.instance.user
        with transaction.atomic():
            if user and new_email and new_email != serializer.instance.email:
                try:
                    sync_account_email(user, new_email)
                except EmailTakenError:
                    raise ValidationError({'email': EMAIL_TAKEN_MSG})
            serializer.save()

    def perform_destroy(self, instance):
        user = instance.user
        audit.info('%s trwale usunął zapis %s (%s %s)', _who(self.request), instance.pk,
                   instance.first_name, instance.last_name)
        instance.delete()
        # Jeśli user nie ma innych zapisów, usuń jego konto – inaczej blokuje ponowną rejestrację
        if user and not user.enrollments.filter(is_deleted=False).exists():
            user.delete()


class InstructorListCreateView(generics.ListCreateAPIView):
    permission_classes = [IsAdminUser]
    serializer_class   = InstructorSerializer
    queryset           = Instructor.objects.all()


class InstructorDetailView(generics.RetrieveUpdateDestroyAPIView):
    permission_classes = [IsAdminUser]
    serializer_class   = InstructorSerializer
    queryset           = Instructor.objects.all()


@api_view(['POST'])
@permission_classes([IsAdminUser])
def invite_instructor(request, pk):
    """Zakłada (lub podpina istniejące) konto prowadzącego i wysyła link do ustawienia hasła."""
    instructor = get_object_or_404(Instructor, pk=pk)
    email = instructor.email.strip()
    if not email:
        return Response({'detail': 'Najpierw wpisz email instruktora.'}, status=status.HTTP_400_BAD_REQUEST)

    user = instructor.user
    if user is None or user.email.lower() != email.lower():
        user = _admin_find_user(email) or User.objects.filter(username=email.lower()).first()
    if user is None:
        user = User(username=email.lower(), email=email, first_name=instructor.first_name, last_name=instructor.last_name)
        user.set_unusable_password()
        user.save()
    if user.is_staff:
        return Response({'detail': 'Ten email należy do konta administratora.'}, status=status.HTTP_400_BAD_REQUEST)
    if Instructor.objects.filter(user=user).exclude(pk=instructor.pk).exists():
        return Response({'detail': 'To konto jest już przypisane do innego instruktora.'}, status=status.HTTP_400_BAD_REQUEST)

    with transaction.atomic():
        if not user.is_active:
            # Nieaktywne konto mógł założyć ktoś obcy przez formularz zapisu, podając adres prowadzącego
            # i własne hasło — to hasło nie może dać wejścia do panelu prowadzącego.
            user.set_unusable_password()
            user.is_active = True
            user.save(update_fields=['is_active', 'password'])
            revoke_user_tokens(user)
        instructor.user = user
        instructor.save(update_fields=['user'])
        # Zaproszenie ważne dłużej niż zwykły reset hasła (2 h)
        PasswordResetToken.objects.filter(user=user, is_used=False).update(is_used=True)
        token = PasswordResetToken.objects.create(user=user, expires_at=timezone.now() + timedelta(hours=72))

    send_instructor_invite_email(
        to_email=email,
        first_name=instructor.first_name,
        set_password_link=f'{_frontend_url()}/reset-hasla/{token.token}?panel=prowadzacy',
    )
    audit.info('%s zaprosił prowadzącego %s (konto id=%s)', _who(request), instructor.pk, user.pk)
    return Response(InstructorSerializer(instructor).data)


# ─── Panel prowadzącego ───────────────────────────────────────────────

def _instructor_courses(request):
    return request.user.instructor_profile.panel_courses()


class InstructorCourseListView(generics.ListAPIView):
    permission_classes = [IsInstructor]
    serializer_class   = InstructorCourseSerializer

    def get_queryset(self):
        return _instructor_courses(self.request)


class InstructorCourseDetailView(generics.RetrieveAPIView):
    permission_classes = [IsInstructor]
    serializer_class   = InstructorCourseSerializer

    def get_queryset(self):
        return _instructor_courses(self.request)


class InstructorEnrollmentListView(generics.ListAPIView):
    permission_classes = [IsInstructor]
    serializer_class   = InstructorEnrollmentSerializer

    def get_queryset(self):
        course = get_object_or_404(_instructor_courses(self.request), pk=self.kwargs['pk'])
        return course.enrollments.filter(is_deleted=False)


class InstructorEnrollmentDetailView(generics.UpdateAPIView):
    permission_classes = [IsInstructor]
    serializer_class   = InstructorEnrollmentSerializer
    http_method_names  = ['patch']

    def get_queryset(self):
        return Enrollment.objects.filter(is_deleted=False, course__in=_instructor_courses(self.request))

    def get_serializer_context(self):
        # Członek komisji wpisuje oceny praktyczne tylko w swojej kolumnie komisji
        context = super().get_serializer_context()
        enrollment = self.get_object()
        roles = self.request.user.instructor_profile.committee_roles(enrollment.course)
        context['editable_fields'] = [practical_field(r, t) for r in roles for t in PRACTICAL_TASKS]
        return context

    def perform_update(self, serializer):
        changed = {f: v for f, v in serializer.validated_data.items()
                   if f in serializer.context['editable_fields']}
        serializer.save()
        if changed:
            audit.info('%s zmienił oceny zapisu %s: %s', _who(self.request), serializer.instance.pk, changed)


@api_view(['POST'])
@permission_classes([IsAdminUser])
def soft_delete_enrollment(request, pk):
    try:
        enrollment = Enrollment.objects.get(pk=pk, is_deleted=False)
    except Enrollment.DoesNotExist:
        return Response(status=status.HTTP_404_NOT_FOUND)
    reason = request.data.get('reason', '')
    enrollment.is_deleted = True
    enrollment.deleted_at = timezone.now()
    enrollment.deletion_reason = reason
    enrollment.save()
    audit.info('%s usunął (soft) zapis %s', _who(request), pk)
    return Response(EnrollmentSerializer(enrollment).data)


@api_view(['POST'])
@permission_classes([IsAdminUser])
def reorder_enrollments(request, pk):
    """Nowa kolejność uczestników kursu: {"order": [id, id, …]} — wszyscy aktywni, każdy raz.

    Usunięci uczestnicy zostają na swoich miejscach, żeby po przywróceniu wrócili tam, gdzie byli.
    """
    course = get_object_or_404(Course, pk=pk)
    order = request.data.get('order')
    with transaction.atomic():
        enrollments = list(course.enrollments.select_for_update().order_by('position', 'created_at'))
        active_ids = [e.id for e in enrollments if not e.is_deleted]
        if not isinstance(order, list) or sorted(order, key=str) != sorted(active_ids, key=str):
            return Response(
                {'detail': 'Lista uczestników zmieniła się w międzyczasie. Odśwież stronę i spróbuj ponownie.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        by_id = {e.id: e for e in enrollments}
        new_active = iter(order)
        for position, enrollment in enumerate(enrollments, 1):
            target = enrollment if enrollment.is_deleted else by_id[next(new_active)]
            target.position = position
        Enrollment.objects.bulk_update(enrollments, ['position'])
    active = course.enrollments.filter(is_deleted=False).select_related('course').prefetch_related('documents')
    return Response(EnrollmentSerializer(active, many=True).data)


@api_view(['POST'])
@permission_classes([IsAdminUser])
def anonymize_enrollment(request, pk):
    updated = Enrollment.objects.filter(pk=pk).update(
        pesel='',
        birth_date=None,
        phone='',
        zip_code='',
        city='',
        street='',
        house_number='',
        apartment_number='',
    )
    if not updated:
        return Response(status=status.HTTP_404_NOT_FOUND)
    # Skany certyfikatu i oświadczenia też zawierają dane osobowe
    EnrollmentDocument.objects.filter(enrollment_id=pk).delete()
    audit.info('%s zanonimizował zapis %s', _who(request), pk)
    enrollment = Enrollment.objects.select_related('course').get(pk=pk)
    return Response(EnrollmentSerializer(enrollment).data)


class MyProfileView(generics.GenericAPIView):
    permission_classes = [IsAuthenticated]

    def get(self, request):
        has_previous = Enrollment.objects.filter(user=request.user).exists()
        enrollment = (
            Enrollment.objects
            .filter(user=request.user, is_deleted=False)
            .order_by('-created_at')
            .first()
        )
        if not enrollment:
            return Response({'has_previous': has_previous})
        return Response({
            'has_previous':     True,
            'first_name':       enrollment.first_name,
            'last_name':        enrollment.last_name,
            'birth_date':       str(enrollment.birth_date) if enrollment.birth_date else None,
            'email':            enrollment.email,
            'phone':            enrollment.phone,
            'zip_code':         enrollment.zip_code,
            'city':             enrollment.city,
            'street':           enrollment.street,
            'house_number':     enrollment.house_number,
            'apartment_number': enrollment.apartment_number,
            'photo_consent':    enrollment.photo_consent,
        })


def _personal_data_errors(data):
    """Walidacja danych z pełnego formularza zalogowanego (enroll_me nie używa serializera).
    Normalizuje data w miejscu: birth_date → date, teksty → str przycięte do długości pól modelu."""
    from django.core.validators import validate_email
    from django.core.exceptions import ValidationError as DjangoValidationError

    errors = {}
    for f in ['first_name', 'last_name', 'pesel', 'email', 'phone', 'zip_code', 'city', 'street',
              'house_number', 'apartment_number']:
        data[f] = str(data.get(f) or '').strip()
        max_length = Enrollment._meta.get_field(f).max_length
        if max_length and len(data[f]) > max_length:
            errors[f] = f'Maksymalnie {max_length} znaków.'
    if not (data['pesel'].isdigit() and len(data['pesel']) == 11):
        errors['pesel'] = 'PESEL musi składać się z 11 cyfr.'
    try:
        validate_email(data['email'])
    except DjangoValidationError:
        errors['email'] = 'Podaj poprawny adres e-mail.'
    try:
        data['birth_date'] = datetime.date.fromisoformat(str(data.get('birth_date') or ''))
    except ValueError:
        errors['birth_date'] = 'Podaj poprawną datę urodzenia.'
    return errors


def _active_enrollment(user):
    today = timezone.now().date()
    return Enrollment.objects.filter(user=user, is_deleted=False).filter(
        Q(course__course_type='kpp',    course__end_date__isnull=True)
        | Q(course__course_type='kpp',    course__end_date__gt=today)
        | Q(course__course_type='recert', course__exam_date__isnull=True)
        | Q(course__course_type='recert', course__exam_date__gt=today)
    ).select_related('course').first()


def _active_enrollment_error(active):
    return {'course': f'Masz już aktywny zapis na kurs „{active.course.name}". '
                      'Możesz zapisać się na kolejny po jego zakończeniu.'}


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def enroll_me(request):
    course_id = request.data.get('course')
    if not course_id:
        return Response({'course': 'Wybierz kurs.'}, status=status.HTTP_400_BAD_REQUEST)
    try:
        course = Course.objects.get(pk=course_id, is_active=True)
    except Course.DoesNotExist:
        return Response({'course': 'Kurs nie istnieje.'}, status=status.HTTP_400_BAD_REQUEST)
    if course.is_full:
        return Response({'course': 'Brak wolnych miejsc na wybranym kursie.'}, status=status.HTTP_400_BAD_REQUEST)
    if request.data.get('terms_accepted') is not True:
        return Response({'terms_accepted': TERMS_REQUIRED_MSG}, status=status.HTTP_400_BAD_REQUEST)
    group, group_error = resolve_group(course, request.data)
    if group_error:
        return Response({'group_code': group_error}, status=status.HTTP_400_BAD_REQUEST)

    active = _active_enrollment(request.user)
    if active:
        return Response(_active_enrollment_error(active), status=status.HTTP_400_BAD_REQUEST)

    fields = ['first_name', 'last_name', 'pesel', 'birth_date', 'email',
              'phone', 'zip_code', 'city', 'street', 'house_number', 'apartment_number', 'photo_consent']

    # Jeśli formularz przesłał dane osobowe (pełny formularz), użyj ich.
    # Jeśli nie (szybki zapis zalogowanego), skopiuj z ostatniego zapisu.
    submitted_name = request.data.get('first_name', '').strip()
    if submitted_name:
        data = {f: request.data.get(f, '') for f in fields}
        data['email'] = data.get('email') or request.user.email
        data['apartment_number'] = data.get('apartment_number') or ''
        data['photo_consent'] = bool(request.data.get('photo_consent', False))
        required = ['first_name', 'last_name', 'pesel', 'birth_date',
                    'phone', 'zip_code', 'city', 'street', 'house_number']
        missing = {f: 'To pole jest wymagane.' for f in required if not data.get(f)}
        if missing:
            return Response(missing, status=status.HTTP_400_BAD_REQUEST)
        errors = _personal_data_errors(data)
        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)
    else:
        previous = (
            Enrollment.objects
            .filter(user=request.user, is_deleted=False, pesel__gt='')
            .order_by('-created_at')
            .first()
        )
        if not previous:
            return Response(
                {'error': 'Brak danych profilu. Wypełnij formularz zapisu.'},
                status=status.HTTP_400_BAD_REQUEST,
            )
        data = {f: getattr(previous, f) for f in fields + ['invoice_company', *COMPANY_FIELDS]}
    data['terms_accepted_at'] = timezone.now()
    if course.course_type == Course.TYPE_RECERT:
        data['cert_number'] = str(request.data.get('cert_number') or '').strip()[:100]
        if not data['cert_number']:
            return Response({'cert_number': 'Podaj numer certyfikatu.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            cert_date = datetime.date.fromisoformat(str(request.data.get('cert_date') or ''))
        except ValueError:
            return Response({'cert_date': 'Podaj datę wydania certyfikatu.'}, status=status.HTTP_400_BAD_REQUEST)
        if cert_date > timezone.localdate():
            return Response({'cert_date': 'Data wydania nie może być z przyszłości.'}, status=status.HTTP_400_BAD_REQUEST)
        data['cert_date'] = cert_date

    # Dane do faktury z formularza; bez nich (szybki zapis) zostają te z poprzedniego zapisu
    if 'invoice_company' in request.data:
        company = {f: str(request.data.get(f) or '').strip() for f in COMPANY_FIELDS}
        company['invoice_company'] = bool(request.data.get('invoice_company'))
        company['company_nip'] = company['company_nip'].replace('-', '').replace(' ', '')
        errors = company_errors(company)
        if errors:
            return Response(errors, status=status.HTTP_400_BAD_REQUEST)
        if not company['invoice_company']:
            company = {f: '' for f in COMPANY_FIELDS} | {'invoice_company': False}
        data.update(company)

    with transaction.atomic():
        # Blokada konta: podwójne kliknięcie „Zapisz się” czeka tu na pierwszy zapis i drugi raz nie przejdzie
        User.objects.select_for_update().get(pk=request.user.pk)
        active = _active_enrollment(request.user)
        if active:
            return Response(_active_enrollment_error(active), status=status.HTTP_400_BAD_REQUEST)
        if _lock_course_with_spot(course.pk) is None:
            return Response({'course': FULL_MSG}, status=status.HTTP_400_BAD_REQUEST)
        enrollment = Enrollment.objects.create(user=request.user, course=course, group=group, **data)
    if group is None:
        issue_proforma_on_commit(enrollment)
    return Response({'id': enrollment.id, 'payment_url': '' if group else payment_link(enrollment)},
                    status=status.HTTP_201_CREATED)


class MyEnrollmentsView(generics.ListAPIView):
    permission_classes = [IsAuthenticated]
    serializer_class   = MyEnrollmentSerializer

    def get_queryset(self):
        return (
            Enrollment.objects
            .filter(user=self.request.user, is_deleted=False)
            .select_related('course')
            .prefetch_related('documents')
            .order_by('-created_at')
        )


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def cancel_my_enrollment(request, pk):
    try:
        enrollment = Enrollment.objects.get(pk=pk, user=request.user, is_deleted=False)
    except Enrollment.DoesNotExist:
        return Response(status=status.HTTP_404_NOT_FOUND)
    reason = request.data.get('reason', '')
    valid_reasons = [r[0] for r in Enrollment._meta.get_field('deletion_reason').choices]
    if reason not in valid_reasons:
        return Response({'reason': 'Wybierz powód rezygnacji.'}, status=status.HTTP_400_BAD_REQUEST)
    enrollment.is_deleted = True
    enrollment.deleted_at = timezone.now()
    enrollment.deletion_reason = reason
    enrollment.save()
    return Response({'ok': True})


@api_view(['POST'])
@permission_classes([IsAdminUser])
def restore_enrollment(request, pk):
    try:
        enrollment = Enrollment.objects.get(pk=pk, is_deleted=True)
    except Enrollment.DoesNotExist:
        return Response(status=status.HTTP_404_NOT_FOUND)
    enrollment.is_deleted = False
    enrollment.deleted_at = None
    enrollment.deletion_reason = ''
    enrollment.save()
    audit.info('%s przywrócił zapis %s', _who(request), pk)
    return Response(EnrollmentSerializer(enrollment).data)


# Limit nginx (client_max_body_size) to 20 MB; większość skrzynek przyjmuje do ~25 MB.
EMAIL_ATTACHMENTS_MAX_SIZE = 15 * 1024 * 1024


@api_view(['POST'])
@permission_classes([IsAdminUser])
def send_email_to_enrollments(request):
    # multipart/form-data (z załącznikami) albo JSON
    if hasattr(request.data, 'getlist'):
        enrollment_ids = request.data.getlist('enrollment_ids')
    else:
        enrollment_ids = request.data.get('enrollment_ids', [])
    subject = request.data.get('subject', '').strip()
    body    = request.data.get('body', '').strip()

    files = request.FILES.getlist('attachments')
    if sum(f.size for f in files) > EMAIL_ATTACHMENTS_MAX_SIZE:
        return Response({'detail': f'Załączniki razem mogą mieć najwyżej {EMAIL_ATTACHMENTS_MAX_SIZE // (1024 * 1024)} MB.'},
                        status=status.HTTP_400_BAD_REQUEST)
    # Pliki czytamy raz — ten sam załącznik idzie do każdego odbiorcy.
    attachments = [
        (f.name, f.read(), f.content_type or 'application/octet-stream')
        for f in files
    ]

    if not subject:
        return Response({'detail': 'Podaj temat wiadomości.'}, status=status.HTTP_400_BAD_REQUEST)
    if not body:
        return Response({'detail': 'Podaj treść wiadomości.'}, status=status.HTTP_400_BAD_REQUEST)
    if not enrollment_ids:
        return Response({'detail': 'Nie wybrano żadnych uczestników.'}, status=status.HTTP_400_BAD_REQUEST)

    enrollments = Enrollment.objects.select_related('course').filter(
        id__in=enrollment_ids,
        is_deleted=False,
    ).exclude(email='')

    sent = 0
    failed = []
    # Jedno połączenie SMTP na całą wysyłkę — osobne logowanie dla każdego maila
    # przy kilkudziesięciu odbiorcach przekraczało limit czasu żądania.
    connection = get_connection()
    try:
        connection.open()
    except Exception as exc:
        return Response({'detail': f'Brak połączenia z serwerem poczty: {exc}'},
                        status=status.HTTP_502_BAD_GATEWAY)
    try:
        for e in enrollments:
            course = e.course
            course_info = {
                'Kurs':     course.name,
                'Miasto':   course.city,
                'Termin':   f'{course.start_date.strftime("%d.%m.%Y") if course.start_date else "–"}'
                            f' – {course.end_date.strftime("%d.%m.%Y") if course.end_date else "–"}',
                'Egzamin':  course.exam_date.strftime('%d.%m.%Y') if course.exam_date else '–',
            }
            try:
                send_course_email(
                    to_email=e.email,
                    first_name=e.first_name,
                    subject=subject,
                    body=body,
                    course_info=course_info,
                    connection=connection,
                    attachments=attachments,
                )
                sent += 1
            except Exception as exc:
                logger.exception('Mail do zapisu %s nie wysłany', e.id)
                failed.append({'id': e.id, 'name': f'{e.first_name} {e.last_name}', 'error': str(exc)})
    finally:
        connection.close()

    return Response({'sent': sent, 'failed': failed})


@api_view(['POST'])
@permission_classes([IsAdminUser])
def send_sms_to_enrollments(request):
    enrollment_ids = request.data.get('enrollment_ids', [])
    message = request.data.get('message', '').strip()

    if not message:
        return Response({'detail': 'Podaj treść SMS.'}, status=status.HTTP_400_BAD_REQUEST)
    if not enrollment_ids:
        return Response({'detail': 'Nie wybrano żadnych uczestników.'}, status=status.HTTP_400_BAD_REQUEST)

    from .sms import send_sms

    enrollments = Enrollment.objects.filter(
        id__in=enrollment_ids,
        is_deleted=False,
    ).exclude(phone='')

    sent = 0
    failed = []
    for enrollment in enrollments:
        ok, err = send_sms(enrollment.phone, message)
        if ok:
            sent += 1
        else:
            failed.append({'id': enrollment.id, 'name': f'{enrollment.first_name} {enrollment.last_name}', 'error': err})

    return Response({'sent': sent, 'failed': failed})


# ─── Grupy zorganizowane (panel admina) ──────────────────────────────

@api_view(['GET', 'POST'])
@permission_classes([IsAdminUser])
def course_groups(request, pk):
    """Grupy kursu; POST `{"name"}` tworzy grupę z wygenerowanym kodem."""
    course = get_object_or_404(Course, pk=pk)
    if request.method == 'POST':
        serializer = EnrollmentGroupSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        group = serializer.save(course=course, code=generate_code())
        audit.info('%s utworzył grupę %s (%s) na kursie %s', _who(request), group.pk, group.name, pk)
        return Response(EnrollmentGroupSerializer(group).data, status=status.HTTP_201_CREATED)
    groups = course.groups.prefetch_related('enrollments')
    return Response(EnrollmentGroupSerializer(groups, many=True).data)


@api_view(['PATCH', 'DELETE'])
@permission_classes([IsAdminUser])
def enrollment_group(request, pk):
    """Zmiana nazwy, włączenie / wyłączenie kodu; usunąć można tylko grupę bez zapisów."""
    group = get_object_or_404(EnrollmentGroup, pk=pk)
    if request.method == 'DELETE':
        if group.enrollments.exists():
            return Response({'detail': 'Grupa ma zapisanych uczestników – możesz tylko wyłączyć jej kod.'},
                            status=status.HTTP_400_BAD_REQUEST)
        audit.info('%s usunął grupę %s (%s)', _who(request), pk, group.name)
        group.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)
    serializer = EnrollmentGroupSerializer(group, data=request.data, partial=True)
    serializer.is_valid(raise_exception=True)
    serializer.save()
    audit.info('%s zmienił grupę %s: %s', _who(request), pk, dict(serializer.validated_data))
    return Response(serializer.data)


@api_view(['POST'])
@permission_classes([IsAdminUser])
def enrollment_leave_group(request, pk):
    """Wypisanie z grupy: zapis zostaje, uczestnik płaci sam (proformę admin wystawia w Płatnościach)."""
    enrollment = get_object_or_404(Enrollment, pk=pk, group__isnull=False)
    audit.info('%s wypisał zapis %s z grupy %s', _who(request), pk, enrollment.group_id)
    enrollment.group = None
    enrollment.save(update_fields=['group'])
    return Response({'ok': True})


# ─── Płatności i faktury (panel admina) ──────────────────────────────

def _invoice_dict(invoice):
    if invoice is None:
        return None
    return {
        'id':         invoice.id,
        'number':     invoice.number,
        'issued':     bool(invoice.fakturownia_id),
        'amount':     str(invoice.amount_gross),
        'created_at': invoice.created_at,
        'email_sent': invoice.email_sent,
        'sms_sent':   invoice.sms_sent,
        'error':      invoice.send_error,
    }


@api_view(['GET'])
@permission_classes([IsAdminUser])
def course_payments(request, pk):
    course = get_object_or_404(Course, pk=pk)
    enrollments = (course.enrollments.filter(is_deleted=False)
                   .select_related('group').prefetch_related('invoices', 'payments').order_by('position', 'created_at'))
    rows = []
    now = timezone.now()
    for lp, e in enumerate(enrollments, 1):
        invoices = list(e.invoices.all())
        payments = list(e.payments.all())
        extra = overpayment(payments)
        paid = next((p for p in payments if p.status == Payment.STATUS_PAID and p not in extra), None)
        pending = any(is_recent_pending(p, now) for p in payments)
        rows.append({
            'id':             e.id,
            'lp':             lp,
            'first_name':     e.first_name,
            'last_name':      e.last_name,
            'email':          e.email,
            'phone':          e.phone,
            'invoice_company': e.invoice_company,
            'company_name':   e.company_name,
            'company_nip':    e.company_nip,
            'payment_status': e.payment_status,
            'group_name':     e.group.name if e.group else '',
            'paid_method':    paid.method if paid else '',
            'paid_at':        paid.paid_at if paid else None,
            'online_pending': pending,
            # Wpłaty ponad pierwszą (podwójna płatność online, online + gotówka…) — do zwrotu
            'overpayments':   [{'id': p.id, 'method': p.method, 'amount': f'{p.amount / 100:.2f}', 'paid_at': p.paid_at}
                               for p in extra],
            'refunded':       [{'id': p.id, 'method': p.method, 'amount': f'{p.amount / 100:.2f}'}
                               for p in payments if p.status == Payment.STATUS_REFUNDED],
            'proforma':       _invoice_dict(next((i for i in invoices if i.kind == Invoice.KIND_PROFORMA), None)),
            'invoice':        _invoice_dict(next((i for i in invoices if i.kind == Invoice.KIND_VAT), None)),
        })
    return Response({'course': {'id': course.id, 'name': course.name, 'price': str(course.price)}, 'enrollments': rows})


@api_view(['POST'])
@permission_classes([IsAdminUser])
def enrollment_mark_paid(request, pk):
    """Wpłata gotówką lub tradycyjnym przelewem (`method`) → faktura VAT + mail z Fakturowni + SMS."""
    method = request.data.get('method', Payment.METHOD_CASH)
    if method not in (Payment.METHOD_CASH, Payment.METHOD_TRANSFER):
        return Response({'detail': 'Nieznany sposób płatności.'}, status=status.HTTP_400_BAD_REQUEST)
    enrollment = get_object_or_404(Enrollment, pk=pk, is_deleted=False, course__isnull=False)
    if enrollment.group_id:
        return Response({'detail': GROUP_BILLING_MSG}, status=status.HTTP_400_BAD_REQUEST)
    invoice = mark_paid_and_invoice(enrollment, method)
    audit.info('%s oznaczył zapis %s jako opłacony (%s)', _who(request), pk, method)
    return Response(_invoice_dict(invoice))


@api_view(['POST'])
@permission_classes([IsAdminUser])
def payment_mark_refunded(request, pk):
    """Nadpłata zwrócona klientowi (zwrot robi admin w P24 / przelewem) — znika z „do zwrotu”."""
    payment = get_object_or_404(Payment, pk=pk)
    if not mark_refunded(payment):
        return Response({'detail': 'Tę wpłatę można oznaczyć jako zwróconą tylko, gdy jest nadpłatą.'},
                        status=status.HTTP_400_BAD_REQUEST)
    audit.info('%s oznaczył wpłatę %s jako zwróconą', _who(request), pk)
    return Response({'ok': True})


@api_view(['POST'])
@permission_classes([IsAdminUser])
def enrollment_issue_proforma(request, pk):
    """Proforma dla zapisu, który jej nie ma (np. dodanego ręcznie przez admina)."""
    enrollment = get_object_or_404(Enrollment, pk=pk, is_deleted=False, course__isnull=False)
    if enrollment.group_id:
        return Response({'detail': GROUP_BILLING_MSG}, status=status.HTTP_400_BAD_REQUEST)
    issue_proforma(enrollment)
    proforma = enrollment.invoices.filter(kind=Invoice.KIND_PROFORMA).first()
    return Response(_invoice_dict(proforma))


@api_view(['POST'])
@permission_classes([IsAdminUser])
def invoice_retry(request, pk):
    invoice = get_object_or_404(Invoice, pk=pk)
    return Response(_invoice_dict(retry_invoice(invoice)))


@api_view(['GET'])
@permission_classes([IsAdminUser])
def invoice_pdf(request, pk):
    invoice = get_object_or_404(Invoice, pk=pk)
    if not invoice.fakturownia_id:
        return Response({'detail': 'Dokument nie został wystawiony.'}, status=status.HTTP_404_NOT_FOUND)
    ok, pdf = fakturownia.download_pdf(invoice.fakturownia_id, invoice.number)
    if not ok:
        return Response({'detail': pdf}, status=status.HTTP_502_BAD_GATEWAY)
    name = f'{invoice.number or invoice.kind}.pdf'.replace('/', '-')
    response = HttpResponse(pdf, content_type='application/pdf')
    response['Content-Disposition'] = f'attachment; filename="{name}"'
    return response


# ─── Dokumenty do recertyfikacji: skan certyfikatu i podpisane oświadczenie ───

def _my_enrollment(request, pk):
    return get_object_or_404(Enrollment.objects.select_related('course'), pk=pk, user=request.user, is_deleted=False)


@api_view(['POST'])
@permission_classes([IsAuthenticated])
def my_enrollment_documents(request, pk):
    return edocs.upload_response(_my_enrollment(request, pk), request)


@api_view(['GET', 'DELETE'])
@permission_classes([IsAuthenticated])
def my_enrollment_document(request, pk, kind):
    enrollment = _my_enrollment(request, pk)
    if request.method == 'DELETE':
        return edocs.delete_response(enrollment, kind)
    return edocs.file_response(enrollment, kind)


@api_view(['GET'])
@permission_classes([IsAuthenticated])
def my_enrollment_statement(request, pk):
    enrollment = _my_enrollment(request, pk)
    if not edocs.is_recert(enrollment):
        return Response(status=status.HTTP_404_NOT_FOUND)
    return edocs.statement_response(enrollment)


# Dosłanie skanu zaraz po zapisie przez formularz publiczny (konto nieaktywne, bez JWT).
# Token z odpowiedzi na zapis; działa tylko przez dobę i tylko na dodanie pliku.
DOCUMENTS_TOKEN_TTL = timedelta(hours=24)


@api_view(['POST'])
@permission_classes([AllowAny])
def enrollment_documents_by_token(request, token):
    enrollment = get_object_or_404(
        Enrollment.objects.select_related('course'), payment_token=token, is_deleted=False,
        created_at__gte=timezone.now() - DOCUMENTS_TOKEN_TTL,
    )
    if enrollment.documents.filter(kind=request.data.get('kind')).exists():
        return Response({'detail': 'Ten dokument jest już dodany. Podmienisz go na swoim koncie.'},
                        status=status.HTTP_400_BAD_REQUEST)
    response = edocs.upload_response(enrollment, request)
    if response.status_code == status.HTTP_201_CREATED:
        response.data = {'ok': True}
    return response


@api_view(['POST'])
@permission_classes([IsAdminUser])
def admin_enrollment_documents(request, pk):
    enrollment = get_object_or_404(Enrollment.objects.select_related('course'), pk=pk)
    return edocs.upload_response(enrollment, request, by_admin=True)


@api_view(['GET', 'DELETE'])
@permission_classes([IsAdminUser])
def admin_enrollment_document(request, pk, kind):
    enrollment = get_object_or_404(Enrollment, pk=pk)
    if request.method == 'DELETE':
        return edocs.delete_response(enrollment, kind)
    return edocs.file_response(enrollment, kind)


@api_view(['GET'])
@permission_classes([IsAdminUser])
def admin_enrollment_statement(request, pk):
    enrollment = get_object_or_404(Enrollment.objects.select_related('course'), pk=pk)
    if not edocs.is_recert(enrollment):
        return Response(status=status.HTTP_404_NOT_FOUND)
    return edocs.statement_response(enrollment)


# ─── Pieczątki prowadzących (na certyfikaty) ───

@api_view(['GET', 'POST', 'DELETE'])
@permission_classes([IsAdminUser])
def instructor_stamp(request, pk):
    from django.core.files.base import ContentFile
    from django.http import FileResponse
    from documents.stamps import StampError, prepare_stamp

    instructor = get_object_or_404(Instructor, pk=pk)
    # ?kind=director — pieczątka kierownika podmiotu, inaczej zwykła
    field = 'director_stamp' if request.query_params.get('kind') == 'director' else 'stamp'
    stamp = getattr(instructor, field)
    if request.method == 'GET':
        if not stamp:
            return Response(status=status.HTTP_404_NOT_FOUND)
        try:
            return FileResponse(stamp.open('rb'), content_type='image/png')
        except (FileNotFoundError, OSError):
            return Response(status=status.HTTP_404_NOT_FOUND)

    old = stamp.name if stamp else None
    if request.method == 'DELETE':
        setattr(instructor, field, '')
    else:
        upload = request.FILES.get('file')
        if upload is None:
            return Response({'detail': 'Wybierz plik.'}, status=status.HTTP_400_BAD_REQUEST)
        try:
            png = prepare_stamp(upload)
        except StampError as e:
            return Response({'detail': str(e)}, status=status.HTTP_400_BAD_REQUEST)
        stamp.save('pieczatka.png', ContentFile(png), save=False)
    instructor.save(update_fields=[field])
    if old:
        stamp.storage.delete(old)
    return Response(InstructorSerializer(instructor).data)
