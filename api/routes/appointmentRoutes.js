const express = require('express');
const router = express.Router();
const {
  listAppointments,
  getAppointment,
  createAppointment,
  updateAppointment,
  checkInAppointment,
  checkOutAppointment,
  updateActualTimes,
  markMaidNoShow,
  cancelAppointment,
  deleteAppointment,
} = require('../controllers/appointmentController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');
const { validate } = require('../middleware/validate');
const {
  createAppointmentBody,
  updateAppointmentBody,
  checkInAppointmentBody,
  checkOutAppointmentBody,
  updateActualTimesBody,
  markMaidNoShowBody,
  cancelAppointmentBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

// Company context scopes visibility (staff see all; maid/client see own) — controller enforces it.
router.get('/', listAppointments);
router.get('/:id', validate(paramObjectId('id', 'Appointment id')), getAppointment);

router.post(
  '/',
  authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }),
  validate(createAppointmentBody),
  createAppointment
);
router.patch(
  '/:id',
  authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }),
  validate(updateAppointmentBody),
  updateAppointment
);
router.delete(
  '/:id',
  authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Appointment id')),
  deleteAppointment
);

// Check-in/out are allowed for staff, or the assigned maid — controller checks access.
router.post('/:id/check-in', validate(checkInAppointmentBody), checkInAppointment);
router.post('/:id/check-out', validate(checkOutAppointmentBody), checkOutAppointment);
router.patch('/:id/actual-times', validate(updateActualTimesBody), updateActualTimes);
router.post('/:id/maid-no-show', validate(markMaidNoShowBody), markMaidNoShow);
router.post(
  '/:id/cancel',
  authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }),
  validate(cancelAppointmentBody),
  cancelAppointment
);

module.exports = router;
