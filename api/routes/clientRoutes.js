const express = require('express');
const router = express.Router();
const {
  listClients,
  getClient,
  createClient,
  updateClient,
  deleteClient,
} = require('../controllers/clientController');
const { protect, authorize } = require('../middleware/authMiddleware');
const { requireCompany } = require('../middleware/companyContext');
const { validate } = require('../middleware/validate');
const {
  createClientBody,
  updateClientBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));

// Anyone with company context can list/view clients (controller/company scope enforces isolation).
router.get('/', listClients);
router.get('/:id', validate(paramObjectId('id', 'Client id')), getClient);

router.post('/', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(createClientBody), createClient);
router.patch('/:id', authorize('COMPANY:MANAGE', { allowAnyInstance: true }), validate(updateClientBody), updateClient);
router.delete(
  '/:id',
  authorize('COMPANY:MANAGE', { allowAnyInstance: true }),
  validate(paramObjectId('id', 'Client id')),
  deleteClient
);

module.exports = router;
