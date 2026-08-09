const Company = require('../models/Company');
const Staff = require('../models/assets/Staff');
const Maid = require('../models/assets/Maid');
const Client = require('../models/assets/Client');
const User = require('../models/User');
const Permission = require('../models/Permission');
const { userIsAdminGroupMember, userHasPermission } = require('../services/rbacService');
const { resolveUserCompanyContext } = require('../middleware/companyContext');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
  textSearchOr,
} = require('../utils/listQuery');
const { recordAction } = require('../services/actionLogService');

const COMPANY_SORT_FIELDS = new Set(['name', 'status', 'createdAt', 'updatedAt']);

function auditFields(userId) {
  return {
    ownerId: userId,
    createdBy: userId,
    updatedBy: userId,
  };
}

function presentCompany(company) {
  if (!company) return null;
  const doc = typeof company.toObject === 'function' ? company.toObject() : company;
  return {
    _id: doc._id,
    name: doc.name,
    status: doc.status,
    timezone: doc.timezone,
    kind: doc.kind || 'COMPANY',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function presentLinkedProfile(profile, kind, user) {
  const doc = typeof profile.toObject === 'function' ? profile.toObject() : profile;
  return {
    _id: doc._id,
    kind,
    userId: doc.userId,
    companyId: doc.companyId,
    name: doc.name,
    active: doc.active,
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

async function canAccessCompany(user, companyId) {
  if (await userIsAdminGroupMember(user)) return true;
  if (
    await userHasPermission(user, 'COMPANY:VIEW', {
      resourceId: companyId,
      allowAnyInstance: true,
    })
  ) {
    return true;
  }
  const resolved = await resolveUserCompanyContext(user._id);
  return Boolean(resolved && String(resolved.company._id) === String(companyId));
}

async function canManageCompany(user, companyId) {
  if (await userIsAdminGroupMember(user)) return true;
  return userHasPermission(user, 'COMPANY:MANAGE', {
    resourceId: companyId,
    allowAnyInstance: true,
  });
}

async function grantCompanyPermissions(userId, companyId, actions) {
  const rows = actions.map((permission) => ({
    principalType: 'USER',
    principalId: userId,
    resourceType: 'COMPANY',
    resourceId: companyId,
    target: String(companyId),
    permission,
  }));
  for (const row of rows) {
    await Permission.updateOne(
      {
        principalType: row.principalType,
        principalId: row.principalId,
        resourceType: row.resourceType,
        resourceId: row.resourceId,
        permission: row.permission,
      },
      { $set: row },
      { upsert: true }
    );
  }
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
      ...auditFields(req.user._id),
    });

    let staff = null;
    if (ownerUserId) {
      const owner = await User.findById(ownerUserId);
      if (!owner) {
        await Company.findByIdAndDelete(company._id);
        return sendError(res, 404, 'Owner user not found.', ERROR_CODES.NOT_FOUND);
      }
      const existingStaff = await Staff.findOne({ userId: ownerUserId });
      if (existingStaff) {
        await Company.findByIdAndDelete(company._id);
        return sendError(res, 409, 'User already linked to a staff profile.', ERROR_CODES.CONFLICT);
      }
      staff = await Staff.create({
        name: owner.displayName || owner.username,
        companyId: company._id,
        userId: ownerUserId,
        active: true,
        ...auditFields(req.user._id),
      });
      await grantCompanyPermissions(ownerUserId, company._id, [
        'VIEW',
        'MANAGE',
        'SCHEDULE',
        'ASSOCIATE',
        'REPORT',
        'CHECK_IN',
        'ADMIN',
      ]);
    }

    await recordAction({
      method: req.method,
      path: req.originalUrl || req.path,
      action: 'company.create',
      statusCode: 201,
      username: req.user.username,
      userId: req.user._id,
      resourceType: 'COMPANY',
      resourceId: company._id,
      success: true,
      meta: { name: company.name },
    });

    res.status(201).json({
      company: presentCompany(company),
      staff: staff ? presentLinkedProfile(staff, 'STAFF') : null,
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
      const resolved = await resolveUserCompanyContext(req.user._id);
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
    if (!(await canAccessCompany(req.user, companyId))) {
      return sendError(res, 403, 'Forbidden: cannot access another company.', {
        code: 'FORBIDDEN',
      });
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
    if (!(await canManageCompany(req.user, companyId))) {
      return sendError(res, 403, 'Forbidden: cannot update this company.', {
        code: 'FORBIDDEN',
      });
    }

    const updates = { updatedBy: req.user._id };
    for (const key of ['name', 'timezone', 'status']) {
      if (Object.prototype.hasOwnProperty.call(req.validated || {}, key)) {
        updates[key] = req.validated[key];
      }
    }

    const isAdmin = await userIsAdminGroupMember(req.user);
    if ('status' in updates && !isAdmin) {
      const hasAdmin = await userHasPermission(req.user, 'COMPANY:ADMIN', {
        resourceId: companyId,
      });
      if (!hasAdmin) {
        return sendError(res, 403, 'Forbidden: only company ADMIN or platform admin can change status.', {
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

/** List linked Staff / Maid / Client profiles for a company. */
exports.listMembers = async (req, res) => {
  try {
    const companyId = req.params.id;
    if (!(await canAccessCompany(req.user, companyId))) {
      return sendError(res, 403, 'Forbidden: cannot list members of another company.', {
        code: 'FORBIDDEN',
      });
    }

    const [staffRows, maidRows, clientRows] = await Promise.all([
      Staff.find({ companyId }).lean(),
      Maid.find({ companyId }).lean(),
      Client.find({ companyId }).lean(),
    ]);

    const profiles = [
      ...staffRows.map((p) => ({ ...p, kind: 'STAFF' })),
      ...maidRows.map((p) => ({ ...p, kind: 'MAID' })),
      ...clientRows.map((p) => ({ ...p, kind: 'CLIENT' })),
    ];

    const userIds = profiles.map((p) => p.userId).filter(Boolean);
    const users = await User.find({ _id: { $in: userIds } })
      .select('username email displayName')
      .lean();
    const byId = new Map(users.map((u) => [String(u._id), u]));

    res.status(200).json({
      items: profiles.map((p) => presentLinkedProfile(p, p.kind, byId.get(String(p.userId)))),
    });
  } catch (error) {
    return sendServerError(res, error, 'Error listing company members.');
  }
};

/**
 * Link a user as Staff for the company (ASSOCIATE).
 * Body: { userId | email, name? }
 */
exports.addMember = async (req, res) => {
  try {
    const { companyId, userId, email, name } = req.validated;
    if (!(await canManageCompany(req.user, companyId))) {
      const canAssociate = await userHasPermission(req.user, 'COMPANY:ASSOCIATE', {
        resourceId: companyId,
      });
      if (!canAssociate) {
        return sendError(res, 403, 'Forbidden: cannot add staff to this company.', {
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

    const existing = await Staff.findOne({ userId: user._id });
    if (existing) {
      if (String(existing.companyId) === String(companyId)) {
        return sendError(res, 409, 'User is already staff of this company.', ERROR_CODES.CONFLICT);
      }
      return sendError(res, 409, 'User already linked to another company staff profile.', ERROR_CODES.CONFLICT);
    }

    const staff = await Staff.create({
      name: name || user.displayName || user.username,
      companyId,
      userId: user._id,
      active: true,
      ...auditFields(req.user._id),
    });

    await grantCompanyPermissions(user._id, companyId, [
      'VIEW',
      'MANAGE',
      'SCHEDULE',
      'ASSOCIATE',
      'REPORT',
      'CHECK_IN',
    ]);

    await recordAction({
      method: req.method,
      path: req.originalUrl || req.path,
      action: 'company.associate_staff',
      statusCode: 201,
      username: req.user.username,
      userId: req.user._id,
      resourceType: 'STAFF',
      resourceId: staff._id,
      success: true,
      meta: { companyId: String(companyId), linkedUserId: String(user._id) },
    });

    res.status(201).json({
      staff: presentLinkedProfile(staff, 'STAFF', user),
    });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'User already linked as staff.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error adding company staff.');
  }
};

exports.removeMember = async (req, res) => {
  try {
    const companyId = req.params.id;
    const staffId = req.params.staffId || req.params.membershipId;
    if (!(await canManageCompany(req.user, companyId))) {
      return sendError(res, 403, 'Forbidden: cannot remove staff from this company.', {
        code: 'FORBIDDEN',
      });
    }

    const staff = await Staff.findOne({ _id: staffId, companyId });
    if (!staff) {
      return sendError(res, 404, 'Staff profile not found.', ERROR_CODES.NOT_FOUND);
    }

    const staffCount = await Staff.countDocuments({ companyId, active: true });
    if (staffCount <= 1 && staff.active) {
      return sendError(res, 400, 'Cannot remove the last active staff profile.', {
        code: 'VALIDATION',
      });
    }

    if (staff.userId) {
      await Permission.deleteMany({
        principalType: 'USER',
        principalId: staff.userId,
        resourceType: 'COMPANY',
        resourceId: companyId,
      });
    }

    await Staff.deleteOne({ _id: staff._id });

    await recordAction({
      method: req.method,
      path: req.originalUrl || req.path,
      action: 'company.unlink_staff',
      statusCode: 200,
      username: req.user.username,
      userId: req.user._id,
      resourceType: 'STAFF',
      resourceId: staff._id,
      success: true,
      meta: { companyId: String(companyId) },
    });

    res.status(200).json({ message: 'Staff removed.', staffId: staff._id });
  } catch (error) {
    return sendServerError(res, error, 'Error removing company staff.');
  }
};
