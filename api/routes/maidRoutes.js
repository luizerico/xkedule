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
const { protect } = require('../middleware/authMiddleware');
const { requireCompany, requireCompanyRole } = require('../middleware/companyContext');
const { STAFF_ROLES } = require('../constants/companyRoles');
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
router.use(requireCompanyRole(...STAFF_ROLES));

router.get('/', listMaids);
router.post('/', validate(createMaidBody), createMaid);
router.get('/:id', validate(paramObjectId('id', 'Maid id')), getMaid);
router.patch('/:id', validate(updateMaidBody), updateMaid);
router.delete('/:id', validate(paramObjectId('id', 'Maid id')), deleteMaid);

router.get('/:id/rates', validate(paramObjectId('id', 'Maid id')), listRates);
router.post('/:id/rates', validate(createRateBody), createRate);
router.patch('/:id/rates/:rateId', validate(updateRateBody), updateRate);
router.delete(
  '/:id/rates/:rateId',
  validate(paramObjectId('id', 'Maid id')),
  validate(paramObjectId('rateId', 'Rate id')),
  deleteRate
);

module.exports = router;
