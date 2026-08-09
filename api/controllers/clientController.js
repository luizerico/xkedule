const Client = require('../models/assets/Client');
const Locality = require('../models/assets/Locality');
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

const CLIENT_SORT_FIELDS = new Set(['name', 'active', 'createdAt', 'updatedAt']);

function normalizeSortField(value) {
  return value === 'displayName' ? 'name' : value;
}

function presentClient(client) {
  const doc = typeof client.toObject === 'function' ? client.toObject() : client;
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

async function findClientInCompany(clientId, companyId) {
  const client = await Client.findById(clientId);
  if (!client || !assertSameCompany(client.companyId, companyId)) {
    return null;
  }
  return client;
}

function logClientAction(req, action, client, meta = {}) {
  return recordAction({
    method: req.method,
    path: req.originalUrl || req.path,
    action,
    statusCode: 200,
    username: req.user?.username,
    userId: req.user?._id,
    resourceType: 'CLIENT',
    resourceId: client?._id,
    success: true,
    ipAddress: req.ip,
    userAgent: req.get?.('user-agent'),
    meta: {
      companyId: String(req.companyId || ''),
      ...meta,
    },
  });
}

exports.listClients = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      { ...req.query, sort: normalizeSortField(req.query.sort) },
      CLIENT_SORT_FIELDS,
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

    const total = await Client.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await Client.find(filter)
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
    const { name, userId, active } = req.validated;

    if (userId) {
      const user = await User.findById(userId).select('_id').lean();
      if (!user) {
        return sendError(res, 400, 'Linked user was not found.', { code: 'VALIDATION' });
      }
    }

    const client = await Client.create({
      companyId: req.companyId,
      name,
      userId: userId || null,
      active: active !== false,
      ownerId: req.user._id,
      createdBy: req.user._id,
      updatedBy: req.user._id,
    });

    await logClientAction(req, 'client.create', client, {
      name: client.name,
      linkedUserId: userId ? String(userId) : null,
    });
    if (userId) {
      await logClientAction(req, 'client.link_user', client, { userId: String(userId) });
    }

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

    const previousUserId = client.userId ? String(client.userId) : null;

    if ('userId' in req.validated && req.validated.userId) {
      const user = await User.findById(req.validated.userId).select('_id').lean();
      if (!user) {
        return sendError(res, 400, 'Linked user was not found.', { code: 'VALIDATION' });
      }
    }

    for (const key of ['name', 'active', 'userId']) {
      if (Object.prototype.hasOwnProperty.call(req.validated, key)) {
        client[key] = req.validated[key];
      }
    }
    client.updatedBy = req.user._id;
    await client.save();

    await logClientAction(req, 'client.update', client, {});

    const nextUserId = client.userId ? String(client.userId) : null;
    if ('userId' in req.validated && nextUserId !== previousUserId) {
      if (nextUserId) {
        await logClientAction(req, 'client.link_user', client, { userId: nextUserId });
      } else {
        await logClientAction(req, 'client.unlink_user', client, { previousUserId });
      }
    }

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
    await Client.deleteOne({ _id: client._id });
    await logClientAction(req, 'client.delete', client, {});
    res.status(200).json({ message: 'Client deleted.', id: client._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting client.');
  }
};
