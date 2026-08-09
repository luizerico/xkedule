const Membership = require('../models/Membership');
const Company = require('../models/Company');
const { userIsAdminGroupMember } = require('../services/rbacService');
const { sendError, ERROR_CODES } = require('../utils/httpErrors');

/**
 * Load the user's single active membership + company (v1: one company per user).
 * @returns {Promise<{ membership: object, company: object }|null>}
 */
async function resolveUserMembership(userId) {
  const membership = await Membership.findOne({ userId }).lean();
  if (!membership) return null;

  const company = await Company.findById(membership.companyId).lean();
  if (!company) return null;

  return { membership, company };
}

/**
 * Attach company context from Membership when present.
 * Does not fail if the user has no membership (platform admin may not).
 */
async function attachCompanyContext(req, _res, next) {
  try {
    if (!req.user) {
      return next();
    }
    const resolved = await resolveUserMembership(req.user._id);
    if (resolved) {
      req.membership = resolved.membership;
      req.company = resolved.company;
      req.companyId = resolved.company._id;
      req.companyRole = resolved.membership.role;
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

/**
 * Require an active company membership. Platform admins can pass with
 * `?companyId=` or `X-Company-Id` when acting across tenants (oversight only).
 */
function requireCompany(options = {}) {
  const { allowAdminOverride = false } = options;

  return async (req, res, next) => {
    try {
      if (!req.user) {
        return sendError(res, 401, 'Authentication required.', ERROR_CODES.NO_TOKEN);
      }

      if (!req.membership) {
        const resolved = await resolveUserMembership(req.user._id);
        if (resolved) {
          req.membership = resolved.membership;
          req.company = resolved.company;
          req.companyId = resolved.company._id;
          req.companyRole = resolved.membership.role;
        }
      }

      if (req.membership && req.company) {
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

      if (allowAdminOverride) {
        const isAdmin = await userIsAdminGroupMember(req.user);
        if (isAdmin) {
          const overrideId =
            (typeof req.headers['x-company-id'] === 'string' && req.headers['x-company-id'].trim()) ||
            (typeof req.query.companyId === 'string' && req.query.companyId.trim()) ||
            (typeof req.body?.companyId === 'string' && req.body.companyId.trim()) ||
            null;

          if (overrideId) {
            const company = await Company.findById(overrideId).lean();
            if (!company) {
              return sendError(res, 404, 'Company not found.', ERROR_CODES.NOT_FOUND);
            }
            req.company = company;
            req.companyId = company._id;
            req.companyRole = null;
            req.isPlatformAdmin = true;
            return next();
          }
        }
      }

      return sendError(res, 403, 'No company membership for this account.', {
        code: 'NO_COMPANY',
      });
    } catch (error) {
      console.error('requireCompany error:', error.message);
      return sendError(res, 500, 'Failed to resolve company context.', ERROR_CODES.INTERNAL);
    }
  };
}

/**
 * Require membership role to be one of the allowed roles.
 * Platform admin override (req.isPlatformAdmin) bypasses role checks.
 */
function requireCompanyRole(...roles) {
  const allowed = roles.flat().map((r) => String(r).toUpperCase());

  return async (req, res, next) => {
    try {
      if (req.isPlatformAdmin) {
        return next();
      }

      if (!req.companyRole) {
        return sendError(res, 403, 'Company role required.', { code: 'FORBIDDEN' });
      }

      if (!allowed.includes(String(req.companyRole).toUpperCase())) {
        return sendError(res, 403, `Forbidden: requires company role ${allowed.join(' or ')}.`, {
          code: 'FORBIDDEN',
          details: { role: req.companyRole, required: allowed },
        });
      }

      return next();
    } catch (error) {
      console.error('requireCompanyRole error:', error.message);
      return sendError(res, 403, 'Forbidden: insufficient company role.', { code: 'FORBIDDEN' });
    }
  };
}

/**
 * Ensure a document's companyId matches the request company context.
 */
function assertSameCompany(docCompanyId, reqCompanyId) {
  return String(docCompanyId) === String(reqCompanyId);
}

module.exports = {
  resolveUserMembership,
  attachCompanyContext,
  requireCompany,
  requireCompanyRole,
  assertSameCompany,
};
