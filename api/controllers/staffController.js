const Staff = require('../models/assets/Staff');
const User = require('../models/User');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
  textSearchOr,
  escapeRegex,
} = require('../utils/listQuery');
const { assertSameCompany } = require('../middleware/companyContext');
const { recordAction } = require('../services/actionLogService');

const STAFF_SORT_FIELDS = new Set(['name', 'active', 'createdAt', 'updatedAt']);

function normalizeSortField(value) {
  return value === 'displayName' ? 'name' : value;
}

function presentStaff(staff) {
  const doc = typeof staff.toObject === 'function' ? staff.toObject() : staff;
  return {
    _id: doc._id,
    companyId: doc.companyId,
    userId: doc.userId,
    name: doc.name,
    displayName: doc.name,
    active: doc.active,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function findStaffInCompany(staffId, companyId) {
  const staff = await Staff.findById(staffId);
  if (!staff || !assertSameCompany(staff.companyId, companyId)) {
    return null;
  }
  return staff;
}

function logStaffAction(req, action, staff, meta = {}) {
  return recordAction({
    method: req.method,
    path: req.originalUrl || req.path,
    action,
    statusCode: 200,
    username: req.user?.username,
    userId: req.user?._id,
    resourceType: 'STAFF',
    resourceId: staff?._id,
    success: true,
    ipAddress: req.ip,
    userAgent: req.get?.('user-agent'),
    meta: {
      companyId: String(req.companyId || ''),
      ...meta,
    },
  });
}

exports.listStaff = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      { ...req.query, sort: normalizeSortField(req.query.sort) },
      STAFF_SORT_FIELDS,
      'name'
    );

    const filter = { companyId: req.companyId };
    const qOr = textSearchOr(['name'], req.query.q);
    if (qOr) filter.$or = qOr;
    if (req.query.active === 'true' || req.query.active === 'false') {
      filter.active = req.query.active === 'true';
    }
    const nameQuery = req.query.name || req.query.displayName;
    if (nameQuery) {
      filter.name = {
        $regex: escapeRegex(String(nameQuery).trim()),
        $options: 'i',
      };
    }

    const total = await Staff.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await Staff.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: items.map(presentStaff),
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
    return sendServerError(res, error, 'Error listing staff.');
  }
};

exports.getStaff = async (req, res) => {
  try {
    const staff = await findStaffInCompany(req.params.id, req.companyId);
    if (!staff) {
      return sendError(res, 404, 'Staff profile not found.', ERROR_CODES.NOT_FOUND);
    }
    res.status(200).json({ staff: presentStaff(staff) });
  } catch (error) {
    return sendServerError(res, error, 'Error fetching staff profile.');
  }
};

exports.createStaff = async (req, res) => {
  try {
    const { name, userId, active } = req.validated;

    if (userId) {
      const user = await User.findById(userId).select('_id').lean();
      if (!user) {
        return sendError(res, 400, 'Linked user was not found.', { code: 'VALIDATION' });
      }
    }

    const staff = await Staff.create({
      companyId: req.companyId,
      name,
      userId: userId || null,
      active: active !== false,
      ownerId: req.user._id,
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    await logStaffAction(req, 'staff.create', staff, {
      name: staff.name,
      linkedUserId: userId ? String(userId) : null,
    });
    if (userId) {
      await logStaffAction(req, 'staff.link_user', staff, { userId: String(userId) });
    }

    res.status(201).json({ staff: presentStaff(staff) });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'A staff profile already exists for this user.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error creating staff profile.');
  }
};

exports.updateStaff = async (req, res) => {
  try {
    const staff = await findStaffInCompany(req.validated.id, req.companyId);
    if (!staff) {
      return sendError(res, 404, 'Staff profile not found.', ERROR_CODES.NOT_FOUND);
    }

    const previousUserId = staff.userId ? String(staff.userId) : null;

    if ('userId' in req.validated && req.validated.userId) {
      const user = await User.findById(req.validated.userId).select('_id').lean();
      if (!user) {
        return sendError(res, 400, 'Linked user was not found.', { code: 'VALIDATION' });
      }
    }

    if (
      'active' in req.validated &&
      req.validated.active === false &&
      staff.active
    ) {
      const activeCount = await Staff.countDocuments({ companyId: req.companyId, active: true });
      if (activeCount <= 1) {
        return sendError(res, 400, 'Cannot deactivate the last active staff profile.', {
          code: 'VALIDATION',
        });
      }
    }

    for (const key of ['name', 'active', 'userId']) {
      if (Object.prototype.hasOwnProperty.call(req.validated, key)) {
        staff[key] = req.validated[key];
      }
    }
    staff.updatedBy = req.user._id;
    await staff.save();

    await logStaffAction(req, 'staff.update', staff, {});

    const nextUserId = staff.userId ? String(staff.userId) : null;
    if ('userId' in req.validated && nextUserId !== previousUserId) {
      if (nextUserId) {
        await logStaffAction(req, 'staff.link_user', staff, { userId: nextUserId });
      } else {
        await logStaffAction(req, 'staff.unlink_user', staff, { previousUserId });
      }
    }

    res.status(200).json({ staff: presentStaff(staff) });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'A staff profile already exists for this user.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error updating staff profile.');
  }
};

exports.deleteStaff = async (req, res) => {
  try {
    const staff = await findStaffInCompany(req.params.id, req.companyId);
    if (!staff) {
      return sendError(res, 404, 'Staff profile not found.', ERROR_CODES.NOT_FOUND);
    }

    if (staff.active) {
      const activeCount = await Staff.countDocuments({ companyId: req.companyId, active: true });
      if (activeCount <= 1) {
        return sendError(res, 400, 'Cannot remove the last active staff profile.', {
          code: 'VALIDATION',
        });
      }
    }

    await Staff.deleteOne({ _id: staff._id });
    await logStaffAction(req, 'staff.delete', staff, {});
    res.status(200).json({ message: 'Staff profile deleted.', id: staff._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting staff profile.');
  }
};
