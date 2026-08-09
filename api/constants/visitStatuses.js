/** Visit lifecycle statuses (v1). */
const VISIT_STATUSES = Object.freeze([
  'SCHEDULED',
  'CONFIRMED',
  'IN_PROGRESS',
  'COMPLETED',
  'CANCELLED',
  'NO_SHOW',
]);

const TERMINAL_STATUSES = Object.freeze(['COMPLETED', 'CANCELLED', 'NO_SHOW']);

/** Allowed status transitions. */
const VISIT_STATUS_TRANSITIONS = Object.freeze({
  SCHEDULED: ['CONFIRMED', 'CANCELLED', 'NO_SHOW', 'IN_PROGRESS'],
  CONFIRMED: ['IN_PROGRESS', 'CANCELLED', 'NO_SHOW', 'SCHEDULED'],
  IN_PROGRESS: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
});

function canTransitionVisitStatus(from, to) {
  const current = String(from || '').toUpperCase();
  const next = String(to || '').toUpperCase();
  if (current === next) return true;
  const allowed = VISIT_STATUS_TRANSITIONS[current];
  return Array.isArray(allowed) && allowed.includes(next);
}

module.exports = {
  VISIT_STATUSES,
  TERMINAL_STATUSES,
  VISIT_STATUS_TRANSITIONS,
  canTransitionVisitStatus,
};
