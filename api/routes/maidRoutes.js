const express = require('express');
const router = express.Router();
const {
  listMaids,
  getMaid,
  createMaid,
  updateMaid,
  deleteMaid,
  listRates,
  createRate,
  updateRate,
  deleteRate,
} = require('../controllers/maidController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');
const { validate } = require('../middleware/validate');
const {
  createMaidBody,
  updateMaidBody,
  createRateBody,
  updateRateBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

// Anyone with company context can list/view maids (controller/company scope enforces isolation).
router.get('/', listMaids);
router.get('/:id', validate(paramObjectId('id', 'Maid id')), getMaid);

router.post('/', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(createMaidBody), createMaid);
router.patch('/:id', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(updateMaidBody), updateMaid);
router.delete(
  '/:id',
  authorize('COMPANY:MANAGE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Maid id')),
  deleteMaid
);

router.get('/:id/rates', validate(paramObjectId('id', 'Maid id')), listRates);
router.post('/:id/rates', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(createRateBody), createRate);
router.patch(
  '/:id/rates/:rateId',
  authorize('COMPANY:MANAGE', { allowAnyInstance: true }),
  validate(updateRateBody),
  updateRate
);
router.delete(
  '/:id/rates/:rateId',
  authorize('COMPANY:MANAGE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Maid id')),
  validate(paramObjectId('rateId', 'Rate id')),
  deleteRate
);

module.exports = router;
