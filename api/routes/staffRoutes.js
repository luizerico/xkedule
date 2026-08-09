const express = require('express');
const router = express.Router();
const {
  listStaff,
  getStaff,
  createStaff,
  updateStaff,
  deleteStaff,
} = require('../controllers/staffController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');
const { validate } = require('../middleware/validate');
const {
  createStaffBody,
  updateStaffBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

// Anyone with company context can list/view staff (controller/company scope enforces isolation).
router.get('/', listStaff);
router.get('/:id', validate(paramObjectId('id', 'Staff id')), getStaff);

router.post('/', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(createStaffBody), createStaff);
router.patch('/:id', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(updateStaffBody), updateStaff);
router.delete(
  '/:id',
  authorize('COMPANY:MANAGE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Staff id')),
  deleteStaff
);

module.exports = router;
