const Maid = require('../models/assets/Maid');
const RatePeriod = require('../models/RatePeriod');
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

const MAID_SORT_FIELDS = new Set(['name', 'active', 'createdAt', 'updatedAt']);
const RATE_SORT_FIELDS = new Set(['effectiveFrom', 'hourlyRate', 'createdAt']);

/** Back-compat: some clients still send/sort by the old `displayName` field name. */
function normalizeSortField(value) {
  return value === 'displayName' ? 'name' : value;
}

function presentMaid(maid) {
  const doc = typeof maid.toObject === 'function' ? maid.toObject() : maid;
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

function presentRate(rate) {
  const doc = typeof rate.toObject === 'function' ? rate.toObject() : rate;
  return {
    _id: doc._id,
    maidId: doc.maidId,
    companyId: doc.companyId,
    hourlyRate: doc.hourlyRate,
    currency: doc.currency,
    effectiveFrom: doc.effectiveFrom,
    effectiveTo: doc.effectiveTo,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function findMaidInCompany(maidId, companyId) {
  const maid = await Maid.findById(maidId);
  if (!maid || !assertSameCompany(maid.companyId, companyId)) {
    return null;
  }
  return maid;
}

function logMaidAction(req, action, maid, meta = {}) {
  return recordAction({
    method: req.method,
    path: req.originalUrl || req.path,
    action,
    statusCode: 200,
    username: req.user?.username,
    userId: req.user?._id,
    resourceType: 'MAID',
    resourceId: maid?._id,
    success: true,
    ipAddress: req.ip,
    userAgent: req.get?.('user-agent'),
    meta: {
      companyId: String(req.companyId || ''),
      ...meta,
    },
  });
}

exports.listMaids = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      { ...req.query, sort: normalizeSortField(req.query.sort) },
      MAID_SORT_FIELDS,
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

    const total = await Maid.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await Maid.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: items.map(presentMaid),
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
    return sendServerError(res, error, 'Error listing maids.');
  }
};

exports.getMaid = async (req, res) => {
  try {
    const maid = await findMaidInCompany(req.params.id, req.companyId);
    if (!maid) {
      return sendError(res, 404, 'Maid not found.', ERROR_CODES.NOT_FOUND);
    }
    res.status(200).json({ maid: presentMaid(maid) });
  } catch (error) {
    return sendServerError(res, error, 'Error fetching maid.');
  }
};

exports.createMaid = async (req, res) => {
  try {
    const { name, userId, active } = req.validated;

    if (userId) {
      const user = await User.findById(userId).select('_id').lean();
      if (!user) {
        return sendError(res, 400, 'Linked user was not found.', { code: 'VALIDATION' });
      }
    }

    const maid = await Maid.create({
      companyId: req.companyId,
      name,
      userId: userId || null,
      active: active !== false,
      ownerId: req.user._id,
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    await logMaidAction(req, 'maid.create', maid, { name: maid.name, linkedUserId: userId ? String(userId) : null });
    if (userId) {
      await logMaidAction(req, 'maid.link_user', maid, { userId: String(userId) });
    }

    res.status(201).json({ maid: presentMaid(maid) });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'A maid profile already exists for this user.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error creating maid.');
  }
};

exports.updateMaid = async (req, res) => {
  try {
    const maid = await findMaidInCompany(req.validated.id, req.companyId);
    if (!maid) {
      return sendError(res, 404, 'Maid not found.', ERROR_CODES.NOT_FOUND);
    }

    const previousUserId = maid.userId ? String(maid.userId) : null;

    if ('userId' in req.validated && req.validated.userId) {
      const user = await User.findById(req.validated.userId).select('_id').lean();
      if (!user) {
        return sendError(res, 400, 'Linked user was not found.', { code: 'VALIDATION' });
      }
    }

    for (const key of ['name', 'active', 'userId']) {
      if (Object.prototype.hasOwnProperty.call(req.validated, key)) {
        maid[key] = req.validated[key];
      }
    }
    maid.updatedBy = req.user._id;
    await maid.save();

    await logMaidAction(req, 'maid.update', maid, {});

    const nextUserId = maid.userId ? String(maid.userId) : null;
    if ('userId' in req.validated && nextUserId !== previousUserId) {
      if (nextUserId) {
        await logMaidAction(req, 'maid.link_user', maid, { userId: nextUserId });
      } else {
        await logMaidAction(req, 'maid.unlink_user', maid, { previousUserId });
      }
    }

    res.status(200).json({ maid: presentMaid(maid) });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'A maid profile already exists for this user.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error updating maid.');
  }
};

exports.deleteMaid = async (req, res) => {
  try {
    const maid = await findMaidInCompany(req.params.id, req.companyId);
    if (!maid) {
      return sendError(res, 404, 'Maid not found.', ERROR_CODES.NOT_FOUND);
    }
    await RatePeriod.deleteMany({ maidId: maid._id, companyId: req.companyId });
    await Maid.deleteOne({ _id: maid._id });
    await logMaidAction(req, 'maid.delete', maid, {});
    res.status(200).json({ message: 'Maid deleted.', id: maid._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting maid.');
  }
};

exports.listRates = async (req, res) => {
  try {
    const maid = await findMaidInCompany(req.params.id, req.companyId);
    if (!maid) {
      return sendError(res, 404, 'Maid not found.', ERROR_CODES.NOT_FOUND);
    }

    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      RATE_SORT_FIELDS,
      'effectiveFrom'
    );

    const filter = { maidId: maid._id, companyId: req.companyId };
    const total = await RatePeriod.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await RatePeriod.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: items.map(presentRate),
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
    return sendServerError(res, error, 'Error listing rates.');
  }
};

exports.createRate = async (req, res) => {
  try {
    const { maidId, hourlyRate, currency, effectiveFrom, effectiveTo } = req.validated;
    const maid = await findMaidInCompany(maidId, req.companyId);
    if (!maid) {
      return sendError(res, 404, 'Maid not found.', ERROR_CODES.NOT_FOUND);
    }

    if (effectiveTo && effectiveTo < effectiveFrom) {
      return sendError(res, 400, 'effectiveTo must be on or after effectiveFrom.', {
        code: 'VALIDATION',
      });
    }

    const rate = await RatePeriod.create({
      maidId: maid._id,
      companyId: req.companyId,
      hourlyRate,
      currency,
      effectiveFrom,
      effectiveTo,
    });

    await logMaidAction(req, 'maid.rate_create', maid, {
      rateId: String(rate._id),
      hourlyRate: rate.hourlyRate,
      currency: rate.currency,
    });

    res.status(201).json({ rate: presentRate(rate) });
  } catch (error) {
    return sendServerError(res, error, 'Error creating rate.');
  }
};

exports.updateRate = async (req, res) => {
  try {
    const { maidId, rateId } = req.validated;
    const maid = await findMaidInCompany(maidId, req.companyId);
    if (!maid) {
      return sendError(res, 404, 'Maid not found.', ERROR_CODES.NOT_FOUND);
    }

    const rate = await RatePeriod.findOne({ _id: rateId, maidId: maid._id, companyId: req.companyId });
    if (!rate) {
      return sendError(res, 404, 'Rate not found.', ERROR_CODES.NOT_FOUND);
    }

    for (const key of ['hourlyRate', 'currency', 'effectiveFrom', 'effectiveTo']) {
      if (Object.prototype.hasOwnProperty.call(req.validated, key)) {
        rate[key] = req.validated[key];
      }
    }

    if (rate.effectiveTo && rate.effectiveFrom && rate.effectiveTo < rate.effectiveFrom) {
      return sendError(res, 400, 'effectiveTo must be on or after effectiveFrom.', {
        code: 'VALIDATION',
      });
    }

    await rate.save();
    await logMaidAction(req, 'maid.rate_update', maid, { rateId: String(rate._id) });
    res.status(200).json({ rate: presentRate(rate) });
  } catch (error) {
    return sendServerError(res, error, 'Error updating rate.');
  }
};

exports.deleteRate = async (req, res) => {
  try {
    const maid = await findMaidInCompany(req.params.id, req.companyId);
    if (!maid) {
      return sendError(res, 404, 'Maid not found.', ERROR_CODES.NOT_FOUND);
    }

    const rate = await RatePeriod.findOneAndDelete({
      _id: req.params.rateId,
      maidId: maid._id,
      companyId: req.companyId,
    });
    if (!rate) {
      return sendError(res, 404, 'Rate not found.', ERROR_CODES.NOT_FOUND);
    }

    await logMaidAction(req, 'maid.rate_delete', maid, { rateId: String(rate._id) });
    res.status(200).json({ message: 'Rate deleted.', id: rate._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting rate.');
  }
};
