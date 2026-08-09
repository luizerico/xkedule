const express = require('express');
const router = express.Router();
const {
  listClients,
  getClient,
  createClient,
  updateClient,
  deleteClient,
} = require('../controllers/clientController');
const { protect } = require('../middleware/authMiddleware');
const { requireCompany, requireCompanyRole } = require('../middleware/companyContext');
const { STAFF_ROLES } = require('../constants/companyRoles');
const { validate } = require('../middleware/validate');
const {
  createClientBody,
  updateClientBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);
router.use(requireCompany({ allowAdminOverride: true }));
router.use(requireCompanyRole(...STAFF_ROLES));

router.get('/', listClients);
router.post('/', validate(createClientBody), createClient);
router.get('/:id', validate(paramObjectId('id', 'Client id')), getClient);
router.patch('/:id', validate(updateClientBody), updateClient);
router.delete('/:id', validate(paramObjectId('id', 'Client id')), deleteClient);

module.exports = router;
