const Visit = require('../models/Visit');
const MaidProfile = require('../models/MaidProfile');
const ClientProfile = require('../models/ClientProfile');
const Locality = require('../models/Locality');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
} = require('../utils/listQuery');
const { assertSameCompany } = require('../middleware/companyContext');
const { STAFF_ROLES } = require('../constants/companyRoles');
const { canTransitionVisitStatus, TERMINAL_STATUSES } = require('../constants/visitStatuses');
const { notifyVisitEvent } = require('../services/notificationService');

const VISIT_SORT_FIELDS = new Set([
  'scheduledStart',
  'scheduledEnd',
  'status',
  'createdAt',
  'updatedAt',
]);

function presentVisit(visit) {
  const doc = typeof visit.toObject === 'function' ? visit.toObject() : visit;
  const maid =
    doc.maidId && typeof doc.maidId === 'object' && doc.maidId._id
      ? {
          _id: doc.maidId._id,
          displayName: doc.maidId.displayName,
          userId: doc.maidId.userId || null,
        }
      : null;
  const client =
    doc.clientId && typeof doc.clientId === 'object' && doc.clientId._id
      ? {
          _id: doc.clientId._id,
          displayName: doc.clientId.displayName,
          userId: doc.clientId.userId || null,
        }
      : null;
  const locality =
    doc.localityId && typeof doc.localityId === 'object' && doc.localityId._id
      ? {
          _id: doc.localityId._id,
          label: doc.localityId.label,
          address: doc.localityId.address || '',
        }
      : null;

  return {
    _id: doc._id,
    companyId: doc.companyId,
    maidId: maid ? maid._id : doc.maidId,
    clientId: client ? client._id : doc.clientId,
    localityId: locality ? locality._id : doc.localityId,
    maid,
    client,
    locality,
    scheduledStart: doc.scheduledStart,
    scheduledEnd: doc.scheduledEnd,
    actualStart: doc.actualStart,
    actualEnd: doc.actualEnd,
    status: doc.status,
    notes: doc.notes || '',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

function isStaffRole(role) {
  return STAFF_ROLES.includes(String(role || '').toUpperCase());
}

async function findVisitInCompany(visitId, companyId) {
  const visit = await Visit.findById(visitId);
  if (!visit || !assertSameCompany(visit.companyId, companyId)) {
    return null;
  }
  return visit;
}

async function loadVisitRefs(visit) {
  return Visit.findById(visit._id)
    .populate('maidId', 'displayName userId')
    .populate('clientId', 'displayName userId')
    .populate('localityId', 'label address')
    .lean();
}

/**
 * Role-scoped filter: staff see all; maid/client see own linked profiles.
 */
async function buildRoleScopeFilter(req) {
  const filter = { companyId: req.companyId };
  const role = String(req.companyRole || '').toUpperCase();

  if (req.isPlatformAdmin || isStaffRole(role)) {
    return filter;
  }

  if (role === 'MAID') {
    const maid = await MaidProfile.findOne({
      companyId: req.companyId,
      userId: req.user._id,
    })
      .select('_id')
      .lean();
    if (!maid) {
      filter._id = { $in: [] };
      return filter;
    }
    filter.maidId = maid._id;
    return filter;
  }

  if (role === 'CLIENT') {
    const client = await ClientProfile.findOne({
      companyId: req.companyId,
      userId: req.user._id,
    })
      .select('_id')
      .lean();
    if (!client) {
      filter._id = { $in: [] };
      return filter;
    }
    filter.clientId = client._id;
    return filter;
  }

  filter._id = { $in: [] };
  return filter;
}

async function assertVisitAccess(req, visit) {
  if (req.isPlatformAdmin || isStaffRole(req.companyRole)) {
    return true;
  }
  const role = String(req.companyRole || '').toUpperCase();
  if (role === 'MAID') {
    const maid = await MaidProfile.findOne({
      companyId: req.companyId,
      userId: req.user._id,
    })
      .select('_id')
      .lean();
    return maid && String(maid._id) === String(visit.maidId);
  }
  if (role === 'CLIENT') {
    const client = await ClientProfile.findOne({
      companyId: req.companyId,
      userId: req.user._id,
    })
      .select('_id')
      .lean();
    return client && String(client._id) === String(visit.clientId);
  }
  return false;
}

async function validateVisitRefs({ companyId, maidId, clientId, localityId }) {
  const [maid, client, locality] = await Promise.all([
    MaidProfile.findById(maidId),
    ClientProfile.findById(clientId),
    Locality.findById(localityId),
  ]);

  if (!maid || !assertSameCompany(maid.companyId, companyId)) {
    return { error: 'Maid not found in this company.' };
  }
  if (!client || !assertSameCompany(client.companyId, companyId)) {
    return { error: 'Client not found in this company.' };
  }
  if (!locality || !assertSameCompany(locality.companyId, companyId)) {
    return { error: 'Locality not found in this company.' };
  }
  if (String(locality.clientId) !== String(client._id)) {
    return { error: 'Locality does not belong to the selected client.' };
  }
  if (!maid.active) {
    return { error: 'Maid is inactive.' };
  }
  if (!client.active) {
    return { error: 'Client is inactive.' };
  }
  return { maid, client, locality };
}

function companyName(req) {
  return req.company?.name || 'your company';
}

exports.listVisits = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      VISIT_SORT_FIELDS,
      'scheduledStart'
    );

    const filter = await buildRoleScopeFilter(req);

    if (req.query.status) {
      filter.status = String(req.query.status).toUpperCase();
    }
    if (req.query.maidId) {
      filter.maidId = req.query.maidId;
    }
    if (req.query.clientId) {
      filter.clientId = req.query.clientId;
    }
    if (req.query.localityId) {
      filter.localityId = req.query.localityId;
    }
    if (req.query.from || req.query.to) {
      filter.scheduledStart = {};
      if (req.query.from) {
        const from = new Date(req.query.from);
        if (!Number.isNaN(from.getTime())) filter.scheduledStart.$gte = from;
      }
      if (req.query.to) {
        const to = new Date(req.query.to);
        if (!Number.isNaN(to.getTime())) filter.scheduledStart.$lte = to;
      }
      if (!Object.keys(filter.scheduledStart).length) delete filter.scheduledStart;
    }

    const total = await Visit.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await Visit.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .populate('maidId', 'displayName userId')
      .populate('clientId', 'displayName userId')
      .populate('localityId', 'label address')
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: items.map(presentVisit),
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
    return sendServerError(res, error, 'Error listing visits.');
  }
};

exports.getVisit = async (req, res) => {
  try {
    const visit = await findVisitInCompany(req.params.id, req.companyId);
    if (!visit) {
      return sendError(res, 404, 'Visit not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertVisitAccess(req, visit))) {
      return sendError(res, 403, 'Forbidden: not allowed to view this visit.', {
        code: 'FORBIDDEN',
      });
    }
    const populated = await loadVisitRefs(visit);
    res.status(200).json({ visit: presentVisit(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error fetching visit.');
  }
};

exports.createVisit = async (req, res) => {
  try {
    const { maidId, clientId, localityId, scheduledStart, scheduledEnd, notes, status } =
      req.validated;

    if (scheduledEnd <= scheduledStart) {
      return sendError(res, 400, 'scheduledEnd must be after scheduledStart.', {
        code: 'VALIDATION',
      });
    }

    const refs = await validateVisitRefs({
      companyId: req.companyId,
      maidId,
      clientId,
      localityId,
    });
    if (refs.error) {
      return sendError(res, 400, refs.error, { code: 'VALIDATION' });
    }

    const visit = await Visit.create({
      companyId: req.companyId,
      maidId,
      clientId,
      localityId,
      scheduledStart,
      scheduledEnd,
      notes: notes || '',
      status: status || 'SCHEDULED',
    });

    try {
      await notifyVisitEvent('created', visit, { companyName: companyName(req) });
    } catch (notifyErr) {
      console.error('visit create notify failed:', notifyErr.message);
    }

    const populated = await loadVisitRefs(visit);
    res.status(201).json({ visit: presentVisit(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error creating visit.');
  }
};

exports.updateVisit = async (req, res) => {
  try {
    const visit = await findVisitInCompany(req.validated.id, req.companyId);
    if (!visit) {
      return sendError(res, 404, 'Visit not found.', ERROR_CODES.NOT_FOUND);
    }

    if (TERMINAL_STATUSES.includes(visit.status) && !('status' in req.validated)) {
      return sendError(res, 400, `Cannot update a ${visit.status} visit.`, {
        code: 'VALIDATION',
      });
    }

    const nextMaidId = 'maidId' in req.validated ? req.validated.maidId : visit.maidId;
    const nextClientId = 'clientId' in req.validated ? req.validated.clientId : visit.clientId;
    const nextLocalityId =
      'localityId' in req.validated ? req.validated.localityId : visit.localityId;

    if (
      'maidId' in req.validated ||
      'clientId' in req.validated ||
      'localityId' in req.validated
    ) {
      const refs = await validateVisitRefs({
        companyId: req.companyId,
        maidId: nextMaidId,
        clientId: nextClientId,
        localityId: nextLocalityId,
      });
      if (refs.error) {
        return sendError(res, 400, refs.error, { code: 'VALIDATION' });
      }
      visit.maidId = nextMaidId;
      visit.clientId = nextClientId;
      visit.localityId = nextLocalityId;
    }

    if ('scheduledStart' in req.validated) visit.scheduledStart = req.validated.scheduledStart;
    if ('scheduledEnd' in req.validated) visit.scheduledEnd = req.validated.scheduledEnd;
    if ('notes' in req.validated) visit.notes = req.validated.notes;

    if (visit.scheduledEnd <= visit.scheduledStart) {
      return sendError(res, 400, 'scheduledEnd must be after scheduledStart.', {
        code: 'VALIDATION',
      });
    }

    const previousStatus = visit.status;
    let notifyEvent = 'updated';
    let scheduleChanged =
      'scheduledStart' in req.validated ||
      'scheduledEnd' in req.validated ||
      'maidId' in req.validated ||
      'clientId' in req.validated ||
      'localityId' in req.validated;

    if ('status' in req.validated && req.validated.status !== visit.status) {
      const nextStatus = req.validated.status;
      if (!canTransitionVisitStatus(visit.status, nextStatus)) {
        return sendError(
          res,
          400,
          `Cannot transition visit from ${visit.status} to ${nextStatus}.`,
          { code: 'VALIDATION' }
        );
      }
      visit.status = nextStatus;
      if (nextStatus === 'IN_PROGRESS' && !visit.actualStart) {
        visit.actualStart = new Date();
      }
      if (nextStatus === 'COMPLETED' && !visit.actualEnd) {
        visit.actualEnd = new Date();
        if (!visit.actualStart) visit.actualStart = visit.scheduledStart;
      }
      if (nextStatus === 'CANCELLED') notifyEvent = 'cancelled';
      else if (nextStatus === 'NO_SHOW') notifyEvent = 'no_show';
      else if (nextStatus === 'IN_PROGRESS') notifyEvent = 'started';
      else if (nextStatus === 'COMPLETED') notifyEvent = 'completed';
      else if (nextStatus === 'CONFIRMED') notifyEvent = 'confirmed';
      else notifyEvent = 'updated';
    }

    await visit.save();

    const shouldNotify =
      scheduleChanged ||
      previousStatus !== visit.status ||
      ('notes' in req.validated && notifyEvent === 'updated');

    if (shouldNotify) {
      try {
        await notifyVisitEvent(notifyEvent, visit, { companyName: companyName(req) });
      } catch (notifyErr) {
        console.error('visit update notify failed:', notifyErr.message);
      }
    }

    const populated = await loadVisitRefs(visit);
    res.status(200).json({ visit: presentVisit(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error updating visit.');
  }
};

exports.checkInVisit = async (req, res) => {
  try {
    const visit = await findVisitInCompany(req.params.id, req.companyId);
    if (!visit) {
      return sendError(res, 404, 'Visit not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertVisitAccess(req, visit))) {
      return sendError(res, 403, 'Forbidden: not allowed to check in this visit.', {
        code: 'FORBIDDEN',
      });
    }

    const role = String(req.companyRole || '').toUpperCase();
    if (!req.isPlatformAdmin && !isStaffRole(role) && role !== 'MAID') {
      return sendError(res, 403, 'Only staff or the assigned maid can check in.', {
        code: 'FORBIDDEN',
      });
    }

    if (!canTransitionVisitStatus(visit.status, 'IN_PROGRESS')) {
      return sendError(
        res,
        400,
        `Cannot check in a visit with status ${visit.status}.`,
        { code: 'VALIDATION' }
      );
    }

    visit.status = 'IN_PROGRESS';
    visit.actualStart = req.validated?.actualStart || new Date();
    await visit.save();

    try {
      await notifyVisitEvent('started', visit, { companyName: companyName(req) });
    } catch (notifyErr) {
      console.error('visit check-in notify failed:', notifyErr.message);
    }

    const populated = await loadVisitRefs(visit);
    res.status(200).json({ visit: presentVisit(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error checking in visit.');
  }
};

exports.checkOutVisit = async (req, res) => {
  try {
    const visit = await findVisitInCompany(req.params.id, req.companyId);
    if (!visit) {
      return sendError(res, 404, 'Visit not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertVisitAccess(req, visit))) {
      return sendError(res, 403, 'Forbidden: not allowed to check out this visit.', {
        code: 'FORBIDDEN',
      });
    }

    const role = String(req.companyRole || '').toUpperCase();
    if (!req.isPlatformAdmin && !isStaffRole(role) && role !== 'MAID') {
      return sendError(res, 403, 'Only staff or the assigned maid can check out.', {
        code: 'FORBIDDEN',
      });
    }

    if (!canTransitionVisitStatus(visit.status, 'COMPLETED')) {
      return sendError(
        res,
        400,
        `Cannot check out a visit with status ${visit.status}.`,
        { code: 'VALIDATION' }
      );
    }

    visit.status = 'COMPLETED';
    visit.actualEnd = req.validated?.actualEnd || new Date();
    if (!visit.actualStart) {
      visit.actualStart = visit.scheduledStart;
    }
    if (visit.actualEnd < visit.actualStart) {
      return sendError(res, 400, 'actualEnd must be on or after actualStart.', {
        code: 'VALIDATION',
      });
    }
    await visit.save();

    try {
      await notifyVisitEvent('completed', visit, { companyName: companyName(req) });
    } catch (notifyErr) {
      console.error('visit check-out notify failed:', notifyErr.message);
    }

    const populated = await loadVisitRefs(visit);
    res.status(200).json({ visit: presentVisit(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error checking out visit.');
  }
};

exports.cancelVisit = async (req, res) => {
  try {
    const visit = await findVisitInCompany(req.params.id, req.companyId);
    if (!visit) {
      return sendError(res, 404, 'Visit not found.', ERROR_CODES.NOT_FOUND);
    }

    if (visit.status === 'CANCELLED') {
      return sendError(res, 400, 'Visit is already cancelled.', { code: 'VALIDATION' });
    }

    if (!canTransitionVisitStatus(visit.status, 'CANCELLED')) {
      return sendError(
        res,
        400,
        `Cannot cancel a visit with status ${visit.status}.`,
        { code: 'VALIDATION' }
      );
    }

    if ('notes' in (req.validated || {}) && req.validated.notes != null) {
      visit.notes = req.validated.notes;
    }
    visit.status = 'CANCELLED';
    await visit.save();

    try {
      await notifyVisitEvent('cancelled', visit, { companyName: companyName(req) });
    } catch (notifyErr) {
      console.error('visit cancel notify failed:', notifyErr.message);
    }

    const populated = await loadVisitRefs(visit);
    res.status(200).json({ visit: presentVisit(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error cancelling visit.');
  }
};

exports.deleteVisit = async (req, res) => {
  try {
    const visit = await findVisitInCompany(req.params.id, req.companyId);
    if (!visit) {
      return sendError(res, 404, 'Visit not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!['SCHEDULED', 'CANCELLED'].includes(visit.status)) {
      return sendError(res, 400, 'Only SCHEDULED or CANCELLED visits can be deleted.', {
        code: 'VALIDATION',
      });
    }
    await Visit.deleteOne({ _id: visit._id });
    res.status(200).json({ message: 'Visit deleted.', id: visit._id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting visit.');
  }
};
