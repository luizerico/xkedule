const Company = require('../models/Company');
const Membership = require('../models/Membership');
const User = require('../models/User');
const { userIsAdminGroupMember } = require('../services/rbacService');
const { resolveUserMembership } = require('../middleware/companyContext');
const { STAFF_ROLES } = require('../constants/companyRoles');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
  textSearchOr,
} = require('../utils/listQuery');

const COMPANY_SORT_FIELDS = new Set(['name', 'status', 'createdAt', 'updatedAt']);

function presentCompany(company) {
  if (!company) return null;
  const doc = typeof company.toObject === 'function' ? company.toObject() : company;
  return {
    _id: doc._id,
    name: doc.name,
    status: doc.status,
    timezone: doc.timezone,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function presentMembership(membership, user) {
  const doc = typeof membership.toObject === 'function' ? membership.toObject() : membership;
  return {
    _id: doc._id,
    userId: doc.userId,
    companyId: doc.companyId,
    role: doc.role,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    user: user
      ? {
          _id: user._id,
          username: user.username,
          email: user.email,
          displayName: user.displayName || '',
        }
      : undefined,
  };
}

exports.createCompany = async (req, res) => {
  try {
    const isAdmin = await userIsAdminGroupMember(req.user);
    if (!isAdmin) {
      return sendError(res, 403, 'Forbidden: Admin access required to create companies.', {
        code: 'FORBIDDEN',
      });
    }

    const { name, timezone, status, ownerUserId } = req.validated || req.body;
    const company = await Company.create({
      name,
      timezone: timezone || 'UTC',
      status: status || 'ACTIVE',
    });

    let membership = null;
    if (ownerUserId) {
      const owner = await User.findById(ownerUserId);
      if (!owner) {
        await Company.findByIdAndDelete(company._id);
        return sendError(res, 404, 'Owner user not found.', ERROR_CODES.NOT_FOUND);
      }
      const existing = await Membership.findOne({ userId: ownerUserId });
      if (existing) {
        await Company.findByIdAndDelete(company._id);
        return sendError(res, 409, 'User already belongs to a company.', ERROR_CODES.CONFLICT);
      }
      membership = await Membership.create({
        userId: ownerUserId,
        companyId: company._id,
        role: 'OWNER',
      });
    }

    res.status(201).json({
      company: presentCompany(company),
      membership: membership ? presentMembership(membership) : null,
    });
  } catch (error) {
    return sendServerError(res, error, 'Error creating company.');
  }
};

exports.listCompanies = async (req, res) => {
  try {
    const isAdmin = await userIsAdminGroupMember(req.user);
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      COMPANY_SORT_FIELDS,
      'name'
    );

    if (!isAdmin) {
      const resolved = await resolveUserMembership(req.user._id);
      if (!resolved) {
        return res.status(200).json(
          paginatedResponse({
            items: [],
            total: 0,
            page: 1,
            limit,
            sortField,
            orderLabel,
          })
        );
      }
      return res.status(200).json(
        paginatedResponse({
          items: [presentCompany(resolved.company)],
          total: 1,
          page: 1,
          limit,
          sortField,
          orderLabel,
        })
      );
    }

    const filter = {};
    const qOr = textSearchOr(['name'], req.query.q);
    if (qOr) filter.$or = qOr;
    if (req.query.status) {
      filter.status = String(req.query.status).toUpperCase();
    }

    const total = await Company.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const companies = await Company.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: companies.map(presentCompany),
        total,
        page,
        limit,
        sortField,
        orderLabel,
      })
    );
  } catch (error) {
    if (error?.name === 'ValidationError' || error?.status === 400) {
      return sendError(res, 400, error.message, ERROR_CODES.VALIDATION);
    }
    return sendServerError(res, error, 'Error listing companies.');
  }
};

exports.getCompany = async (req, res) => {
  try {
    const companyId = req.params.id;
    const isAdmin = await userIsAdminGroupMember(req.user);
    const resolved = await resolveUserMembership(req.user._id);

    if (!isAdmin) {
      if (!resolved || String(resolved.company._id) !== String(companyId)) {
        return sendError(res, 403, 'Forbidden: cannot access another company.', {
          code: 'FORBIDDEN',
        });
      }
    }

    const company = await Company.findById(companyId).lean();
    if (!company) {
      return sendError(res, 404, 'Company not found.', ERROR_CODES.NOT_FOUND);
    }

    res.status(200).json({ company: presentCompany(company) });
  } catch (error) {
    return sendServerError(res, error, 'Error fetching company.');
  }
};

exports.updateCompany = async (req, res) => {
  try {
    const companyId = req.validated?.id || req.params.id;
    const isAdmin = await userIsAdminGroupMember(req.user);
    const resolved = await resolveUserMembership(req.user._id);

    if (!isAdmin) {
      if (!resolved || String(resolved.company._id) !== String(companyId)) {
        return sendError(res, 403, 'Forbidden: cannot update another company.', {
          code: 'FORBIDDEN',
        });
      }
      if (!STAFF_ROLES.includes(resolved.membership.role)) {
        return sendError(res, 403, 'Forbidden: requires OWNER or STAFF role.', {
          code: 'FORBIDDEN',
        });
      }
    }

    const updates = {};
    for (const key of ['name', 'timezone', 'status']) {
      if (Object.prototype.hasOwnProperty.call(req.validated || {}, key)) {
        updates[key] = req.validated[key];
      }
    }

    // Non-admins cannot suspend via this path unless they are OWNER — status changes by staff ok for ACTIVE only? Allow OWNER/STAFF to edit name/timezone; only admin or OWNER can set status.
    if ('status' in updates && !isAdmin) {
      if (resolved.membership.role !== 'OWNER') {
        return sendError(res, 403, 'Forbidden: only OWNER or platform admin can change status.', {
          code: 'FORBIDDEN',
        });
      }
    }

    const company = await Company.findByIdAndUpdate(companyId, { $set: updates }, { new: true }).lean();
    if (!company) {
      return sendError(res, 404, 'Company not found.', ERROR_CODES.NOT_FOUND);
    }

    res.status(200).json({ company: presentCompany(company) });
  } catch (error) {
    return sendServerError(res, error, 'Error updating company.');
  }
};

exports.listMembers = async (req, res) => {
  try {
    const companyId = req.params.id;
    const isAdmin = await userIsAdminGroupMember(req.user);
    const resolved = await resolveUserMembership(req.user._id);

    if (!isAdmin) {
      if (!resolved || String(resolved.company._id) !== String(companyId)) {
        return sendError(res, 403, 'Forbidden: cannot list members of another company.', {
          code: 'FORBIDDEN',
        });
      }
      if (!STAFF_ROLES.includes(resolved.membership.role)) {
        return sendError(res, 403, 'Forbidden: requires OWNER or STAFF role.', {
          code: 'FORBIDDEN',
        });
      }
    }

    const memberships = await Membership.find({ companyId }).sort({ createdAt: 1 }).lean();
    const userIds = memberships.map((m) => m.userId);
    const users = await User.find({ _id: { $in: userIds } })
      .select('username email displayName')
      .lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));

    res.status(200).json({
      items: memberships.map((m) => presentMembership(m, byId.get(String(m.userId)))),
    });
  } catch (error) {
    return sendServerError(res, error, 'Error listing company members.');
  }
};

exports.addMember = async (req, res) => {
  try {
    const { companyId, role, userId, email } = req.validated;
    const isAdmin = await userIsAdminGroupMember(req.user);
    const resolved = await resolveUserMembership(req.user._id);

    if (!isAdmin) {
      if (!resolved || String(resolved.company._id) !== String(companyId)) {
        return sendError(res, 403, 'Forbidden: cannot add members to another company.', {
          code: 'FORBIDDEN',
        });
      }
      if (!STAFF_ROLES.includes(resolved.membership.role)) {
        return sendError(res, 403, 'Forbidden: requires OWNER or STAFF role.', {
          code: 'FORBIDDEN',
        });
      }
      // Only OWNER can grant OWNER
      if (role === 'OWNER' && resolved.membership.role !== 'OWNER') {
        return sendError(res, 403, 'Forbidden: only OWNER can assign OWNER role.', {
          code: 'FORBIDDEN',
        });
      }
    }

    const company = await Company.findById(companyId);
    if (!company) {
      return sendError(res, 404, 'Company not found.', ERROR_CODES.NOT_FOUND);
    }

    let user = null;
    if (userId) {
      user = await User.findById(userId);
    } else if (email) {
      user = await User.findOne({ email });
    }

    if (!user) {
      return sendError(res, 404, 'User not found.', ERROR_CODES.NOT_FOUND);
    }

    const existing = await Membership.findOne({ userId: user._id });
    if (existing) {
      if (String(existing.companyId) === String(companyId)) {
        return sendError(res, 409, 'User is already a member of this company.', ERROR_CODES.CONFLICT);
      }
      return sendError(res, 409, 'User already belongs to another company.', ERROR_CODES.CONFLICT);
    }

    const membership = await Membership.create({
      userId: user._id,
      companyId,
      role,
    });

    res.status(201).json({
      membership: presentMembership(membership, user),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'User already belongs to a company.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error adding company member.');
  }
};

exports.removeMember = async (req, res) => {
  try {
    const companyId = req.params.id;
    const membershipId = req.params.membershipId;
    const isAdmin = await userIsAdminGroupMember(req.user);
    const resolved = await resolveUserMembership(req.user._id);

    if (!isAdmin) {
      if (!resolved || String(resolved.company._id) !== String(companyId)) {
        return sendError(res, 403, 'Forbidden: cannot remove members from another company.', {
          code: 'FORBIDDEN',
        });
      }
      if (resolved.membership.role !== 'OWNER') {
        return sendError(res, 403, 'Forbidden: only OWNER can remove members.', {
          code: 'FORBIDDEN',
        });
      }
    }

    const membership = await Membership.findOne({ _id: membershipId, companyId });
    if (!membership) {
      return sendError(res, 404, 'Membership not found.', ERROR_CODES.NOT_FOUND);
    }

    if (membership.role === 'OWNER') {
      const ownerCount = await Membership.countDocuments({ companyId, role: 'OWNER' });
      if (ownerCount <= 1) {
        return sendError(res, 400, 'Cannot remove the last OWNER from the company.', {
          code: 'VALIDATION',
        });
      }
    }

    await Membership.deleteOne({ _id: membership._id });
    res.status(200).json({ message: 'Member removed.', membershipId });
  } catch (error) {
    return sendServerError(res, error, 'Error removing company member.');
  }
};
