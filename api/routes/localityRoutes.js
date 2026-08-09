const express = require('express');
const router = express.Router();
const {
  listLocalities,
  getLocality,
  createLocality,
  updateLocality,
  deleteLocality,
} = require('../controllers/localityController');
const { protect } = require('../middleware/authMiddleware');
const { requireCompany, requireCompanyRole } = require('../middleware/companyContext');
const { STAFF_ROLES } = require('../constants/companyRoles');
const { validate } = require('../middleware/validate');
const {
  createLocalityBody,
  updateLocalityBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

// Staff manage all; clients may list/view their own localities (scoped in controller).
router.get('/', requireCompanyRole(...STAFF_ROLES, 'CLIENT'), listLocalities);
router.get(
  '/:id',
  requireCompanyRole(...STAFF_ROLES, 'CLIENT'),
  validate(paramObjectId('id', 'Locality id')),
  getLocality
);

router.post('/', requireCompanyRole(...STAFF_ROLES), validate(createLocalityBody), createLocality);
router.patch(
  '/:id',
  requireCompanyRole(...STAFF_ROLES),
  validate(updateLocalityBody),
  updateLocality
);
router.delete(
  '/:id',
  requireCompanyRole(...STAFF_ROLES),
  validate(paramObjectId('id', 'Locality id')),
  deleteLocality
);

module.exports = router;
