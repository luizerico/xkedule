const express = require('express');
const router = express.Router();
const {
  listVisits,
  getVisit,
  createVisit,
  updateVisit,
  checkInVisit,
  checkOutVisit,
  cancelVisit,
  deleteVisit,
} = require('../controllers/visitController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');
const { validate } = require('../middleware/validate');
const {
  createVisitBody,
  updateVisitBody,
  checkInVisitBody,
  checkOutVisitBody,
  cancelVisitBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

// Company context scopes visibility (staff see all; maid/client see own) — controller enforces it.
router.get('/', listVisits);
router.get('/:id', validate(paramObjectId('id', 'Visit id')), getVisit);

router.post('/', authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }), validate(createVisitBody), createVisit);
router.patch('/:id', authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }), validate(updateVisitBody), updateVisit);
router.delete(
  '/:id',
  authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Visit id')),
  deleteVisit
);

// Check-in/out are allowed for staff, or the assigned maid — controller checks access.
router.post('/:id/check-in', validate(checkInVisitBody), checkInVisit);
router.post('/:id/check-out', validate(checkOutVisitBody), checkOutVisit);
router.post(
  '/:id/cancel',
  authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }),
  validate(cancelVisitBody),
  cancelVisit
);

module.exports = router;
