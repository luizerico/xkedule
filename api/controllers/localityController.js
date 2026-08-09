const Locality = require('../models/Locality');
const ClientProfile = require('../models/ClientProfile');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
  textSearchOr,
  escapeRegex,
} = require('../utils/listQuery');
const { assertSameCompany } = require('../middleware/companyContext');
const { STAFF_ROLES } = require('../constants/companyRoles');

const LOCALITY_SORT_FIELDS = new Set(['label', 'createdAt', 'updatedAt']);

function presentLocality(locality) {
  const doc = typeof locality.toObject === 'function' ? locality.toObject() : locality;
  return {
    _id: doc._id,
    companyId: doc.companyId,
    clientId: doc.clientId,
    label: doc.label,
    address: doc.address,
    notes: doc.notes,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function isStaffRole(role) {
  return STAFF_ROLES.includes(String(role || '').toUpperCase());
}

async function findLocalityInCompany(localityId, companyId) {
  const locality = await Locality.findById(localityId);
  if (!locality || !assertSameCompany(locality.companyId, companyId)) {
    return null;
  }
  return locality;
}

async function assertClientInCompany(clientId, companyId) {
  const client = await ClientProfile.findById(clientId).lean();
  if (!client || !assertSameCompany(client.companyId, companyId)) {
    return null;
  }
  return client;
}

async function resolveLinkedClientId(req) {
  const role = String(req.companyRole || '').toUpperCase();
  if (req.isPlatformAdmin || isStaffRole(role)) {
    return null;
  }
  if (role !== 'CLIENT') {
    return { empty: true };
  }
  const client = await ClientProfile.findOne({
    companyId: req.companyId,
    userId: req.user._id,
  })
    .select('_id')
    .lean();
  if (!client) {
    return { empty: true };
  }
  return { clientId: client._id };
}

exports.listLocalities = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      LOCALITY_SORT_FIELDS,
      'label'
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

    const qOr = textSearchOr(['label', 'address'], req.query.q);
    if (qOr) filter.$or = qOr;
    if (req.query.label) {
      filter.label = { $regex: escapeRegex(String(req.query.label).trim()), $options: 'i' };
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
    const { clientId, label, address, notes } = req.validated;
    const client = await assertClientInCompany(clientId, req.companyId);
    if (!client) {
      return sendError(res, 400, 'Client not found in this company.', ERROR_CODES.VALIDATION);
    }

    const locality = await Locality.create({
      companyId: req.companyId,
      clientId,
      label,
      address: address || '',
      notes: notes || '',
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

    for (const key of ['label', 'address', 'notes']) {
      if (Object.prototype.hasOwnProperty.call(req.validated, key)) {
        locality[key] = req.validated[key];
      }
    }
    await locality.save();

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
    res.status(200).json({ message: 'Locality deleted.', id: locality._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting locality.');
  }
};
