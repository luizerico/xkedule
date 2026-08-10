const Appointment = require('../models/Appointment');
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
const { canTransitionAppointmentStatus } = require('../constants/appointmentStatuses');
const {
  coveredDateKeys,
  toDateKey,
  combineDateAndTime,
  effectiveWorkDayHours,
  upsertDailyLog,
  findDailyLog,
  syncDerivedActualTimes,
  ensureDailyLogsFromLegacy,
  allCoveredDaysCheckedOut,
  allMaidsNoShow,
  presentDailyLogs,
} = require('../utils/workDay');
const { notifyAppointmentEvent } = require('../services/notificationService');
const { recordAction } = require('../services/actionLogService');
const { userHasPermission } = require('../services/rbacService');

const APPOINTMENT_SORT_FIELDS = new Set([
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

function presentAppointment(appointment) {
  const doc = typeof appointment.toObject === 'function' ? appointment.toObject() : appointment;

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
    workDayStart: doc.workDayStart || null,
    workDayEnd: doc.workDayEnd || null,
    dailyLogs: presentDailyLogs(doc),
    actualStart: doc.actualStart,
    actualEnd: doc.actualEnd,
    status: doc.status,
    notes: doc.notes || '',
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

async function findAppointmentInCompany(visitId, companyId) {
  const appointment = await Appointment.findById(visitId);
  if (!appointment || !assertSameCompany(appointment.companyId, companyId)) {
    return null;
  }
  return appointment;
}

async function loadAppointmentRefs(appointment) {
  return Appointment.findById(appointment._id)
    .populate('maidIds', 'name userId')
    .populate('clientId', 'name userId')
    .populate('localityId', 'name address')
    .lean();
}

function logAppointmentAction(req, action, appointment, meta = {}) {
  return recordAction({
    method: req.method,
    path: req.originalUrl || req.path,
    action,
    statusCode: 200,
    username: req.user?.username,
    userId: req.user?._id,
    resourceType: 'APPOINTMENT',
    resourceId: appointment?._id,
    success: true,
    ipAddress: req.ip,
    userAgent: req.get?.('user-agent'),
    meta: {
      companyId: String(req.companyId || ''),
      appointmentId: appointment?._id ? String(appointment._id) : undefined,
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

async function assertAppointmentAccess(req, appointment) {
  if (req.isPlatformAdmin || isStaffProfile(req)) {
    return true;
  }
  const canView = await userHasPermission(req.user, 'COMPANY:VIEW', {
    resourceId: req.companyId,
  });
  if (canView) return true;

  if (isMaidProfile(req) && req.companyProfile) {
    return (appointment.maidIds || []).some((id) => String(id) === String(req.companyProfile._id));
  }
  if (isClientProfile(req) && req.companyProfile) {
    return String(appointment.clientId) === String(req.companyProfile._id);
  }
  return false;
}

async function resolveMaidIds({ companyId, maidIds, maidId, teamGroupId, teamGroupIds }) {
  const ids = new Set();

  if (Array.isArray(maidIds)) {
    for (const id of maidIds) {
      if (id) ids.add(String(id));
    }
  }
  if (maidId) ids.add(String(maidId));

  const groupIds = new Set();
  if (Array.isArray(teamGroupIds)) {
    for (const id of teamGroupIds) {
      if (id) groupIds.add(String(id));
    }
  }
  if (teamGroupId) groupIds.add(String(teamGroupId));

  if (groupIds.size) {
    const groups = await Group.find({ _id: { $in: [...groupIds] } }).lean();
    if (groups.length !== groupIds.size) {
      return { error: 'One or more team groups were not found.' };
    }
    for (const group of groups) {
      if (group.companyId && !assertSameCompany(group.companyId, companyId)) {
        return { error: 'Team group does not belong to this company.' };
      }
      for (const mid of group.maidIds || []) {
        ids.add(String(mid));
      }
    }
  }

  if (!ids.size) {
    return { error: 'At least one maid is required.' };
  }

  const resolvedGroupIds = [...groupIds];
  return {
    maidIds: [...ids],
    teamGroupIds: resolvedGroupIds,
    teamGroupId: resolvedGroupIds.length === 1 ? resolvedGroupIds[0] : null,
  };
}

exports.listTeamGroups = async (req, res) => {
  try {
    const companyId = req.companyId;
    const companyMaids = await Maid.find({ companyId }).select('_id').lean();
    const companyMaidIds = companyMaids.map((m) => m._id);
    const companyMaidSet = new Set(companyMaidIds.map(String));

    const candidates = await Group.find({
      $or: [
        { companyId },
        ...(companyMaidIds.length ? [{ maidIds: { $in: companyMaidIds } }] : []),
      ],
    })
      .select('name description maidIds companyId')
      .sort({ name: 1 })
      .lean();

    const seen = new Set();
    const items = [];
    for (const group of candidates) {
      const id = String(group._id);
      if (seen.has(id)) continue;
      seen.add(id);

      const maidIds = (group.maidIds || [])
        .map(String)
        .filter((maidId) => companyMaidSet.has(maidId));
      if (!maidIds.length) continue;

      items.push({
        _id: group._id,
        name: group.name,
        description: group.description || '',
        maidIds,
        maidCount: maidIds.length,
      });
    }

    res.status(200).json({ items });
  } catch (error) {
    return sendServerError(res, error, 'Error listing team groups.');
  }
};

exports.createTeamGroup = async (req, res) => {
  try {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const maidIdsRaw = Array.isArray(req.body?.maidIds) ? req.body.maidIds : [];
    if (!name) {
      return sendError(res, 400, 'Team group name is required.', ERROR_CODES.VALIDATION);
    }
    if (!maidIdsRaw.length) {
      return sendError(res, 400, 'Select at least one maid for the team group.', ERROR_CODES.VALIDATION);
    }

    const canSchedule = await userHasPermission(req.user, 'COMPANY:SCHEDULE', {
      resourceId: req.companyId,
      allowAnyInstance: true,
    });
    if (!req.isPlatformAdmin && !isStaffProfile(req) && !canSchedule) {
      return sendError(res, 403, 'Forbidden: not allowed to create team groups.', {
        code: 'FORBIDDEN',
      });
    }

    const maidIds = [...new Set(maidIdsRaw.map(String))];
    const maids = await Maid.find({ _id: { $in: maidIds }, companyId: req.companyId, active: true });
    if (maids.length !== maidIds.length) {
      return sendError(res, 400, 'One or more maids were not found in this company.', {
        code: 'VALIDATION',
      });
    }

    const existing = await Group.findOne({ name });
    if (existing) {
      return sendError(res, 409, 'A group with this name already exists.', ERROR_CODES.CONFLICT);
    }

    const group = await Group.create({
      name,
      description,
      companyId: req.companyId,
      maidIds,
      members: [],
    });

    res.status(201).json({
      group: {
        _id: group._id,
        name: group.name,
        description: group.description || '',
        maidIds: (group.maidIds || []).map(String),
        maidCount: (group.maidIds || []).length,
      },
    });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'A group with this name already exists.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error creating team group.');
  }
};

async function assertCanManageTeamGroups(req, res) {
  const canSchedule = await userHasPermission(req.user, 'COMPANY:SCHEDULE', {
    resourceId: req.companyId,
    allowAnyInstance: true,
  });
  if (!req.isPlatformAdmin && !isStaffProfile(req) && !canSchedule) {
    sendError(res, 403, 'Forbidden: not allowed to manage team groups.', {
      code: 'FORBIDDEN',
    });
    return false;
  }
  return true;
}

async function loadCompanyTeamGroup(req, res) {
  const group = await Group.findById(req.params.id);
  if (!group) {
    sendError(res, 404, 'Team group not found.', ERROR_CODES.NOT_FOUND);
    return null;
  }
  if (!group.companyId || String(group.companyId) !== String(req.companyId)) {
    sendError(res, 404, 'Team group not found.', ERROR_CODES.NOT_FOUND);
    return null;
  }
  return group;
}

exports.updateTeamGroup = async (req, res) => {
  try {
    if (!(await assertCanManageTeamGroups(req, res))) return;

    const group = await loadCompanyTeamGroup(req, res);
    if (!group) return;

    const name = String(req.body?.name ?? group.name).trim();
    const description =
      req.body?.description !== undefined
        ? String(req.body.description || '').trim()
        : group.description || '';
    const maidIdsRaw = Array.isArray(req.body?.maidIds) ? req.body.maidIds : null;

    if (!name) {
      return sendError(res, 400, 'Team group name is required.', ERROR_CODES.VALIDATION);
    }

    let maidIds = (group.maidIds || []).map(String);
    if (maidIdsRaw) {
      if (!maidIdsRaw.length) {
        return sendError(res, 400, 'Select at least one maid for the team group.', ERROR_CODES.VALIDATION);
      }
      maidIds = [...new Set(maidIdsRaw.map(String))];
      const maids = await Maid.find({
        _id: { $in: maidIds },
        companyId: req.companyId,
        active: true,
      });
      if (maids.length !== maidIds.length) {
        return sendError(res, 400, 'One or more maids were not found in this company.', {
          code: 'VALIDATION',
        });
      }
    }

    if (name !== group.name) {
      const existing = await Group.findOne({ name, _id: { $ne: group._id } });
      if (existing) {
        return sendError(res, 409, 'A group with this name already exists.', ERROR_CODES.CONFLICT);
      }
    }

    group.name = name;
    group.description = description;
    group.maidIds = maidIds;
    await group.save();

    res.status(200).json({
      group: {
        _id: group._id,
        name: group.name,
        description: group.description || '',
        maidIds: (group.maidIds || []).map(String),
        maidCount: (group.maidIds || []).length,
      },
    });
  } catch (error) {
    if (error?.code === 11000) {
      return sendError(res, 409, 'A group with this name already exists.', ERROR_CODES.CONFLICT);
    }
    return sendServerError(res, error, 'Error updating team group.');
  }
};

exports.deleteTeamGroup = async (req, res) => {
  try {
    if (!(await assertCanManageTeamGroups(req, res))) return;

    const group = await loadCompanyTeamGroup(req, res);
    if (!group) return;

    await Group.findByIdAndDelete(group._id);
    res.status(200).json({ message: 'Team group deleted.' });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting team group.');
  }
};

async function validateAppointmentRefs({ companyId, maidIds, clientId, localityId }) {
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
 * Find overlapping active appointments for any of the given maids.
 */
async function findScheduleConflicts({
  companyId,
  maidIds,
  scheduledStart,
  scheduledEnd,
  excludeAppointmentId = null,
}) {
  const filter = {
    companyId,
    status: { $in: ACTIVE_SCHEDULE_STATUSES },
    maidIds: { $in: maidIds },
    scheduledStart: { $lt: scheduledEnd },
    scheduledEnd: { $gt: scheduledStart },
  };
  if (excludeAppointmentId) {
    filter._id = { $ne: excludeAppointmentId };
  }

  const conflicts = await Appointment.find(filter)
    .populate('maidIds', 'name userId')
    .populate('clientId', 'name userId')
    .populate('localityId', 'name address')
    .lean();

  return conflicts.map(presentAppointment);
}

function companyName(req) {
  return req.company?.name || 'your company';
}

exports.listAppointments = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      APPOINTMENT_SORT_FIELDS,
      'scheduledStart',
      { maxLimit: 500 }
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
      // Include appointments that overlap the visible window (not only those that start in it).
      const from = req.query.from ? new Date(req.query.from) : null;
      const to = req.query.to ? new Date(req.query.to) : null;
      if (from && !Number.isNaN(from.getTime())) {
        filter.scheduledEnd = { ...(filter.scheduledEnd || {}), $gt: from };
      }
      if (to && !Number.isNaN(to.getTime())) {
        filter.scheduledStart = { ...(filter.scheduledStart || {}), $lt: to };
      }
    }

    const total = await Appointment.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await Appointment.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .populate('maidIds', 'name userId')
      .populate('clientId', 'name userId')
      .populate('localityId', 'name address')
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: items.map(presentAppointment),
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
    return sendServerError(res, error, 'Error listing appointments.');
  }
};

exports.getAppointment = async (req, res) => {
  try {
    const appointment = await findAppointmentInCompany(req.params.id, req.companyId);
    if (!appointment) {
      return sendError(res, 404, 'Appointment not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertAppointmentAccess(req, appointment))) {
      return sendError(res, 403, 'Forbidden: not allowed to view this appointment.', {
        code: 'FORBIDDEN',
      });
    }
    const populated = await loadAppointmentRefs(appointment);
    res.status(200).json({ appointment: presentAppointment(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error fetching appointment.');
  }
};

exports.createAppointment = async (req, res) => {
  try {
    const {
      maidId,
      maidIds,
      teamGroupId,
      teamGroupIds,
      clientId,
      localityId,
      scheduledStart,
      scheduledEnd,
      notes,
      status,
      workDayStart,
      workDayEnd,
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
      teamGroupIds,
    });
    if (resolved.error) {
      return sendError(res, 400, resolved.error, { code: 'VALIDATION' });
    }

    const refs = await validateAppointmentRefs({
      companyId: req.companyId,
      maidIds: resolved.maidIds,
      clientId,
      localityId,
    });
    if (refs.error) {
      return sendError(res, 400, refs.error, { code: 'VALIDATION' });
    }

    const defaults = effectiveWorkDayHours({}, refs.locality);
    const nextWorkDayStart =
      workDayStart !== undefined ? workDayStart : defaults.workDayStart;
    const nextWorkDayEnd = workDayEnd !== undefined ? workDayEnd : defaults.workDayEnd;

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

    const appointment = await Appointment.create({
      companyId: req.companyId,
      maidIds: resolved.maidIds,
      teamGroupId: resolved.teamGroupId,
      clientId,
      localityId,
      scheduledStart,
      scheduledEnd,
      workDayStart: nextWorkDayStart,
      workDayEnd: nextWorkDayEnd,
      notes: notes || '',
      status: status || 'SCHEDULED',
    });

    try {
      await notifyAppointmentEvent('created', appointment, { companyName: companyName(req) });
    } catch (notifyErr) {
      console.error('appointment create notify failed:', notifyErr.message);
    }

    await logAppointmentAction(req, 'appointment.create', appointment, {
      maidIds: resolved.maidIds.map(String),
      scheduledStart,
      scheduledEnd,
    });

    const populated = await loadAppointmentRefs(appointment);
    res.status(201).json({ appointment: presentAppointment(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error creating appointment.');
  }
};

exports.updateAppointment = async (req, res) => {
  try {
    const appointment = await findAppointmentInCompany(req.validated.id, req.companyId);
    if (!appointment) {
      return sendError(res, 404, 'Appointment not found.', ERROR_CODES.NOT_FOUND);
    }

    if (['CANCELLED', 'NO_SHOW'].includes(appointment.status) && !('status' in req.validated)) {
      return sendError(res, 400, `Cannot update a ${appointment.status} appointment.`, {
        code: 'VALIDATION',
      });
    }

    const before = {
      maidIds: (appointment.maidIds || []).map(String),
      scheduledStart: appointment.scheduledStart,
      scheduledEnd: appointment.scheduledEnd,
      status: appointment.status,
    };

    let nextMaidIds = (appointment.maidIds || []).map(String);
    let nextTeamGroupId = appointment.teamGroupId;

    if (
      'maidIds' in req.validated ||
      'maidId' in req.validated ||
      'teamGroupId' in req.validated ||
      'teamGroupIds' in req.validated
    ) {
      const resolved = await resolveMaidIds({
        companyId: req.companyId,
        maidIds: 'maidIds' in req.validated ? req.validated.maidIds : appointment.maidIds,
        maidId: req.validated.maidId,
        teamGroupId:
          'teamGroupId' in req.validated ? req.validated.teamGroupId : appointment.teamGroupId,
        teamGroupIds: 'teamGroupIds' in req.validated ? req.validated.teamGroupIds : undefined,
      });
      if (resolved.error) {
        return sendError(res, 400, resolved.error, { code: 'VALIDATION' });
      }
      nextMaidIds = resolved.maidIds;
      nextTeamGroupId = resolved.teamGroupId;
    }

    const nextClientId = 'clientId' in req.validated ? req.validated.clientId : appointment.clientId;
    const nextLocalityId =
      'localityId' in req.validated ? req.validated.localityId : appointment.localityId;

    if (
      'maidIds' in req.validated ||
      'maidId' in req.validated ||
      'teamGroupId' in req.validated ||
      'teamGroupIds' in req.validated ||
      'clientId' in req.validated ||
      'localityId' in req.validated
    ) {
      const refs = await validateAppointmentRefs({
        companyId: req.companyId,
        maidIds: nextMaidIds,
        clientId: nextClientId,
        localityId: nextLocalityId,
      });
      if (refs.error) {
        return sendError(res, 400, refs.error, { code: 'VALIDATION' });
      }
      appointment.maidIds = nextMaidIds;
      appointment.teamGroupId = nextTeamGroupId;
      appointment.clientId = nextClientId;
      appointment.localityId = nextLocalityId;
    }

    if ('scheduledStart' in req.validated) appointment.scheduledStart = req.validated.scheduledStart;
    if ('scheduledEnd' in req.validated) appointment.scheduledEnd = req.validated.scheduledEnd;
    if ('notes' in req.validated) appointment.notes = req.validated.notes;
    if ('workDayStart' in req.validated) appointment.workDayStart = req.validated.workDayStart;
    if ('workDayEnd' in req.validated) appointment.workDayEnd = req.validated.workDayEnd;
    if ('actualStart' in req.validated) appointment.actualStart = req.validated.actualStart;
    if ('actualEnd' in req.validated) appointment.actualEnd = req.validated.actualEnd;

    if (
      appointment.actualStart &&
      appointment.actualEnd &&
      appointment.actualEnd < appointment.actualStart
    ) {
      return sendError(res, 400, 'actualEnd must be on or after actualStart.', {
        code: 'VALIDATION',
      });
    }

    if (appointment.scheduledEnd <= appointment.scheduledStart) {
      return sendError(res, 400, 'scheduledEnd must be after scheduledStart.', {
        code: 'VALIDATION',
      });
    }

    const scheduleTouched =
      'scheduledStart' in req.validated ||
      'scheduledEnd' in req.validated ||
      'maidIds' in req.validated ||
      'maidId' in req.validated ||
      'teamGroupId' in req.validated ||
      'teamGroupIds' in req.validated;

    if (scheduleTouched) {
      const conflicts = await findScheduleConflicts({
        companyId: req.companyId,
        maidIds: appointment.maidIds,
        scheduledStart: appointment.scheduledStart,
        scheduledEnd: appointment.scheduledEnd,
        excludeAppointmentId: appointment._id,
      });
      if (conflicts.length) {
        return res.status(409).json({
          message: 'One or more maids are already booked for this window.',
          code: 'SCHEDULE_CONFLICT',
          conflicts,
        });
      }
    }

    const previousStatus = appointment.status;
    let notifyEvent = 'updated';
    let scheduleChanged =
      scheduleTouched ||
      'clientId' in req.validated ||
      'localityId' in req.validated;

    if ('status' in req.validated && req.validated.status !== appointment.status) {
      const nextStatus = req.validated.status;
      if (!canTransitionAppointmentStatus(appointment.status, nextStatus)) {
        return sendError(
          res,
          400,
          `Cannot transition appointment from ${appointment.status} to ${nextStatus}.`,
          { code: 'VALIDATION' }
        );
      }

      const restoringFromCancelled =
        appointment.status === 'CANCELLED' && nextStatus === 'SCHEDULED';
      const restoringFromCompleted =
        appointment.status === 'COMPLETED' && nextStatus === 'IN_PROGRESS';
      if (restoringFromCancelled) {
        const conflicts = await findScheduleConflicts({
          companyId: req.companyId,
          maidIds: appointment.maidIds,
          scheduledStart: appointment.scheduledStart,
          scheduledEnd: appointment.scheduledEnd,
          excludeAppointmentId: appointment._id,
        });
        if (conflicts.length) {
          return res.status(409).json({
            message: 'One or more maids are already booked for this window.',
            code: 'SCHEDULE_CONFLICT',
            conflicts,
          });
        }
      }

      appointment.status = nextStatus;
      if (nextStatus === 'IN_PROGRESS' && !appointment.actualStart) {
        appointment.actualStart = new Date();
      }
      if (nextStatus === 'COMPLETED' && !appointment.actualEnd) {
        appointment.actualEnd = new Date();
        if (!appointment.actualStart) appointment.actualStart = appointment.scheduledStart;
      }
      if (nextStatus === 'CANCELLED') notifyEvent = 'cancelled';
      else if (nextStatus === 'NO_SHOW') notifyEvent = 'no_show';
      else if (nextStatus === 'IN_PROGRESS') notifyEvent = 'started';
      else if (nextStatus === 'COMPLETED') notifyEvent = 'completed';
      else if (nextStatus === 'CONFIRMED') notifyEvent = 'confirmed';
      else if (restoringFromCancelled || restoringFromCompleted) notifyEvent = 'restored';
      else notifyEvent = 'updated';
    }

    await appointment.save();

    const shouldNotify =
      scheduleChanged ||
      previousStatus !== appointment.status ||
      ('notes' in req.validated && notifyEvent === 'updated');

    if (shouldNotify) {
      try {
        await notifyAppointmentEvent(notifyEvent, appointment, { companyName: companyName(req) });
      } catch (notifyErr) {
        console.error('appointment update notify failed:', notifyErr.message);
      }
    }

    await logAppointmentAction(req, 'appointment.update', appointment, {
      before,
      after: {
        maidIds: (appointment.maidIds || []).map(String),
        scheduledStart: appointment.scheduledStart,
        scheduledEnd: appointment.scheduledEnd,
        status: appointment.status,
      },
    });

    const populated = await loadAppointmentRefs(appointment);
    res.status(200).json({ appointment: presentAppointment(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error updating appointment.');
  }
};

async function assertCheckInOutAllowed(req, appointment) {
  if (!(await assertAppointmentAccess(req, appointment))) {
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
    return (appointment.maidIds || []).some((id) => String(id) === String(req.companyProfile._id));
  }
  return false;
}

/**
 * Resolve which maid an attendance action applies to.
 * Maids default to themselves; single-maid appointments omit maidId; multi-maid requires it.
 */
function resolveAttendanceMaidId(req, appointment, requestedMaidId) {
  const maidIds = (appointment.maidIds || []).map(String);
  const isMaidOnly =
    isMaidProfile(req) && !isStaffProfile(req) && !req.isPlatformAdmin;

  if (requestedMaidId) {
    if (!maidIds.includes(String(requestedMaidId))) {
      return { error: 'Maid is not assigned to this appointment.', status: 400 };
    }
    if (isMaidOnly && String(req.companyProfile._id) !== String(requestedMaidId)) {
      return { error: 'Forbidden: can only update your own attendance.', status: 403 };
    }
    return { maidId: String(requestedMaidId) };
  }

  if (isMaidOnly && req.companyProfile) {
    if (!maidIds.includes(String(req.companyProfile._id))) {
      return { error: 'Forbidden: not assigned to this appointment.', status: 403 };
    }
    return { maidId: String(req.companyProfile._id) };
  }

  if (maidIds.length === 1) {
    return { maidId: maidIds[0] };
  }

  return { error: 'maidId is required when multiple maids are assigned.', status: 400 };
}

exports.checkInAppointment = async (req, res) => {
  try {
    const appointment = await findAppointmentInCompany(req.params.id, req.companyId);
    if (!appointment) {
      return sendError(res, 404, 'Appointment not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertCheckInOutAllowed(req, appointment))) {
      return sendError(res, 403, 'Forbidden: not allowed to check in this appointment.', {
        code: 'FORBIDDEN',
      });
    }

    if (['CANCELLED', 'NO_SHOW', 'COMPLETED'].includes(appointment.status)) {
      return sendError(
        res,
        400,
        `Cannot check in a appointment with status ${appointment.status}.`,
        { code: 'VALIDATION' }
      );
    }

    const resolvedMaid = resolveAttendanceMaidId(req, appointment, req.validated?.maidId);
    if (resolvedMaid.error) {
      return sendError(res, resolvedMaid.status || 400, resolvedMaid.error, {
        code: resolvedMaid.status === 403 ? 'FORBIDDEN' : 'VALIDATION',
      });
    }
    const maidId = resolvedMaid.maidId;

    ensureDailyLogsFromLegacy(appointment);
    const covered = coveredDateKeys(appointment.scheduledStart, appointment.scheduledEnd);
    const dateKey =
      req.validated?.date ||
      toDateKey(req.validated?.actualStart) ||
      toDateKey(new Date()) ||
      covered[0];
    if (!dateKey || !covered.includes(dateKey)) {
      return sendError(res, 400, 'Check-in date must be a day covered by this appointment.', {
        code: 'VALIDATION',
      });
    }

    const existing = findDailyLog(appointment, dateKey, maidId);
    if (existing?.noShow) {
      return sendError(res, 400, 'Cannot check in a maid marked as no-show for this day.', {
        code: 'VALIDATION',
      });
    }

    const wasNotStarted = appointment.status === 'SCHEDULED' || appointment.status === 'CONFIRMED';
    if (wasNotStarted) {
      if (!canTransitionAppointmentStatus(appointment.status, 'IN_PROGRESS')) {
        return sendError(
          res,
          400,
          `Cannot check in a appointment with status ${appointment.status}.`,
          { code: 'VALIDATION' }
        );
      }
      appointment.status = 'IN_PROGRESS';
    }

    const locality = await Locality.findById(appointment.localityId).lean();
    const hours = effectiveWorkDayHours(appointment, locality);
    const actualStart =
      req.validated?.actualStart || combineDateAndTime(dateKey, hours.workDayStart) || new Date();

    upsertDailyLog(appointment, dateKey, { actualStart, noShow: false }, maidId);
    const log = findDailyLog(appointment, dateKey, maidId);
    if (log?.actualEnd && new Date(log.actualEnd) < new Date(actualStart)) {
      return sendError(res, 400, 'actualEnd must be on or after actualStart.', {
        code: 'VALIDATION',
      });
    }
    syncDerivedActualTimes(appointment);
    await appointment.save();

    if (wasNotStarted) {
      try {
        await notifyAppointmentEvent('started', appointment, { companyName: companyName(req) });
      } catch (notifyErr) {
        console.error('appointment check-in notify failed:', notifyErr.message);
      }
    }

    await logAppointmentAction(req, 'appointment.check_in', appointment, {
      date: dateKey,
      maidId,
      actualStart,
    });

    const populated = await loadAppointmentRefs(appointment);
    res.status(200).json({ appointment: presentAppointment(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error checking in appointment.');
  }
};

exports.checkOutAppointment = async (req, res) => {
  try {
    const appointment = await findAppointmentInCompany(req.params.id, req.companyId);
    if (!appointment) {
      return sendError(res, 404, 'Appointment not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertCheckInOutAllowed(req, appointment))) {
      return sendError(res, 403, 'Forbidden: not allowed to check out this appointment.', {
        code: 'FORBIDDEN',
      });
    }

    if (['CANCELLED', 'NO_SHOW'].includes(appointment.status)) {
      return sendError(
        res,
        400,
        `Cannot check out a appointment with status ${appointment.status}.`,
        { code: 'VALIDATION' }
      );
    }
    if (appointment.status === 'SCHEDULED' || appointment.status === 'CONFIRMED') {
      return sendError(res, 400, 'Check in before checking out.', { code: 'VALIDATION' });
    }

    const resolvedMaid = resolveAttendanceMaidId(req, appointment, req.validated?.maidId);
    if (resolvedMaid.error) {
      return sendError(res, resolvedMaid.status || 400, resolvedMaid.error, {
        code: resolvedMaid.status === 403 ? 'FORBIDDEN' : 'VALIDATION',
      });
    }
    const maidId = resolvedMaid.maidId;

    ensureDailyLogsFromLegacy(appointment);
    const covered = coveredDateKeys(appointment.scheduledStart, appointment.scheduledEnd);
    const dateKey =
      req.validated?.date ||
      toDateKey(req.validated?.actualEnd) ||
      toDateKey(new Date()) ||
      covered[covered.length - 1];
    if (!dateKey || !covered.includes(dateKey)) {
      return sendError(res, 400, 'Check-out date must be a day covered by this appointment.', {
        code: 'VALIDATION',
      });
    }

    const existing = findDailyLog(appointment, dateKey, maidId);
    if (existing?.noShow) {
      return sendError(res, 400, 'Cannot check out a maid marked as no-show for this day.', {
        code: 'VALIDATION',
      });
    }

    const locality = await Locality.findById(appointment.localityId).lean();
    const hours = effectiveWorkDayHours(appointment, locality);
    const actualEnd =
      req.validated?.actualEnd || combineDateAndTime(dateKey, hours.workDayEnd) || new Date();
    let actualStart =
      req.validated?.actualStart || findDailyLog(appointment, dateKey, maidId)?.actualStart;
    if (!actualStart) {
      actualStart = combineDateAndTime(dateKey, hours.workDayStart);
    }
    if (new Date(actualEnd) < new Date(actualStart)) {
      return sendError(res, 400, 'actualEnd must be on or after actualStart.', {
        code: 'VALIDATION',
      });
    }

    upsertDailyLog(appointment, dateKey, { actualStart, actualEnd, noShow: false }, maidId);
    syncDerivedActualTimes(appointment);

    const becomingComplete = allCoveredDaysCheckedOut(appointment);
    const becomingNoShow = allMaidsNoShow(appointment);
    const wasInProgress = appointment.status === 'IN_PROGRESS';
    if (becomingNoShow && canTransitionAppointmentStatus(appointment.status, 'NO_SHOW')) {
      appointment.status = 'NO_SHOW';
    } else if (becomingComplete) {
      if (
        appointment.status !== 'COMPLETED' &&
        !canTransitionAppointmentStatus(appointment.status, 'COMPLETED')
      ) {
        return sendError(
          res,
          400,
          `Cannot check out a appointment with status ${appointment.status}.`,
          { code: 'VALIDATION' }
        );
      }
      appointment.status = 'COMPLETED';
    }

    await appointment.save();

    if (becomingNoShow && wasInProgress) {
      try {
        await notifyAppointmentEvent('no_show', appointment, { companyName: companyName(req) });
      } catch (notifyErr) {
        console.error('appointment no-show notify failed:', notifyErr.message);
      }
    } else if (becomingComplete && wasInProgress) {
      try {
        await notifyAppointmentEvent('completed', appointment, { companyName: companyName(req) });
      } catch (notifyErr) {
        console.error('appointment check-out notify failed:', notifyErr.message);
      }
    }

    await logAppointmentAction(req, 'appointment.check_out', appointment, {
      date: dateKey,
      maidId,
      actualStart,
      actualEnd,
      completed: becomingComplete,
    });

    const populated = await loadAppointmentRefs(appointment);
    res.status(200).json({ appointment: presentAppointment(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error checking out appointment.');
  }
};

exports.updateActualTimes = async (req, res) => {
  try {
    const appointment = await findAppointmentInCompany(req.params.id, req.companyId);
    if (!appointment) {
      return sendError(res, 404, 'Appointment not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertCheckInOutAllowed(req, appointment))) {
      return sendError(res, 403, 'Forbidden: not allowed to update check-in/out times.', {
        code: 'FORBIDDEN',
      });
    }

    if (['CANCELLED', 'NO_SHOW'].includes(appointment.status)) {
      return sendError(
        res,
        400,
        `Cannot update check-in/out times for a ${appointment.status} appointment.`,
        { code: 'VALIDATION' }
      );
    }

    const resolvedMaid = resolveAttendanceMaidId(req, appointment, req.validated?.maidId);
    if (resolvedMaid.error) {
      return sendError(res, resolvedMaid.status || 400, resolvedMaid.error, {
        code: resolvedMaid.status === 403 ? 'FORBIDDEN' : 'VALIDATION',
      });
    }
    const maidId = resolvedMaid.maidId;

    ensureDailyLogsFromLegacy(appointment);
    const covered = coveredDateKeys(appointment.scheduledStart, appointment.scheduledEnd);
    const dateKey =
      req.validated?.date ||
      toDateKey(req.validated?.actualStart) ||
      toDateKey(req.validated?.actualEnd) ||
      covered[0];
    if (!dateKey || !covered.includes(dateKey)) {
      return sendError(res, 400, 'Date must be a day covered by this appointment.', {
        code: 'VALIDATION',
      });
    }

    const before = {
      date: dateKey,
      maidId,
      actualStart: findDailyLog(appointment, dateKey, maidId)?.actualStart || null,
      actualEnd: findDailyLog(appointment, dateKey, maidId)?.actualEnd || null,
      noShow: Boolean(findDailyLog(appointment, dateKey, maidId)?.noShow),
    };

    const patch = { noShow: false };
    if ('actualStart' in req.validated) patch.actualStart = req.validated.actualStart;
    if ('actualEnd' in req.validated) patch.actualEnd = req.validated.actualEnd;
    const log = upsertDailyLog(appointment, dateKey, patch, maidId);
    if (log.actualStart && log.actualEnd && new Date(log.actualEnd) < new Date(log.actualStart)) {
      return sendError(res, 400, 'actualEnd must be on or after actualStart.', {
        code: 'VALIDATION',
      });
    }

    syncDerivedActualTimes(appointment);
    if (allMaidsNoShow(appointment) && canTransitionAppointmentStatus(appointment.status, 'NO_SHOW')) {
      appointment.status = 'NO_SHOW';
    } else if (allCoveredDaysCheckedOut(appointment) && appointment.status === 'IN_PROGRESS') {
      appointment.status = 'COMPLETED';
    }
    await appointment.save();

    await logAppointmentAction(req, 'appointment.actual_times', appointment, {
      before,
      after: {
        date: dateKey,
        maidId,
        actualStart: log.actualStart,
        actualEnd: log.actualEnd,
        noShow: log.noShow,
      },
    });

    const populated = await loadAppointmentRefs(appointment);
    res.status(200).json({ appointment: presentAppointment(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error updating check-in/out times.');
  }
};

exports.markMaidNoShow = async (req, res) => {
  try {
    const appointment = await findAppointmentInCompany(req.params.id, req.companyId);
    if (!appointment) {
      return sendError(res, 404, 'Appointment not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!(await assertCheckInOutAllowed(req, appointment))) {
      return sendError(res, 403, 'Forbidden: not allowed to mark no-show on this appointment.', {
        code: 'FORBIDDEN',
      });
    }

    if (['CANCELLED', 'COMPLETED'].includes(appointment.status)) {
      return sendError(
        res,
        400,
        `Cannot mark no-show on a appointment with status ${appointment.status}.`,
        { code: 'VALIDATION' }
      );
    }

    const resolvedMaid = resolveAttendanceMaidId(req, appointment, req.validated?.maidId);
    if (resolvedMaid.error) {
      return sendError(res, resolvedMaid.status || 400, resolvedMaid.error, {
        code: resolvedMaid.status === 403 ? 'FORBIDDEN' : 'VALIDATION',
      });
    }
    const maidId = resolvedMaid.maidId;

    ensureDailyLogsFromLegacy(appointment);
    const covered = coveredDateKeys(appointment.scheduledStart, appointment.scheduledEnd);
    const dateKey = req.validated?.date || toDateKey(new Date()) || covered[0];
    if (!dateKey || !covered.includes(dateKey)) {
      return sendError(res, 400, 'No-show date must be a day covered by this appointment.', {
        code: 'VALIDATION',
      });
    }

    const wasNotStarted = appointment.status === 'SCHEDULED' || appointment.status === 'CONFIRMED';
    upsertDailyLog(appointment, dateKey, { noShow: true, actualStart: null, actualEnd: null }, maidId);
    syncDerivedActualTimes(appointment);

    const becomingNoShow = allMaidsNoShow(appointment);
    const becomingComplete = allCoveredDaysCheckedOut(appointment);

    if (becomingNoShow && canTransitionAppointmentStatus(appointment.status, 'NO_SHOW')) {
      appointment.status = 'NO_SHOW';
    } else if (becomingComplete && canTransitionAppointmentStatus(appointment.status, 'COMPLETED')) {
      appointment.status = 'COMPLETED';
    } else if (wasNotStarted && canTransitionAppointmentStatus(appointment.status, 'IN_PROGRESS')) {
      appointment.status = 'IN_PROGRESS';
    }

    await appointment.save();

    if (appointment.status === 'NO_SHOW') {
      try {
        await notifyAppointmentEvent('no_show', appointment, { companyName: companyName(req) });
      } catch (notifyErr) {
        console.error('appointment maid no-show notify failed:', notifyErr.message);
      }
    }

    await logAppointmentAction(req, 'appointment.maid_no_show', appointment, {
      date: dateKey,
      maidId,
    });

    const populated = await loadAppointmentRefs(appointment);
    res.status(200).json({ appointment: presentAppointment(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error marking maid no-show.');
  }
};

exports.cancelAppointment = async (req, res) => {
  try {
    const appointment = await findAppointmentInCompany(req.params.id, req.companyId);
    if (!appointment) {
      return sendError(res, 404, 'Appointment not found.', ERROR_CODES.NOT_FOUND);
    }

    if (appointment.status === 'CANCELLED') {
      return sendError(res, 400, 'Appointment is already cancelled.', { code: 'VALIDATION' });
    }

    if (!canTransitionAppointmentStatus(appointment.status, 'CANCELLED')) {
      return sendError(
        res,
        400,
        `Cannot cancel a appointment with status ${appointment.status}.`,
        { code: 'VALIDATION' }
      );
    }

    if ('notes' in (req.validated || {}) && req.validated.notes != null) {
      appointment.notes = req.validated.notes;
    }
    appointment.status = 'CANCELLED';
    await appointment.save();

    try {
      await notifyAppointmentEvent('cancelled', appointment, { companyName: companyName(req) });
    } catch (notifyErr) {
      console.error('appointment cancel notify failed:', notifyErr.message);
    }

    await logAppointmentAction(req, 'appointment.cancel', appointment, {});

    const populated = await loadAppointmentRefs(appointment);
    res.status(200).json({ appointment: presentAppointment(populated) });
  } catch (error) {
    return sendServerError(res, error, 'Error cancelling appointment.');
  }
};

exports.deleteAppointment = async (req, res) => {
  try {
    const appointment = await findAppointmentInCompany(req.params.id, req.companyId);
    if (!appointment) {
      return sendError(res, 404, 'Appointment not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!['SCHEDULED', 'CANCELLED'].includes(appointment.status)) {
      return sendError(res, 400, 'Only SCHEDULED or CANCELLED appointments can be deleted.', {
        code: 'VALIDATION',
      });
    }
    const appointmentId = appointment._id;
    await Appointment.deleteOne({ _id: appointment._id });
    await logAppointmentAction(req, 'appointment.delete', { _id: appointmentId }, {
      scheduledStart: appointment.scheduledStart,
      scheduledEnd: appointment.scheduledEnd,
    });
    res.status(200).json({ message: 'Appointment deleted.', id: appointmentId });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting appointment.');
  }
};
