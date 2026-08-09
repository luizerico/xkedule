const Visit = require('../models/Visit');
const Maid = require('../models/assets/Maid');
const Client = require('../models/assets/Client');
const Locality = require('../models/assets/Locality');
const Group = require('../models/Group');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
} = require('../utils/listQuery');
const {
  assertSameCompany,
  isStaffProfile,
  isMaidProfile,
  isClientProfile,
} = require('../middleware/companyContext');
const { canTransitionVisitStatus, TERMINAL_STATUSES } = require('../constants/visitStatuses');
const { notifyVisitEvent } = require('../services/notificationService');
const { recordAction } = require('../services/actionLogService');
const { userHasPermission } = require('../services/rbacService');

const VISIT_SORT_FIELDS = new Set([
  'scheduledStart',
  'scheduledEnd',
  'status',
  'createdAt',
  'updatedAt',
]);

const ACTIVE_SCHEDULE_STATUSES = ['SCHEDULED', 'CONFIRMED', 'IN_PROGRESS'];

function presentMaid(doc) {
  if (!doc) return null;
  if (typeof doc === 'object' && doc._id) {
    return {
      _id: doc._id,
      name: doc.name || doc.displayName || '',
      displayName: doc.name || doc.displayName || '',
      userId: doc.userId || null,
    };
  }
  return null;
}

function presentVisit(visit) {
  const doc = typeof visit.toObject === 'function' ? visit.toObject() : visit;

  let maids = [];
  if (Array.isArray(doc.maidIds) && doc.maidIds.length) {
    maids = doc.maidIds.map((m) => presentMaid(m)).filter(Boolean);
  }

  const client =
    doc.clientId && typeof doc.clientId === 'object' && doc.clientId._id
      ? {
          _id: doc.clientId._id,
          name: doc.clientId.name || doc.clientId.displayName || '',
          displayName: doc.clientId.name || doc.clientId.displayName || '',
          userId: doc.clientId.userId || null,
        }
      : null;
  const locality =
    doc.localityId && typeof doc.localityId === 'object' && doc.localityId._id
      ? {
          _id: doc.localityId._id,
          name: doc.localityId.name || doc.localityId.label || '',
          label: doc.localityId.name || doc.localityId.label || '',
          address: doc.localityId.address || '',
        }
      : null;

  const maidIds = maids.length
    ? maids.map((m) => m._id)
    : Array.isArray(doc.maidIds)
      ? doc.maidIds
      : [];

  return {
    _id: doc._id,
    companyId: doc.companyId,
    maidIds,
    maidId: maidIds[0] || null,
    maids,
    maid: maids[0] || null,
    teamGroupId: doc.teamGroupId || null,
    clientId: client ? client._id : doc.clientId,
    localityId: locality ? locality._id : doc.localityId,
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

async function findVisitInCompany(visitId, companyId) {
  const visit = await Visit.findById(visitId);
  if (!visit || !assertSameCompany(visit.companyId, companyId)) {
    return null;
  }
  return visit;
}

async function loadVisitRefs(visit) {
  return Visit.findById(visit._id)
    .populate('maidIds', 'name userId')
    .populate('clientId', 'name userId')
    .populate('localityId', 'name address')
    .lean();
}

function logVisitAction(req, action, visit, meta = {}) {
  return recordAction({
    method: req.method,
    path: req.originalUrl || req.path,
    action,
    statusCode: 200,
    username: req.user?.username,
    userId: req.user?._id,
    resourceType: 'VISIT',
    resourceId: visit?._id,
    success: true,
    ipAddress: req.ip,
    userAgent: req.get?.('user-agent'),
    meta: {
      companyId: String(req.companyId || ''),
      visitId: visit?._id ? String(visit._id) : undefined,
      ...meta,
    },
  });
}

/**
 * Staff (linked or SCHEDULE/VIEW permission) see all; maid/client see own.
 */
async function buildRoleScopeFilter(req) {
  const filter = { companyId: req.companyId };

  if (req.isPlatformAdmin || isStaffProfile(req)) {
    return filter;
  }

  const canView = await userHasPermission(req.user, 'COMPANY:VIEW', {
    resourceId: req.companyId,
  });
  const canSchedule = await userHasPermission(req.user, 'COMPANY:SCHEDULE', {
    resourceId: req.companyId,
  });
  if (canView || canSchedule) {
    return filter;
  }

  if (isMaidProfile(req) && req.companyProfile) {
    filter.maidIds = req.companyProfile._id;
    return filter;
  }

  if (isClientProfile(req) && req.companyProfile) {
    filter.clientId = req.companyProfile._id;
    return filter;
  }

  filter._id = { $in: [] };
  return filter;
}

async function assertVisitAccess(req, visit) {
  if (req.isPlatformAdmin || isStaffProfile(req)) {
    return true;
  }
  const canView = await userHasPermission(req.user, 'COMPANY:VIEW', {
    resourceId: req.companyId,
  });
  if (canView) return true;

  if (isMaidProfile(req) && req.companyProfile) {
    return (visit.maidIds || []).some((id) => String(id) === String(req.companyProfile._id));
  }
  if (isClientProfile(req) && req.companyProfile) {
    return String(visit.clientId) === String(req.companyProfile._id);
  }
  return false;
}

async function resolveMaidIds({ companyId, maidIds, maidId, teamGroupId }) {
  const ids = new Set();

  if (Array.isArray(maidIds)) {
    for (const id of maidIds) {
      if (id) ids.add(String(id));
    }
  }
  if (maidId) ids.add(String(maidId));

  if (teamGroupId) {
    const group = await Group.findById(teamGroupId).lean();
    if (!group) {
      return { error: 'Team group not found.' };
    }
    if (group.companyId && !assertSameCompany(group.companyId, companyId)) {
      return { error: 'Team group does not belong to this company.' };
    }
    for (const mid of group.maidIds || []) {
      ids.add(String(mid));
    }
  }

  if (!ids.size) {
    return { error: 'At least one maid is required.' };
  }

  return { maidIds: [...ids], teamGroupId: teamGroupId || null };
}

async function validateVisitRefs({ companyId, maidIds, clientId, localityId }) {
  const [maids, client, locality] = await Promise.all([
    Maid.find({ _id: { $in: maidIds } }),
    Client.findById(clientId),
    Locality.findById(localityId),
  ]);

  if (maids.length !== maidIds.length) {
    return { error: 'One or more maids were not found.' };
  }
  for (const maid of maids) {
    if (!assertSameCompany(maid.companyId, companyId)) {
      return { error: 'Maid not found in this company.' };
    }
    if (!maid.active) {
      return { error: `Maid "${maid.name}" is inactive.` };
    }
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
  if (!client.active) {
    return { error: 'Client is inactive.' };
  }
  return { maids, client, locality };
}

/**
 * Find overlapping active visits for any of the given maids.
 */
async function findScheduleConflicts({
  companyId,
  maidIds,
  scheduledStart,
  scheduledEnd,
  excludeVisitId = null,
}) {
  const filter = {
    companyId,
    status: { $in: ACTIVE_SCHEDULE_STATUSES },
    maidIds: { $in: maidIds },
    scheduledStart: { $lt: scheduledEnd },
    scheduledEnd: { $gt: scheduledStart },
  };
  if (excludeVisitId) {
    filter._id = { $ne: excludeVisitId };
  }

  const conflicts = await Visit.find(filter)
    .populate('maidIds', 'name userId')
    .populate('clientId', 'name userId')
    .populate('localityId', 'name address')
    .lean();

  return conflicts.map(presentVisit);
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
      filter.maidIds = req.query.maidId;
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
      .populate('maidIds', 'name userId')
      .populate('clientId', 'name userId')
      .populate('localityId', 'name address')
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
    const {
      maidId,
      maidIds,
      teamGroupId,
      clientId,
      localityId,
      scheduledStart,
      scheduledEnd,
      notes,
      status,
    } = req.validated;

    if (scheduledEnd <= scheduledStart) {
      return sendError(res, 400, 'scheduledEnd must be after scheduledStart.', {
        code: 'VALIDATION',
      });
    }

    const resolved = await resolveMaidIds({
      companyId: req.companyId,
      maidIds,
      maidId,
      teamGroupId,
    });
    if (resolved.error) {
      return sendError(res, 400, resolved.error, { code: 'VALIDATION' });
    }

    const refs = await validateVisitRefs({
      companyId: req.companyId,
      maidIds: resolved.maidIds,
      clientId,
      localityId,
    });
    if (refs.error) {
      return sendError(res, 400, refs.error, { code: 'VALIDATION' });
    }

    const conflicts = await findScheduleConflicts({
      companyId: req.companyId,
      maidIds: resolved.maidIds,
      scheduledStart,
      scheduledEnd,
    });
    if (conflicts.length) {
      return res.status(409).json({
        message: 'One or more maids are already booked for this window.',
        code: 'SCHEDULE_CONFLICT',
        conflicts,
      });
    }

    const visit = await Visit.create({
      companyId: req.companyId,
      maidIds: resolved.maidIds,
      teamGroupId: resolved.teamGroupId,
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

    await logVisitAction(req, 'visit.create', visit, {
      maidIds: resolved.maidIds.map(String),
      scheduledStart,
      scheduledEnd,
    });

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

    const before = {
      maidIds: (visit.maidIds || []).map(String),
      scheduledStart: visit.scheduledStart,
      scheduledEnd: visit.scheduledEnd,
      status: visit.status,
    };

    let nextMaidIds = (visit.maidIds || []).map(String);
    let nextTeamGroupId = visit.teamGroupId;

    if (
      'maidIds' in req.validated ||
      'maidId' in req.validated ||
      'teamGroupId' in req.validated
    ) {
      const resolved = await resolveMaidIds({
        companyId: req.companyId,
        maidIds: 'maidIds' in req.validated ? req.validated.maidIds : visit.maidIds,
        maidId: req.validated.maidId,
        teamGroupId:
          'teamGroupId' in req.validated ? req.validated.teamGroupId : visit.teamGroupId,
      });
      if (resolved.error) {
        return sendError(res, 400, resolved.error, { code: 'VALIDATION' });
      }
      nextMaidIds = resolved.maidIds;
      nextTeamGroupId = resolved.teamGroupId;
    }

    const nextClientId = 'clientId' in req.validated ? req.validated.clientId : visit.clientId;
    const nextLocalityId =
      'localityId' in req.validated ? req.validated.localityId : visit.localityId;

    if (
      'maidIds' in req.validated ||
      'maidId' in req.validated ||
      'teamGroupId' in req.validated ||
      'clientId' in req.validated ||
      'localityId' in req.validated
    ) {
      const refs = await validateVisitRefs({
        companyId: req.companyId,
        maidIds: nextMaidIds,
        clientId: nextClientId,
        localityId: nextLocalityId,
      });
      if (refs.error) {
        return sendError(res, 400, refs.error, { code: 'VALIDATION' });
      }
      visit.maidIds = nextMaidIds;
      visit.teamGroupId = nextTeamGroupId;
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

    const scheduleTouched =
      'scheduledStart' in req.validated ||
      'scheduledEnd' in req.validated ||
      'maidIds' in req.validated ||
      'maidId' in req.validated ||
      'teamGroupId' in req.validated;

    if (scheduleTouched) {
      const conflicts = await findScheduleConflicts({
        companyId: req.companyId,
        maidIds: visit.maidIds,
        scheduledStart: visit.scheduledStart,
        scheduledEnd: visit.scheduledEnd,
        excludeVisitId: visit._id,
      });
      if (conflicts.length) {
        return res.status(409).json({
          message: 'One or more maids are already booked for this window.',
          code: 'SCHEDULE_CONFLICT',
          conflicts,
        });
      }
    }

    const previousStatus = visit.status;
    let notifyEvent = 'updated';
    let scheduleChanged =
      scheduleTouched ||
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

    await logVisitAction(req, 'visit.update', visit, {
      before,
      after: {
        maidIds: (visit.maidIds || []).map(String),
        scheduledStart: visit.scheduledStart,
        scheduledEnd: visit.scheduledEnd,
        status: visit.status,
      },
    });

    const populated = await loadVisitRefs(visit);
    res.status(200).json({ visit: presentVisit(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error updating visit.');
  }
};

async function assertCheckInOutAllowed(req, visit) {
  if (!(await assertVisitAccess(req, visit))) {
    return false;
  }
  if (req.isPlatformAdmin || isStaffProfile(req)) {
    return true;
  }
  const canCheckIn = await userHasPermission(req.user, 'COMPANY:CHECK_IN', {
    resourceId: req.companyId,
  });
  if (canCheckIn) return true;
  if (isMaidProfile(req) && req.companyProfile) {
    return (visit.maidIds || []).some((id) => String(id) === String(req.companyProfile._id));
  }
  return false;
}

exports.checkInVisit = async (req, res) => {
  try {
    const visit = await findVisitInCompany(req.params.id, req.companyId);
    if (!visit) {
      return sendError(res, 404, 'Visit not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertCheckInOutAllowed(req, visit))) {
      return sendError(res, 403, 'Forbidden: not allowed to check in this visit.', {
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

    await logVisitAction(req, 'visit.check_in', visit, {
      actualStart: visit.actualStart,
    });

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
    if (!(await assertCheckInOutAllowed(req, visit))) {
      return sendError(res, 403, 'Forbidden: not allowed to check out this visit.', {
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

    await logVisitAction(req, 'visit.check_out', visit, {
      actualStart: visit.actualStart,
      actualEnd: visit.actualEnd,
    });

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

    await logVisitAction(req, 'visit.cancel', visit, {});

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
    const visitId = visit._id;
    await Visit.deleteOne({ _id: visit._id });
    await logVisitAction(req, 'visit.delete', { _id: visitId }, {
      scheduledStart: visit.scheduledStart,
      scheduledEnd: visit.scheduledEnd,
    });
    res.status(200).json({ message: 'Visit deleted.', id: visitId });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting visit.');
  }
};
