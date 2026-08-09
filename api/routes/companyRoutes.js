const express = require('express');
const router = express.Router();
const {
  createCompany,
  listCompanies,
  getCompany,
  updateCompany,
  listMembers,
  addMember,
  removeMember,
} = require('../controllers/companyController');
const { protect } = require('../middleware/authMiddleware');
const { validate } = require('../middleware/validate');
const {
  createCompanyBody,
  updateCompanyBody,
  addCompanyMemberBody,
  paramObjectId,
} = require('../validation/schemas');

router.use(protect);

router.get('/', listCompanies);
router.post('/', validate(createCompanyBody), createCompany);
router.get('/:id', validate(paramObjectId('id', 'Company id')), getCompany);
router.patch('/:id', validate(updateCompanyBody), updateCompany);
router.get('/:id/members', validate(paramObjectId('id', 'Company id')), listMembers);
router.post('/:id/members', validate(addCompanyMemberBody), addMember);
router.delete(
  '/:id/members/:membershipId',
  validate(paramObjectId('id', 'Company id')),
  validate(paramObjectId('membershipId', 'Membership id')),
  removeMember
);

module.exports = router;
