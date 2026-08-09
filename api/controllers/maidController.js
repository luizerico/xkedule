const MaidProfile = require('../models/MaidProfile');
const RatePeriod = require('../models/RatePeriod');
const Membership = require('../models/Membership');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
  textSearchOr,
  escapeRegex,
} = require('../utils/listQuery');
const { assertSameCompany } = require('../middleware/companyContext');

const MAID_SORT_FIELDS = new Set(['displayName', 'active', 'createdAt', 'updatedAt']);
const RATE_SORT_FIELDS = new Set(['effectiveFrom', 'hourlyRate', 'createdAt']);

function presentMaid(maid) {
  const doc = typeof maid.toObject === 'function' ? maid.toObject() : maid;
  return {
    _id: doc._id,
    companyId: doc.companyId,
    userId: doc.userId,
    displayName: doc.displayName,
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
  const maid = await MaidProfile.findById(maidId);
  if (!maid || !assertSameCompany(maid.companyId, companyId)) {
    return null;
  }
  return maid;
}

exports.listMaids = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      MAID_SORT_FIELDS,
      'displayName'
    );

    const filter = { companyId: req.companyId };
    const qOr = textSearchOr(['displayName'], req.query.q);
    if (qOr) filter.$or = qOr;
    if (req.query.active === 'true' || req.query.active === 'false') {
      filter.active = req.query.active === 'true';
    }
    if (req.query.displayName) {
      filter.displayName = {
        $regex: escapeRegex(String(req.query.displayName).trim()),
        $options: 'i',
      };
    }

    const total = await MaidProfile.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await MaidProfile.find(filter)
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
    const { displayName, userId, active } = req.validated;

    if (userId) {
      const membership = await Membership.findOne({ userId, companyId: req.companyId });
      if (!membership) {
        return sendError(res, 400, 'Linked user must be a member of this company.', {
          code: 'VALIDATION',
        });
      }
    }

    const maid = await MaidProfile.create({
      companyId: req.companyId,
      displayName,
      userId: userId || null,
      active: active !== false,
    });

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

    if ('userId' in req.validated && req.validated.userId) {
      const membership = await Membership.findOne({
        userId: req.validated.userId,
        companyId: req.companyId,
      });
      if (!membership) {
        return sendError(res, 400, 'Linked user must be a member of this company.', {
          code: 'VALIDATION',
        });
      }
    }

    for (const key of ['displayName', 'active', 'userId']) {
      if (Object.prototype.hasOwnProperty.call(req.validated, key)) {
        maid[key] = req.validated[key];
      }
    }
    await maid.save();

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
    await MaidProfile.deleteOne({ _id: maid._id });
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

    res.status(200).json({ message: 'Rate deleted.', id: rate._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting rate.');
  }
};
