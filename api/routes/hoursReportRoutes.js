const express = require('express');
const router = express.Router();
const { getHoursReport } = require('../controllers/hoursReportController');
const { protect } = require('../middleware/authMiddleware');
const { requireCompany, requireCompanyRole } = require('../middleware/companyContext');
const { STAFF_ROLES } = require('../constants/companyRoles');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));
router.get('/', requireCompanyRole(...STAFF_ROLES), getHoursReport);

module.exports = router;
