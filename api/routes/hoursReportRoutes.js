const express = require('express');
const router = express.Router();
const { getHoursReport } = require('../controllers/hoursReportController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));
router.get('/', authorize('COMPANY:REPORT', { allowAnyInstance: true }), getHoursReport);

module.exports = router;
