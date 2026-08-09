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
const { protect } = require('../middleware/authMiddleware');
const { requireCompany, requireCompanyRole } = require('../middleware/companyContext');
const { STAFF_ROLES, COMPANY_ROLES } = require('../constants/companyRoles');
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

// All company roles can list/view (scoped in controller).
router.get('/', requireCompanyRole(...COMPANY_ROLES), listVisits);
router.get(
  '/:id',
  requireCompanyRole(...COMPANY_ROLES),
  validate(paramObjectId('id', 'Visit id')),
  getVisit
);

router.post('/', requireCompanyRole(...STAFF_ROLES), validate(createVisitBody), createVisit);
router.patch(
  '/:id',
  requireCompanyRole(...STAFF_ROLES),
  validate(updateVisitBody),
  updateVisit
);
router.delete(
  '/:id',
  requireCompanyRole(...STAFF_ROLES),
  validate(paramObjectId('id', 'Visit id')),
  deleteVisit
);

router.post(
  '/:id/check-in',
  requireCompanyRole(...STAFF_ROLES, 'MAID'),
  validate(checkInVisitBody),
  checkInVisit
);
router.post(
  '/:id/check-out',
  requireCompanyRole(...STAFF_ROLES, 'MAID'),
  validate(checkOutVisitBody),
  checkOutVisit
);
router.post(
  '/:id/cancel',
  requireCompanyRole(...STAFF_ROLES),
  validate(cancelVisitBody),
  cancelVisit
);

module.exports = router;
