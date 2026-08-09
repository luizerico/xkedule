/** Membership roles for company-scoped (tenant) operations. */
const COMPANY_ROLES = Object.freeze(['OWNER', 'STAFF', 'MAID', 'CLIENT']);

/** Roles that manage company master data (maids, clients, localities, rates). */
const STAFF_ROLES = Object.freeze(['OWNER', 'STAFF']);

const COMPANY_STATUSES = Object.freeze(['ACTIVE', 'SUSPENDED']);

module.exports = {
  COMPANY_ROLES,
  STAFF_ROLES,
  COMPANY_STATUSES,
};
