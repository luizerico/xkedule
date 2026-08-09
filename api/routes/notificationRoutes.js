const express = require('express');
const router = express.Router();
const {
  listNotifications,
  unreadCount,
  markRead,
  markAllRead,
} = require('../controllers/notificationController');
const { protect } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');
const { validate } = require('../middleware/validate');
const { paramObjectId } = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

router.get('/', listNotifications);
router.get('/unread-count', unreadCount);
router.post('/read-all', markAllRead);
router.patch('/:id/read', validate(paramObjectId('id', 'Notification id')), markRead);

module.exports = router;
