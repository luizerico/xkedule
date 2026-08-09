const express = require('express');
const router = express.Router();
const {
  listLocalities,
  getLocality,
  createLocality,
  updateLocality,
  deleteLocality,
} = require('../controllers/localityController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');
const { validate } = require('../middleware/validate');
const {
  createLocalityBody,
  updateLocalityBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

// Anyone with company context can list/view (controller scopes clients to their own localities).
router.get('/', listLocalities);
router.get('/:id', validate(paramObjectId('id', 'Locality id')), getLocality);

router.post('/', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(createLocalityBody), createLocality);
router.patch('/:id', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(updateLocalityBody), updateLocality);
router.delete(
  '/:id',
  authorize('COMPANY:MANAGE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Locality id')),
  deleteLocality
);

module.exports = router;
