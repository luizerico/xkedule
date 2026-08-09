const Company = require('../models/Company');
const Staff = require('../models/assets/Staff');
const Maid = require('../models/assets/Maid');
const Client = require('../models/assets/Client');
const { userIsAdminGroupMember, userHasPermission } = require('../services/rbacService');
const { sendError, ERROR_CODES } = require('../utils/httpErrors');

/**
 * Resolve company context from linked Staff / Maid / Client assets.
 * Preference order: Staff → Maid → Client.
 * @returns {Promise<{ company: object, profileKind: string, profile: object }|null>}
 */
async function resolveUserCompanyContext(userId) {
  if (!userId) return null;

  const [staff, maid, client] = await Promise.all([
    Staff.findOne({ userId, active: true }).lean(),
    Maid.findOne({ userId, active: true }).lean(),
    Client.findOne({ userId, active: true }).lean(),
  ]);

  const linked = staff
    ? { profileKind: 'STAFF', profile: staff, companyId: staff.companyId }
    : maid
      ? { profileKind: 'MAID', profile: maid, companyId: maid.companyId }
      : client
        ? { profileKind: 'CLIENT', profile: client, companyId: client.companyId }
        : null;

  if (!linked) return null;

  const company = await Company.findById(linked.companyId).lean();
  if (!company) return null;

  return { company, profileKind: linked.profileKind, profile: linked.profile };
}

/**
 * Attach company context when the user has a linked profile.
 * Does not fail if none (platform admin may not).
 */
async function attachCompanyContext(req, _res, next) {
  try {
    if (!req.user) {
      return next();
    }
    const resolved = await resolveUserCompanyContext(req.user._id);
    if (resolved) {
      req.company = resolved.company;
      req.companyId = resolved.company._id;
      req.profileKind = resolved.profileKind;
      req.companyProfile = resolved.profile;
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

function readCompanyOverrideId(req) {
  return (
    (typeof req.headers['x-company-id'] === 'string' && req.headers['x-company-id'].trim()) ||
    (typeof req.query.companyId === 'string' && req.query.companyId.trim()) ||
    (typeof req.body?.companyId === 'string' && req.body.companyId.trim()) ||
    null
  );
}

/**
 * Require company context from a linked profile, or admin/permission override.
 */
function requireCompany(options = {}) {
  const { allowAdminOverride = false } = options;

  return async (req, res, next) => {
    try {
      if (!req.user) {
        return sendError(res, 401, 'Authentication required.', ERROR_CODES.NO_TOKEN);
      }

      if (!req.company) {
        const resolved = await resolveUserCompanyContext(req.user._id);
        if (resolved) {
          req.company = resolved.company;
          req.companyId = resolved.company._id;
          req.profileKind = resolved.profileKind;
          req.companyProfile = resolved.profile;
        }
      }

      if (req.company) {
        if (req.company.status === 'SUSPENDED' && !allowAdminOverride) {
          const isAdmin = await userIsAdminGroupMember(req.user);
          if (!isAdmin) {
            return sendError(res, 403, 'Company account is suspended.', {
              code: 'COMPANY_SUSPENDED',
            });
          }
        }
        return next();
      }

      const isAdmin = await userIsAdminGroupMember(req.user);
      if (allowAdminOverride && isAdmin) {
        const overrideId = readCompanyOverrideId(req);
        if (overrideId) {
          const company = await Company.findById(overrideId).lean();
          if (!company) {
            return sendError(res, 404, 'Company not found.', ERROR_CODES.NOT_FOUND);
          }
          req.company = company;
          req.companyId = company._id;
          req.profileKind = null;
          req.companyProfile = null;
          req.isPlatformAdmin = true;
          return next();
        }
      }

      // Users with company-level permissions but no linked profile can pass companyId.
      const overrideId = readCompanyOverrideId(req);
      if (overrideId) {
        const canView = await userHasPermission(req.user, 'COMPANY:VIEW', {
          resourceId: overrideId,
          allowAnyInstance: true,
        });
        const canManage = await userHasPermission(req.user, 'COMPANY:MANAGE', {
          resourceId: overrideId,
          allowAnyInstance: true,
        });
        if (canView || canManage || isAdmin) {
          const company = await Company.findById(overrideId).lean();
          if (!company) {
            return sendError(res, 404, 'Company not found.', ERROR_CODES.NOT_FOUND);
          }
          req.company = company;
          req.companyId = company._id;
          req.profileKind = null;
          req.companyProfile = null;
          if (isAdmin) req.isPlatformAdmin = true;
          return next();
        }
      }

      return sendError(res, 403, 'No company context for this account.', {
        code: 'NO_COMPANY',
      });
    } catch (error) {
      console.error('requireCompany error:', error.message);
      return sendError(res, 500, 'Failed to resolve company context.', ERROR_CODES.INTERNAL);
    }
  };
}

/**
 * Ensure a document's companyId matches the request company context.
 */
function assertSameCompany(docCompanyId, reqCompanyId) {
  return String(docCompanyId) === String(reqCompanyId);
}

function isStaffProfile(req) {
  return req.isPlatformAdmin || req.profileKind === 'STAFF';
}

function isMaidProfile(req) {
  return req.profileKind === 'MAID';
}

function isClientProfile(req) {
  return req.profileKind === 'CLIENT';
}

module.exports = {
  resolveUserCompanyContext,
  attachCompanyContext,
  requireCompany,
  assertSameCompany,
  isStaffProfile,
  isMaidProfile,
  isClientProfile,
};
