/** Appointment lifecycle statuses (v1). */
const APPOINTMENT_STATUSES = Object.freeze([
  'SCHEDULED',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);

const TERMINAL_STATUSES = Object.freeze(['COMPLETED', 'CANCELLED', 'NO_SHOW']);

/** Allowed status transitions. */
const APPOINTMENT_STATUS_TRANSITIONS = Object.freeze({
  SCHEDULED: ['CONFIRMED', 'CANCELLED', 'NO_SHOW', 'IN_PROGRESS'],
  CONFIRMED: ['IN_PROGRESS', 'CANCELLED', 'NO_SHOW', 'SCHEDULED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: ['IN_PROGRESS'],
  CANCELLED: ['SCHEDULED'],
  NO_SHOW: [],
});

function canTransitionAppointmentStatus(from, to) {
  const current = String(from || '').toUpperCase();
  const next = String(to || '').toUpperCase();
  if (current === next) return true;
  const allowed = APPOINTMENT_STATUS_TRANSITIONS[current];
  return Array.isArray(allowed) && allowed.includes(next);
}

module.exports = {
  APPOINTMENT_STATUSES,
  TERMINAL_STATUSES,
  APPOINTMENT_STATUS_TRANSITIONS,
  canTransitionAppointmentStatus,
};
