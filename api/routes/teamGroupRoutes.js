const express = require('express');
const router = express.Router();
const {
  listTeamGroups,
  createTeamGroup,
  updateTeamGroup,
  deleteTeamGroup,
} = require('../controllers/appointmentController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');
const { validate } = require('../middleware/validate');
const { paramObjectId } = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

router.get('/', listTeamGroups);
router.post('/', authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }), createTeamGroup);
router.put(
  '/:id',
  authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Team group id')),
  updateTeamGroup
);
router.delete(
  '/:id',
  authorize('COMPANY:SCHEDULE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Team group id')),
  deleteTeamGroup
);

module.exports = router;
