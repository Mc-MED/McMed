// Etykieta i kolor statusu płatności zapisu na listach w panelu admina.
// Uczestnik grupy zorganizowanej sam nie płaci, więc zamiast „Brak” widać „Grupa”.
export function paymentStatus(enrollment) {
  if (enrollment.payment_status === 'paid')    return { label: 'Opłacony', cls: 'bg-emerald-50 text-emerald-700' }
  if (enrollment.payment_status === 'deposit') return { label: 'Zaliczka', cls: 'bg-yellow-50 text-yellow-700' }
  if (enrollment.group_name)                   return { label: 'Grupa', cls: 'bg-blue-50 text-blue-700' }
  return { label: 'Brak', cls: 'bg-orange-50 text-orange-600' }
}
