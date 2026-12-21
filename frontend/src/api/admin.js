import adminAxios from './adminAxios'

export const adminFetchCourses = () =>
  adminAxios.get('/api/courses/admin/').then(r => r.data)

export const adminCreateCourse = (data) =>
  adminAxios.post('/api/courses/admin/create/', data)

export const adminFetchCourse = (id) =>
  adminAxios.get(`/api/courses/admin/${id}/`).then(r => r.data)

export const adminUpdateCourse = (id, data) =>
  adminAxios.patch(`/api/courses/admin/${id}/`, data)

export const adminDeleteCourse = (id) =>
  adminAxios.delete(`/api/courses/admin/${id}/`)

export const adminFetchEnrollments = (courseId) => {
  const params = courseId ? `?course=${courseId}` : ''
  return adminAxios.get(`/api/courses/enrollments/list/${params}`).then(r => r.data)
}

export const adminFetchUnassignedEnrollments = () =>
  adminAxios.get('/api/courses/enrollments/list/?unassigned=1').then(r => r.data)

export const adminCreateEnrollment = (data) =>
  adminAxios.post('/api/courses/enrollments/admin-create/', data)

export const adminReorderEnrollments = (courseId, order) =>
  adminAxios.post(`/api/courses/admin/${courseId}/enrollments/reorder/`, { order }).then(r => r.data)

export const adminDeleteEnrollment = (id) =>
  adminAxios.delete(`/api/courses/enrollments/${id}/`)

export const adminUpdateEnrollment = (id, data) =>
  adminAxios.patch(`/api/courses/enrollments/${id}/`, data)

export const adminAnonymizeEnrollment = (id) =>
  adminAxios.post(`/api/courses/enrollments/${id}/anonymize/`, {})

export const adminSoftDeleteEnrollment = (id, reason = '') =>
  adminAxios.post(`/api/courses/enrollments/${id}/remove/`, { reason })

export const adminFetchDeletedEnrollments = () =>
  adminAxios.get('/api/courses/enrollments/list/?deleted=1').then(r => r.data)

export const adminRestoreEnrollment = (id) =>
  adminAxios.post(`/api/courses/enrollments/${id}/restore/`, {})

export const adminFetchInstructors = () =>
  adminAxios.get('/api/courses/instructors/').then(r => r.data)

export const adminCreateInstructor = (data) =>
  adminAxios.post('/api/courses/instructors/', data)

export const adminUpdateInstructor = (id, data) =>
  adminAxios.patch(`/api/courses/instructors/${id}/`, data)

export const adminDeleteInstructor = (id) =>
  adminAxios.delete(`/api/courses/instructors/${id}/`)

export const adminInviteInstructor = (id) =>
  adminAxios.post(`/api/courses/instructors/${id}/invite/`).then(r => r.data)

export const adminSendPasswordReset = (enrollmentId) =>
  adminAxios.post('/api/users/admin/send-access-email/', { enrollment_id: enrollmentId })

export const adminGenerateResetLink = (enrollmentId) =>
  adminAxios.post('/api/users/admin/generate-reset-link/', { enrollment_id: enrollmentId })

export const adminSendEmail = (enrollmentIds, subject, body, attachments = []) => {
  const form = new FormData()
  enrollmentIds.forEach(id => form.append('enrollment_ids', id))
  form.append('subject', subject)
  form.append('body', body)
  attachments.forEach(file => form.append('attachments', file))
  return adminAxios.post('/api/courses/enrollments/send-email/', form)
}

export const adminSendSms = (enrollmentIds, message) =>
  adminAxios.post('/api/courses/enrollments/send-sms/', { enrollment_ids: enrollmentIds, message })

export const adminDownloadDocument = async (courseId, filename, docName) => {
  const response = await adminAxios.get(`/api/documents/courses/${courseId}/${filename}/`, {
    responseType: 'blob',
  })
  const url = window.URL.createObjectURL(new Blob([response.data]))
  const a = document.createElement('a')
  a.href = url
  a.download = `${docName}_kurs_${courseId}.docx`
  a.click()
  window.URL.revokeObjectURL(url)
}

export const adminDownloadDocumentPdf = async (courseId, filename, docName) => {
  const response = await adminAxios.get(`/api/documents/courses/${courseId}/pdf/${filename}/`, {
    responseType: 'blob',
  })
  const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${docName}_kurs_${courseId}.pdf`
  a.click()
  window.URL.revokeObjectURL(url)
}

export const adminDownloadCertificate = async (enrollmentId, lastName, firstName) => {
  const response = await adminAxios.get(`/api/documents/enrollments/${enrollmentId}/certyfikat/`, {
    responseType: 'blob',
  })
  const url = window.URL.createObjectURL(new Blob([response.data]))
  const a = document.createElement('a')
  a.href = url
  a.download = `certyfikat_${lastName}_${firstName}.docx`
  a.click()
  window.URL.revokeObjectURL(url)
}

export const adminDownloadXlsx = async (courseId, filename, docName) => {
  const response = await adminAxios.get(`/api/documents/courses/${courseId}/xlsx/${filename}/`, {
    responseType: 'blob',
  })
  const url = window.URL.createObjectURL(new Blob([response.data]))
  const a = document.createElement('a')
  a.href = url
  a.download = `${docName}_kurs_${courseId}.xlsx`
  a.click()
  window.URL.revokeObjectURL(url)
}

export const adminDownloadAttendanceXlsx = async (courseId, filename, docName) => {
  const response = await adminAxios.get(`/api/documents/courses/${courseId}/xlsx-per-enrollment/${filename}/`, {
    responseType: 'blob',
  })
  const url = window.URL.createObjectURL(new Blob([response.data]))
  const a = document.createElement('a')
  a.href = url
  a.download = `${docName}_kurs_${courseId}.xlsx`
  a.click()
  window.URL.revokeObjectURL(url)
}

export const adminDownloadCertificatesZip = async (courseId) => {
  const response = await adminAxios.get(`/api/documents/courses/${courseId}/certyfikaty-zip/`, {
    responseType: 'blob',
  })
  const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/zip' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `certyfikaty_kurs_${courseId}.zip`
  a.click()
  window.URL.revokeObjectURL(url)
}

export const adminDownloadZaliczeniaZip = async (courseId, docName) => {
  const response = await adminAxios.get(`/api/documents/courses/${courseId}/zaliczenia-zip/${docName}/`, {
    responseType: 'blob',
  })
  const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/zip' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `zaliczenia_kurs_${courseId}.zip`
  a.click()
  window.URL.revokeObjectURL(url)
}

// ─── Płatności i faktury ──────────────────────────────────────────────
// Grupy zorganizowane (kody dla firm)
export const adminFetchGroups = (courseId) =>
  adminAxios.get(`/api/courses/admin/${courseId}/groups/`).then(r => r.data)

export const adminCreateGroup = (courseId, name) =>
  adminAxios.post(`/api/courses/admin/${courseId}/groups/`, { name }).then(r => r.data)

export const adminUpdateGroup = (id, data) =>
  adminAxios.patch(`/api/courses/groups/${id}/`, data).then(r => r.data)

export const adminDeleteGroup = (id) =>
  adminAxios.delete(`/api/courses/groups/${id}/`)

export const adminLeaveGroup = (enrollmentId) =>
  adminAxios.post(`/api/courses/enrollments/${enrollmentId}/leave-group/`)

export const adminFetchCoursePayments = (courseId) =>
  adminAxios.get(`/api/courses/admin/${courseId}/payments/`).then(r => r.data)

export const adminMarkPaid = (enrollmentId, method) =>
  adminAxios.post(`/api/courses/enrollments/${enrollmentId}/mark-paid/`, { method }).then(r => r.data)

export const adminMarkPaymentRefunded = (paymentId) =>
  adminAxios.post(`/api/courses/payments/${paymentId}/refunded/`).then(r => r.data)

export const adminIssueProforma = (enrollmentId) =>
  adminAxios.post(`/api/courses/enrollments/${enrollmentId}/proforma/`).then(r => r.data)

export const adminRetryInvoice = (invoiceId) =>
  adminAxios.post(`/api/courses/invoices/${invoiceId}/retry/`).then(r => r.data)

export const adminDownloadInvoicePdf = async (invoice) => {
  const response = await adminAxios.get(`/api/courses/invoices/${invoice.id}/pdf/`, { responseType: 'blob' })
  const url = window.URL.createObjectURL(new Blob([response.data], { type: 'application/pdf' }))
  const a = document.createElement('a')
  a.href = url
  a.download = `${(invoice.number || 'dokument').replaceAll('/', '-')}.pdf`
  a.click()
  window.URL.revokeObjectURL(url)
}

// ─── Powiadomienia przypominające (recertyfikacja) ─────────────────

export const adminFetchRecertReminders = () =>
  adminAxios.get('/api/notifications/recert-reminders/').then(r => r.data)

export const adminCreateTestReminder = (data) =>
  adminAxios.post('/api/notifications/recert-reminders/tests/', data).then(r => r.data)

export const adminSendTestReminderNow = (id) =>
  adminAxios.post(`/api/notifications/recert-reminders/tests/${id}/send/`, {}).then(r => r.data)

export const adminDeleteTestReminder = (id) =>
  adminAxios.delete(`/api/notifications/recert-reminders/tests/${id}/`)

// Skan pieczątki prowadzącego (na certyfikaty)
// kind: 'stamp' (prowadzący / komisja) albo 'director' (kierownik podmiotu)
const stampUrl = (id, kind) => `/api/courses/instructors/${id}/stamp/${kind === 'director' ? '?kind=director' : ''}`

export const adminUploadStamp = (id, file, kind = 'stamp') => {
  const data = new FormData()
  data.append('file', file)
  return adminAxios.post(stampUrl(id, kind), data).then(r => r.data)
}

export const adminDeleteStamp = (id, kind = 'stamp') =>
  adminAxios.delete(stampUrl(id, kind)).then(r => r.data)

export const adminFetchStamp = (id, kind = 'stamp') =>
  adminAxios.get(stampUrl(id, kind), { responseType: 'blob' }).then(r => r.data)
