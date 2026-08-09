const ClientProfile = require('../models/ClientProfile');
const Locality = require('../models/Locality');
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

const CLIENT_SORT_FIELDS = new Set(['displayName', 'active', 'createdAt', 'updatedAt']);

function presentClient(client) {
  const doc = typeof client.toObject === 'function' ? client.toObject() : client;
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

async function findClientInCompany(clientId, companyId) {
  const client = await ClientProfile.findById(clientId);
  if (!client || !assertSameCompany(client.companyId, companyId)) {
    return null;
  }
  return client;
}

exports.listClients = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      CLIENT_SORT_FIELDS,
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

    const total = await ClientProfile.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await ClientProfile.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: items.map(presentClient),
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
    return sendServerError(res, error, 'Error listing clients.');
  }
};

exports.getClient = async (req, res) => {
  try {
    const client = await findClientInCompany(req.params.id, req.companyId);
    if (!client) {
      return sendError(res, 404, 'Client not found.', ERROR_CODES.NOT_FOUND);
    }
    res.status(200).json({ client: presentClient(client) });
  } catch (error) {
    return sendServerError(res, error, 'Error fetching client.');
  }
};

exports.createClient = async (req, res) => {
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

    const client = await ClientProfile.create({
      companyId: req.companyId,
      displayName,
      userId: userId || null,
      active: active !== false,
    });

    res.status(201).json({ client: presentClient(client) });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'A client profile already exists for this user.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error creating client.');
  }
};

exports.updateClient = async (req, res) => {
  try {
    const client = await findClientInCompany(req.validated.id, req.companyId);
    if (!client) {
      return sendError(res, 404, 'Client not found.', ERROR_CODES.NOT_FOUND);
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
        client[key] = req.validated[key];
      }
    }
    await client.save();

    res.status(200).json({ client: presentClient(client) });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'A client profile already exists for this user.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error updating client.');
  }
};

exports.deleteClient = async (req, res) => {
  try {
    const client = await findClientInCompany(req.params.id, req.companyId);
    if (!client) {
      return sendError(res, 404, 'Client not found.', ERROR_CODES.NOT_FOUND);
    }
    await Locality.deleteMany({ clientId: client._id, companyId: req.companyId });
    await ClientProfile.deleteOne({ _id: client._id });
    res.status(200).json({ message: 'Client deleted.', id: client._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting client.');
  }
};
