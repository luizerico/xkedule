const Company = require('../models/Company');
const Staff = require('../models/assets/Staff');
const Maid = require('../models/assets/Maid');
const Client = require('../models/assets/Client');
const { userIsAdminGroupMember, userHasPermission } = require('../services/rbacService');
const { sendError, ERROR_CODES } = require('../utils/httpErrors');

const KIND_RANK = { STAFF: 0, MAID: 1, CLIENT: 2 };

/**
 * List all active company memberships for a user (Staff / Maid / Client).
 * When a user has multiple profile kinds in the same company, prefer Staff > Maid > Client.
 * @returns {Promise<Array<{ company: object, profileKind: string, profile: object }>>}
 */
async function resolveUserMemberships(userId) {
  if (!userId) return [];

  const [staffRows, maidRows, clientRows] = await Promise.all([
    Staff.find({ userId, active: true }).lean(),
    Maid.find({ userId, active: true }).lean(),
    Client.find({ userId, active: true }).lean(),
  ]);

  /** @type {Map<string, { profileKind: string, profile: object, companyId: any }>} */
  const byCompany = new Map();

  function consider(profileKind, profile) {
    const key = String(profile.companyId);
    const existing = byCompany.get(key);
    if (!existing || KIND_RANK[profileKind] < KIND_RANK[existing.profileKind]) {
      byCompany.set(key, { profileKind, profile, companyId: profile.companyId });
    }
  }

  for (const row of staffRows) consider('STAFF', row);
  for (const row of maidRows) consider('MAID', row);
  for (const row of clientRows) consider('CLIENT', row);

  if (!byCompany.size) return [];

  const companyIds = [...byCompany.values()].map((m) => m.companyId);
  const companies = await Company.find({ _id: { $in: companyIds } }).lean();
  const companyById = new Map(companies.map((c) => [String(c._id), c]));

  const memberships = [];
  for (const linked of byCompany.values()) {
    const company = companyById.get(String(linked.companyId));
    if (!company) continue;
    memberships.push({
      company,
      profileKind: linked.profileKind,
      profile: linked.profile,
    });
  }

  memberships.sort((a, b) => {
    const byName = String(a.company.name || '').localeCompare(String(b.company.name || ''));
    if (byName !== 0) return byName;
    return String(a.company._id).localeCompare(String(b.company._id));
  });

  return memberships;
}

/**
 * Resolve company context from linked Staff / Maid / Client assets.
 * @param {any} userId
 * @param {string|null} [preferredCompanyId]
 * @returns {Promise<{ company: object, profileKind: string, profile: object, memberships: array }|null>}
 */
async function resolveUserCompanyContext(userId, preferredCompanyId = null) {
  const memberships = await resolveUserMemberships(userId);
  if (!memberships.length) return null;

  let selected = memberships[0];
  if (preferredCompanyId) {
    const match = memberships.find((m) => String(m.company._id) === String(preferredCompanyId));
    if (match) selected = match;
  }

  return {
    company: selected.company,
    profileKind: selected.profileKind,
    profile: selected.profile,
    memberships,
  };
}

function applyResolvedContext(req, resolved) {
  req.company = resolved.company;
  req.companyId = resolved.company._id;
  req.profileKind = resolved.profileKind;
  req.companyProfile = resolved.profile;
  req.memberships = resolved.memberships || [];
}

/**
 * Attach company context when the user has a linked profile.
 * Honors x-company-id / companyId when it matches a membership.
 * Does not fail if none (platform admin may not).
 */
async function attachCompanyContext(req, _res, next) {
  try {
    if (!req.user) {
      return next();
    }
    const preferred = readCompanyOverrideId(req);
    const resolved = await resolveUserCompanyContext(req.user._id, preferred);
    if (resolved) {
      applyResolvedContext(req, resolved);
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

      const preferred = readCompanyOverrideId(req);
      const resolved = await resolveUserCompanyContext(req.user._id, preferred);
      if (resolved) {
        const preferredMatches =
          !preferred || String(resolved.company._id) === String(preferred);
        if (preferredMatches) {
          applyResolvedContext(req, resolved);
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
        // preferred company is not a membership — allow admin/permission override below;
        // otherwise fall back to the user's default membership.
      }

      const isAdmin = await userIsAdminGroupMember(req.user);
      if (allowAdminOverride && isAdmin) {
        const overrideId = preferred;
        if (overrideId) {
          const company = await Company.findById(overrideId).lean();
          if (!company) {
            return sendError(res, 404, 'Company not found.', ERROR_CODES.NOT_FOUND);
          }
          req.company = company;
          req.companyId = company._id;
          req.profileKind = null;
          req.companyProfile = null;
          req.memberships = [];
          req.isPlatformAdmin = true;
          return next();
        }
      }

      // Users with company-level permissions but no linked profile can pass companyId.
      const overrideId = preferred;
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
          req.memberships = [];
          if (isAdmin) req.isPlatformAdmin = true;
          return next();
        }
      }

      // Linked user whose preferred id was not a membership and who is not admin:
      // use their default membership rather than failing.
      if (resolved) {
        applyResolvedContext(req, resolved);
        return next();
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
  resolveUserMemberships,
  resolveUserCompanyContext,
  attachCompanyContext,
  requireCompany,
  assertSameCompany,
  isStaffProfile,
  isMaidProfile,
  isClientProfile,
  readCompanyOverrideId,
};
