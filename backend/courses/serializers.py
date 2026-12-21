from django.utils import timezone
from rest_framework import serializers
from .enrollment_documents import documents_dict
from .models import COMMITTEE_ROLES, PRACTICAL_FIELDS, PRACTICAL_TASKS, Course, Enrollment, EnrollmentGroup, Instructor, practical_field


class InstructorSerializer(serializers.ModelSerializer):
    full_name            = serializers.CharField(read_only=True)
    specializations      = serializers.ListField(child=serializers.CharField(), read_only=True)
    specializations_str  = serializers.CharField(read_only=True)
    has_account          = serializers.SerializerMethodField()

    def get_has_account(self, obj):
        return obj.user_id is not None

    has_stamp            = serializers.SerializerMethodField()
    has_director_stamp   = serializers.SerializerMethodField()

    def get_has_stamp(self, obj):
        return bool(obj.stamp)

    def get_has_director_stamp(self, obj):
        return bool(obj.director_stamp)

    class Meta:
        model  = Instructor
        fields = [
            'id', 'first_name', 'last_name', 'title', 'profession',
            'years_experience', 'email', 'has_account', 'has_stamp', 'has_director_stamp',
            'full_name', 'specializations', 'specializations_str',
            'spec_L', 'spec_P', 'spec_Ps', 'spec_R', 'spec_Rt',
            'spec_Rch', 'spec_Re', 'spec_Rwo', 'spec_Rwy',
        ]


class CourseSerializer(serializers.ModelSerializer):
    spots_left          = serializers.IntegerField(read_only=True)
    is_full             = serializers.BooleanField(read_only=True)
    course_type_display = serializers.CharField(source='get_course_type_display', read_only=True)

    class Meta:
        model  = Course
        fields = [
            'id', 'name', 'course_type', 'course_type_display',
            'city', 'course_days', 'start_date', 'end_date',
            'exam_date', 'exam_time', 'exam_location',
            'max_participants', 'spots_left', 'is_full', 'price',
        ]


class AdminCourseSerializer(serializers.ModelSerializer):
    spots_left          = serializers.IntegerField(read_only=True)
    instructors_count   = serializers.IntegerField(read_only=True)
    course_type_display = serializers.CharField(source='get_course_type_display', read_only=True)
    instructors         = serializers.SerializerMethodField()
    instructor_ids      = serializers.ListField(
        child=serializers.IntegerField(),
        write_only=True,
        required=False,
    )

    def get_instructors(self, obj):
        order = obj.instructor_order or []
        inst_map = {i.pk: i for i in obj.instructors.all()}
        ordered = [inst_map[pk] for pk in order if pk in inst_map]
        if not ordered:
            ordered = list(obj.instructors.all())
        return InstructorSerializer(ordered, many=True).data

    def _save_instructors(self, instance, instructor_ids):
        instance.instructor_order = instructor_ids
        instance.save(update_fields=['instructor_order'])
        instance.instructors.set(Instructor.objects.filter(pk__in=instructor_ids))

    def create(self, validated_data):
        instructor_ids = validated_data.pop('instructor_ids', [])
        instance = super().create(validated_data)
        if instructor_ids is not None:
            self._save_instructors(instance, instructor_ids)
        return instance

    def update(self, instance, validated_data):
        instructor_ids = validated_data.pop('instructor_ids', None)
        instance = super().update(instance, validated_data)
        if instructor_ids is not None:
            self._save_instructors(instance, instructor_ids)
        return instance

    class Meta:
        model  = Course
        fields = [
            'id', 'course_number', 'name', 'course_type', 'course_type_display',
            'city', 'max_participants', 'price', 'is_active', 'created_at',
            'course_days', 'start_date', 'end_date',
            'exam_date', 'exam_time', 'exam_location', 'whatsapp_link',
            'entity_director', 'academic_director',
            'instructors', 'instructor_ids', 'instructors_count',
            'psychologist',
            'committee_chair', 'committee_member1', 'committee_member2',
            'spots_left',
            'consents_sent', 'consents_received', 'room_booked',
            'is_visible',
        ]
        read_only_fields = ['id', 'start_date', 'end_date']

    def validate_course_days(self, value):
        if not isinstance(value, list):
            raise serializers.ValidationError('Podaj listę dat.')
        course_type = self.initial_data.get('course_type') or (self.instance.course_type if self.instance else '')
        if course_type != 'recert':
            filled = [d for d in value if d]
            if len(filled) != 6:
                raise serializers.ValidationError('Kurs musi mieć dokładnie 6 dni szkoleniowych.')
        return value


EXAM_SCORE_VALUES = {3, 3.5, 4, 4.5, 5}
THEORY_GRADE_VALUES = {2, 3, 3.5, 4, 4.5, 5}
THEORY_MAX_POINTS = 30


class ExamScoreValidationMixin:
    def _validate_exam_score(self, value):
        if value is not None and float(value) not in EXAM_SCORE_VALUES:
            raise serializers.ValidationError('Ocena musi być jedną z wartości: 3, 3.5, 4, 4.5, 5.')
        return value

    def validate_exam_rko(self, value):
        return self._validate_exam_score(value)

    def validate_exam_zad1(self, value):
        return self._validate_exam_score(value)

    def validate_exam_zad2(self, value):
        return self._validate_exam_score(value)

    def update(self, instance, validated_data):
        # Zmiana ocen praktycznych członka komisji przelicza jego ocenę zbiorczą i średnie zadań
        roles = [r for r in COMMITTEE_ROLES if any(practical_field(r, t) in validated_data for t in PRACTICAL_TASKS)]
        instance = super().update(instance, validated_data)
        if roles:
            instance.recompute_practical_grades(roles)
            instance.save(update_fields=[f'exam_committee_{r}' for r in roles] + [f'exam_{t}' for t in PRACTICAL_TASKS])
        return instance

    def validate_exam_committee_chair(self, value):
        return self._validate_exam_score(value)

    def validate_exam_committee_member1(self, value):
        return self._validate_exam_score(value)

    def validate_exam_committee_member2(self, value):
        return self._validate_exam_score(value)

    def _validate_theory_points(self, value):
        if value is not None and value > THEORY_MAX_POINTS:
            raise serializers.ValidationError(f'Liczba punktów musi być z zakresu 0–{THEORY_MAX_POINTS}.')
        return value

    def validate_exam_theory_attempt1(self, value):
        return self._validate_theory_points(value)

    def validate_exam_theory_attempt2(self, value):
        return self._validate_theory_points(value)

    def validate_exam_theory_grade(self, value):
        if value is not None and float(value) not in THEORY_GRADE_VALUES:
            raise serializers.ValidationError('Ocena musi być jedną z wartości: 2, 3, 3.5, 4, 4.5, 5.')
        return value


# validate_exam_chair_rko, validate_exam_member1_zad2, … — ta sama skala co pozostałe oceny praktyczne
for _field in PRACTICAL_FIELDS:
    setattr(ExamScoreValidationMixin, f'validate_{_field}', ExamScoreValidationMixin._validate_exam_score)


TERMS_REQUIRED_MSG = 'Akceptacja regulaminu i polityki prywatności jest wymagana.'

COMPANY_FIELDS = ['company_name', 'company_nip', 'company_zip_code', 'company_city', 'company_street']


def nip_valid(nip):
    if len(nip) != 10 or not nip.isdigit():
        return False
    weights = [6, 5, 7, 2, 3, 4, 5, 6, 7]
    return sum(int(d) * w for d, w in zip(nip, weights)) % 11 == int(nip[9])


def company_errors(data):
    """Dane do faktury na firmę: przy zaznaczonym invoice_company wymagane wszystkie pola i poprawny NIP."""
    if not data.get('invoice_company'):
        return {}
    errors = {f: 'To pole jest wymagane.' for f in COMPANY_FIELDS if not str(data.get(f) or '').strip()}
    nip = str(data.get('company_nip') or '')
    if nip and not nip_valid(nip):
        errors['company_nip'] = 'Niepoprawny NIP (10 cyfr, bez kresek).'
    return errors


class EnrollmentGroupSerializer(serializers.ModelSerializer):
    """Grupa zorganizowana w panelu admina, z listą zapisanych."""
    members    = serializers.SerializerMethodField()
    can_delete = serializers.SerializerMethodField()

    def get_members(self, obj):
        return [{'id': e.id, 'first_name': e.first_name, 'last_name': e.last_name, 'email': e.email, 'phone': e.phone}
                for e in obj.enrollments.all() if not e.is_deleted]

    def get_can_delete(self, obj):
        return not obj.enrollments.all()

    class Meta:
        model  = EnrollmentGroup
        fields = ['id', 'name', 'code', 'is_active', 'created_at', 'members', 'can_delete']
        read_only_fields = ['id', 'code', 'created_at']


class EnrollmentSerializer(ExamScoreValidationMixin, serializers.ModelSerializer):
    documents  = serializers.SerializerMethodField()
    group_name = serializers.CharField(source='group.name', read_only=True, default='')

    def get_documents(self, obj):
        return documents_dict(obj)

    course_name            = serializers.SerializerMethodField()
    exam_date              = serializers.SerializerMethodField()
    deletion_reason_display = serializers.SerializerMethodField()
    # NIP z kreskami/spacjami jest normalizowany w validate_company_nip, dopiero potem ma 10 cyfr
    company_nip             = serializers.CharField(max_length=20, required=False, allow_blank=True)

    def get_course_name(self, obj):
        return obj.course.name if obj.course_id else None

    def get_exam_date(self, obj):
        return str(obj.course.exam_date) if obj.course_id and obj.course.exam_date else None

    def get_deletion_reason_display(self, obj):
        return obj.get_deletion_reason_display() if obj.deletion_reason else ''

    class Meta:
        model  = Enrollment
        fields = [
            'id', 'course', 'course_name', 'exam_date',
            'first_name', 'last_name', 'pesel', 'birth_date',
            'email', 'phone',
            'zip_code', 'city', 'street', 'house_number', 'apartment_number',
            'cert_number', 'cert_date',
            'photo_consent', 'payment_status', 'exam_rko', 'exam_zad1', 'exam_zad2', *PRACTICAL_FIELDS,
            'exam_theory_attempt1', 'exam_theory_attempt2', 'exam_theory_grade',
            'exam_committee_chair', 'exam_committee_member1', 'exam_committee_member2',
            'certificate_visible', 'created_at', 'position', 'terms_accepted_at',
            'is_deleted', 'deleted_at', 'deletion_reason', 'deletion_reason_display',
            'invoice_company', *COMPANY_FIELDS, 'documents', 'group_name',
        ]
        read_only_fields = [
            'id', 'course_name', 'exam_date', 'created_at', 'position', 'terms_accepted_at', 'is_deleted', 'deleted_at', 'deletion_reason', 'deletion_reason_display',
            'exam_rko', 'exam_zad1', 'exam_zad2',
        ]

    def validate_pesel(self, value):
        if value and (not value.isdigit() or len(value) != 11):
            raise serializers.ValidationError('PESEL musi składać się z 11 cyfr.')
        return value

    def validate_company_nip(self, value):
        return value.replace('-', '').replace(' ', '')

    def validate(self, data):
        course = data.get('course')
        if course and course.is_full:
            raise serializers.ValidationError(
                {'course': 'Brak wolnych miejsc na wybranym kursie.'}
            )
        merged = {f: data.get(f, getattr(self.instance, f, '')) for f in ['invoice_company', *COMPANY_FIELDS]}
        errors = company_errors(merged)
        if errors:
            raise serializers.ValidationError(errors)
        return data


class InstructorCourseSerializer(serializers.ModelSerializer):
    """Kurs w panelu prowadzącego — tylko do odczytu, bez danych organizacyjnych i finansowych."""
    course_type_display = serializers.CharField(source='get_course_type_display', read_only=True)

    class Meta:
        model  = Course
        fields = [
            'id', 'course_number', 'name', 'course_type', 'course_type_display', 'city',
            'course_days', 'start_date', 'end_date',
            'exam_date', 'exam_time', 'exam_location',
            'committee_chair', 'committee_member1', 'committee_member2',
            'my_committee_roles',
        ]
        read_only_fields = fields

    my_committee_roles = serializers.SerializerMethodField()

    def get_my_committee_roles(self, obj):
        return self.context['request'].user.instructor_profile.committee_roles(obj)


class InstructorEnrollmentSerializer(ExamScoreValidationMixin, serializers.ModelSerializer):
    """Uczestnik w panelu prowadzącego — dane kontaktowe i oceny.

    Prowadzący zmienia tylko oceny praktyczne swojej roli w komisji — pola przekazane w context['editable_fields'].
    """

    class Meta:
        model  = Enrollment
        fields = [
            'id', 'first_name', 'last_name', 'phone', 'email',
            'exam_rko', 'exam_zad1', 'exam_zad2', *PRACTICAL_FIELDS,
            'exam_theory_attempt1', 'exam_theory_attempt2', 'exam_theory_grade',
            'exam_committee_chair', 'exam_committee_member1', 'exam_committee_member2',
        ]
        read_only_fields = [f for f in fields if f not in PRACTICAL_FIELDS]

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        editable = self.context.get('editable_fields', [])
        for name in PRACTICAL_FIELDS:
            if name not in editable:
                self.fields[name].read_only = True


class PublicEnrollmentSerializer(EnrollmentSerializer):
    """Publiczny zapis na kurs — tylko pola z formularza. Płatność, oceny i soft-delete ustawia wyłącznie admin."""
    course = serializers.PrimaryKeyRelatedField(queryset=Course.objects.filter(is_active=True))
    terms_accepted = serializers.BooleanField(write_only=True, default=False)

    class Meta(EnrollmentSerializer.Meta):
        fields = [
            'id', 'course', 'terms_accepted',
            'first_name', 'last_name', 'pesel', 'birth_date',
            'email', 'phone',
            'zip_code', 'city', 'street', 'house_number', 'apartment_number',
            'cert_number', 'cert_date',
            'photo_consent',
            'invoice_company', *COMPANY_FIELDS,
        ]
        read_only_fields = ['id']

    def validate_terms_accepted(self, value):
        if not value:
            raise serializers.ValidationError(TERMS_REQUIRED_MSG)
        return value

    def create(self, validated_data):
        validated_data.pop('terms_accepted')
        validated_data['terms_accepted_at'] = timezone.now()
        return super().create(validated_data)


class AdminEnrollmentCreateSerializer(ExamScoreValidationMixin, serializers.ModelSerializer):
    course_name             = serializers.SerializerMethodField()
    exam_date               = serializers.SerializerMethodField()
    deletion_reason_display = serializers.SerializerMethodField()

    def get_course_name(self, obj):
        return obj.course.name if obj.course_id else None

    def get_exam_date(self, obj):
        return str(obj.course.exam_date) if obj.course_id and obj.course.exam_date else None

    def get_deletion_reason_display(self, obj):
        return obj.get_deletion_reason_display() if obj.deletion_reason else ''

    class Meta:
        model  = Enrollment
        fields = [
            'id', 'course', 'course_name', 'exam_date',
            'first_name', 'last_name', 'pesel', 'birth_date',
            'email', 'phone',
            'zip_code', 'city', 'street', 'house_number', 'apartment_number',
            'cert_number', 'cert_date',
            'photo_consent', 'payment_status', 'exam_rko', 'exam_zad1', 'exam_zad2',
            'exam_theory_attempt1', 'exam_theory_attempt2', 'exam_theory_grade',
            'exam_committee_chair', 'exam_committee_member1', 'exam_committee_member2',
            'certificate_visible', 'created_at',
            'is_deleted', 'deleted_at', 'deletion_reason', 'deletion_reason_display',
        ]
        read_only_fields = ['id', 'course_name', 'exam_date', 'created_at', 'is_deleted', 'deleted_at', 'deletion_reason', 'deletion_reason_display']
        extra_kwargs = {
            'first_name':   {'required': False, 'allow_blank': True, 'default': ''},
            'last_name':    {'required': False, 'allow_blank': True, 'default': ''},
            'zip_code':     {'required': False, 'allow_blank': True, 'default': ''},
            'city':         {'required': False, 'allow_blank': True, 'default': ''},
            'street':       {'required': False, 'allow_blank': True, 'default': ''},
            'house_number': {'required': False, 'allow_blank': True, 'default': ''},
        }

    def validate_pesel(self, value):
        if value and (not value.isdigit() or len(value) != 11):
            raise serializers.ValidationError('PESEL musi składać się z 11 cyfr.')
        return value

    def validate(self, data):
        course = data.get('course')
        if course and course.is_full:
            raise serializers.ValidationError({'course': 'Brak wolnych miejsc na wybranym kursie.'})
        return data


class MyEnrollmentSerializer(serializers.ModelSerializer):
    course_name         = serializers.SerializerMethodField()
    course_type         = serializers.SerializerMethodField()
    course_type_display = serializers.SerializerMethodField()
    start_date          = serializers.SerializerMethodField()
    end_date            = serializers.SerializerMethodField()
    exam_date           = serializers.SerializerMethodField()
    exam_location       = serializers.SerializerMethodField()
    course_city         = serializers.SerializerMethodField()
    price               = serializers.SerializerMethodField()
    course_days         = serializers.SerializerMethodField()

    def get_course_name(self, obj):
        return obj.course.name if obj.course else None

    def get_course_type(self, obj):
        return obj.course.course_type if obj.course else None

    def get_course_type_display(self, obj):
        return obj.course.get_course_type_display() if obj.course else None

    def get_start_date(self, obj):
        return str(obj.course.start_date) if obj.course and obj.course.start_date else None

    def get_end_date(self, obj):
        return str(obj.course.end_date) if obj.course and obj.course.end_date else None

    def get_exam_date(self, obj):
        return str(obj.course.exam_date) if obj.course and obj.course.exam_date else None

    def get_exam_location(self, obj):
        return obj.course.exam_location if obj.course else None

    def get_course_city(self, obj):
        return obj.course.city if obj.course else None

    def get_price(self, obj):
        return str(obj.course.price) if obj.course else None

    def get_course_days(self, obj):
        return obj.course.course_days if obj.course else []

    def get_whatsapp_link(self, obj):
        return obj.course.whatsapp_link if obj.course else ''

    is_group      = serializers.SerializerMethodField()

    def get_is_group(self, obj):
        return obj.group_id is not None

    whatsapp_link = serializers.SerializerMethodField()
    documents     = serializers.SerializerMethodField()

    def get_documents(self, obj):
        return documents_dict(obj)

    class Meta:
        model  = Enrollment
        fields = [
            'id', 'course', 'course_name', 'course_type', 'course_type_display',
            'course_city', 'start_date', 'end_date', 'exam_date', 'exam_location',
            'price', 'course_days', 'whatsapp_link',
            'first_name', 'last_name', 'payment_status', 'photo_consent', 'certificate_visible',
            'cert_number', 'cert_date', 'created_at', 'documents', 'is_group',
        ]
