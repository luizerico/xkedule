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
router.use(requireCompanyRole(...STAFF_ROLES));

router.get('/', listLocalities);
router.post('/', validate(createLocalityBody), createLocality);
router.get('/:id', validate(paramObjectId('id', 'Locality id')), getLocality);
router.patch('/:id', validate(updateLocalityBody), updateLocality);
router.delete('/:id', validate(paramObjectId('id', 'Locality id')), deleteLocality);

module.exports = router;
