const Locality = require('../models/assets/Locality');
const Client = require('../models/assets/Client');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
  textSearchOr,
  escapeRegex,
} = require('../utils/listQuery');
const {
  assertSameCompany,
  isStaffProfile,
  isClientProfile,
} = require('../middleware/companyContext');
const { recordAction } = require('../services/actionLogService');
const { userHasPermission } = require('../services/rbacService');

const LOCALITY_SORT_FIELDS = new Set(['name', 'createdAt', 'updatedAt']);

function normalizeSortField(value) {
  return value === 'label' ? 'name' : value;
}

function presentLocality(locality) {
  const doc = typeof locality.toObject === 'function' ? locality.toObject() : locality;
  return {
    _id: doc._id,
    companyId: doc.companyId,
    clientId: doc.clientId,
    name: doc.name,
    label: doc.name,
    address: doc.address,
    notes: doc.notes,
    workDayStart: doc.workDayStart || '09:00',
    workDayEnd: doc.workDayEnd || '17:00',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function findLocalityInCompany(localityId, companyId) {
  const locality = await Locality.findById(localityId);
  if (!locality || !assertSameCompany(locality.companyId, companyId)) {
    return null;
  }
  return locality;
}

async function assertClientInCompany(clientId, companyId) {
  const client = await Client.findById(clientId).lean();
  if (!client || !assertSameCompany(client.companyId, companyId)) {
    return null;
  }
  return client;
}

/**
 * Staff/admin/COMPANY:VIEW+ see all localities; a client-linked user sees only
 * localities for their own client profile.
 */
async function resolveLinkedClientId(req) {
  if (req.isPlatformAdmin || isStaffProfile(req)) {
    return null;
  }

  const canView = await userHasPermission(req.user, 'COMPANY:VIEW', {
    resourceId: req.companyId,
  });
  const canManage = await userHasPermission(req.user, 'COMPANY:MANAGE', {
    resourceId: req.companyId,
  });
  if (canView || canManage) {
    return null;
  }

  if (isClientProfile(req) && req.companyProfile) {
    return { clientId: req.companyProfile._id };
  }

  return { empty: true };
}

function logLocalityAction(req, action, locality, meta = {}) {
  return recordAction({
    method: req.method,
    path: req.originalUrl || req.path,
    action,
    statusCode: 200,
    username: req.user?.username,
    userId: req.user?._id,
    resourceType: 'LOCALITY',
    resourceId: locality?._id,
    success: true,
    ipAddress: req.ip,
    userAgent: req.get?.('user-agent'),
    meta: {
      companyId: String(req.companyId || ''),
      ...meta,
    },
  });
}

exports.listLocalities = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      { ...req.query, sort: normalizeSortField(req.query.sort) },
      LOCALITY_SORT_FIELDS,
      'name'
    );

    const filter = { companyId: req.companyId };
    const scope = await resolveLinkedClientId(req);
    if (scope?.empty) {
      filter._id = { $in: [] };
    } else if (scope?.clientId) {
      filter.clientId = scope.clientId;
    } else if (req.query.clientId) {
      filter.clientId = req.query.clientId;
    }

    const qOr = textSearchOr(['name', 'address'], req.query.q);
    if (qOr) filter.$or = qOr;
    const nameQuery = req.query.name || req.query.label;
    if (nameQuery) {
      filter.name = { $regex: escapeRegex(String(nameQuery).trim()), $options: 'i' };
    }

    const total = await Locality.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await Locality.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: items.map(presentLocality),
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
    return sendServerError(res, error, 'Error listing localities.');
  }
};

exports.getLocality = async (req, res) => {
  try {
    const locality = await findLocalityInCompany(req.params.id, req.companyId);
    if (!locality) {
      return sendError(res, 404, 'Locality not found.', ERROR_CODES.NOT_FOUND);
    }

    const scope = await resolveLinkedClientId(req);
    if (scope?.empty) {
      return sendError(res, 404, 'Locality not found.', ERROR_CODES.NOT_FOUND);
    }
    if (scope?.clientId && String(locality.clientId) !== String(scope.clientId)) {
      return sendError(res, 404, 'Locality not found.', ERROR_CODES.NOT_FOUND);
    }

    res.status(200).json({ locality: presentLocality(locality) });
  } catch (error) {
    return sendServerError(res, error, 'Error fetching locality.');
  }
};

exports.createLocality = async (req, res) => {
  try {
    const { clientId, name, address, notes, workDayStart, workDayEnd } = req.validated;
    const client = await assertClientInCompany(clientId, req.companyId);
    if (!client) {
      return sendError(res, 400, 'Client not found in this company.', ERROR_CODES.VALIDATION);
    }

    const locality = await Locality.create({
      companyId: req.companyId,
      clientId,
      name,
      address: address || '',
      notes: notes || '',
      workDayStart: workDayStart || '09:00',
      workDayEnd: workDayEnd || '17:00',
      ownerId: req.user._id,
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    await logLocalityAction(req, 'locality.create', locality, {
      name: locality.name,
      clientId: String(clientId),
    });

    res.status(201).json({ locality: presentLocality(locality) });
  } catch (error) {
    return sendServerError(res, error, 'Error creating locality.');
  }
};

exports.updateLocality = async (req, res) => {
  try {
    const locality = await findLocalityInCompany(req.validated.id, req.companyId);
    if (!locality) {
      return sendError(res, 404, 'Locality not found.', ERROR_CODES.NOT_FOUND);
    }

    if ('clientId' in req.validated) {
      const client = await assertClientInCompany(req.validated.clientId, req.companyId);
      if (!client) {
        return sendError(res, 400, 'Client not found in this company.', ERROR_CODES.VALIDATION);
      }
      locality.clientId = req.validated.clientId;
    }

    for (const key of ['name', 'address', 'notes', 'workDayStart', 'workDayEnd']) {
      if (Object.prototype.hasOwnProperty.call(req.validated, key)) {
        locality[key] = req.validated[key];
      }
    }
    locality.updatedBy = req.user._id;
    await locality.save();

    await logLocalityAction(req, 'locality.update', locality, {});

    res.status(200).json({ locality: presentLocality(locality) });
  } catch (error) {
    return sendServerError(res, error, 'Error updating locality.');
  }
};

exports.deleteLocality = async (req, res) => {
  try {
    const locality = await findLocalityInCompany(req.params.id, req.companyId);
    if (!locality) {
      return sendError(res, 404, 'Locality not found.', ERROR_CODES.NOT_FOUND);
    }
    await Locality.deleteOne({ _id: locality._id });
    await logLocalityAction(req, 'locality.delete', locality, {});
    res.status(200).json({ message: 'Locality deleted.', id: locality._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting locality.');
  }
};
