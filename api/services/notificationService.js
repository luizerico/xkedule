const Notification = require('../models/Notification');
const Staff = require('../models/assets/Staff');
const Maid = require('../models/assets/Maid');
const Client = require('../models/assets/Client');
const User = require('../models/User');
const { sendEmail } = require('./emailService');
const { NOTIFICATION_TYPES } = require('../constants/notificationTypes');

/**
 * @param {object} opts
 * @param {string|import('mongoose').Types.ObjectId} opts.userId
 * @param {string|import('mongoose').Types.ObjectId} opts.companyId
 * @param {string} opts.type
 * @param {string} opts.title
 * @param {string} [opts.body]
 * @param {object} [opts.payload]
 * @param {boolean} [opts.email=true]
 */
async function createNotification({
  userId,
  companyId,
  type,
  title,
  body = '',
  payload = {},
  email = true,
}) {
  if (!userId) return null;

  const notification = await Notification.create({
    userId,
    companyId,
    type,
    title,
    body,
    payload,
  });

  if (!email) {
    return notification;
  }

  try {
    const user = await User.findById(userId).select('email username displayName').lean();
    if (user?.email) {
      await sendEmail({
        to: user.email,
        subject: title,
        text: body || title,
      });
      notification.emailedAt = new Date();
      await notification.save();
    }
  } catch (err) {
    console.error('notification email failed:', err.message);
  }

  return notification;
}

async function uniqueUserIds(ids) {
  const seen = new Set();
  const out = [];
  for (const id of ids) {
    if (!id) continue;
    const key = String(id);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(id);
  }
  return out;
}

async function resolveStaffUserIds(companyId) {
  const staff = await Staff.find({
    companyId,
    active: true,
    userId: { $ne: null },
  })
    .select('userId')
    .lean();
  return staff.map((s) => s.userId).filter(Boolean);
}

async function resolveVisitPartyUserIds(visit) {
  const maidIds = Array.isArray(visit.maidIds)
    ? visit.maidIds
    : visit.maidId
      ? [visit.maidId]
      : [];
  const [maids, client] = await Promise.all([
    Maid.find({ _id: { $in: maidIds } }).select('userId').lean(),
    Client.findById(visit.clientId).select('userId').lean(),
  ]);
  return {
    maidUserIds: maids.map((m) => m.userId).filter(Boolean),
    clientUserId: client?.userId || null,
  };
}

function formatVisitWhen(visit) {
  const start = visit.scheduledStart ? new Date(visit.scheduledStart) : null;
  if (!start || Number.isNaN(start.getTime())) return 'upcoming';
  return start.toISOString();
}

function visitPayload(visit) {
  const maidIds = Array.isArray(visit.maidIds)
    ? visit.maidIds.map(String)
    : visit.maidId
      ? [String(visit.maidId)]
      : [];
  return {
    visitId: String(visit._id),
    maidIds,
    maidId: maidIds[0] || null,
    clientId: String(visit.clientId),
    localityId: String(visit.localityId),
    status: visit.status,
    scheduledStart: visit.scheduledStart,
    scheduledEnd: visit.scheduledEnd,
  };
}

/**
 * Notify parties for a visit lifecycle event.
 * @param {'created'|'updated'|'started'|'completed'|'cancelled'|'no_show'|'confirmed'} event
 * @param {object} visit
 * @param {{ companyName?: string }} [options]
 */
async function notifyVisitEvent(event, visit, options = {}) {
  const companyId = visit.companyId;
  const when = formatVisitWhen(visit);
  const companyLabel = options.companyName || 'your company';
  const payload = visitPayload(visit);
  const { maidUserIds, clientUserId } = await resolveVisitPartyUserIds(visit);

  /** @type {{ userId: any, type: string, title: string, body: string }[]} */
  const jobs = [];

  if (event === 'created' || event === 'updated') {
    const type =
      event === 'created' ? NOTIFICATION_TYPES.VISIT_CREATED : NOTIFICATION_TYPES.VISIT_UPDATED;
    const verb = event === 'created' ? 'scheduled' : 'updated';
    const title = `Visit ${verb}`;
    const body = `A visit was ${verb} for ${when} at ${companyLabel}.`;
    for (const maidUserId of maidUserIds) {
      jobs.push({ userId: maidUserId, type, title, body });
    }
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
  } else if (event === 'confirmed') {
    const type = NOTIFICATION_TYPES.VISIT_CONFIRMED;
    const title = 'Visit confirmed';
    const body = `Your visit on ${when} was confirmed at ${companyLabel}.`;
    for (const maidUserId of maidUserIds) {
      jobs.push({ userId: maidUserId, type, title, body });
    }
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
  } else if (event === 'started' || event === 'completed') {
    const type =
      event === 'started' ? NOTIFICATION_TYPES.VISIT_STARTED : NOTIFICATION_TYPES.VISIT_COMPLETED;
    const verb = event === 'started' ? 'started' : 'completed';
    const title = `Visit ${verb}`;
    const body = `A visit ${verb} (${when}) at ${companyLabel}.`;
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
    const staffIds = await resolveStaffUserIds(companyId);
    for (const userId of staffIds) {
      jobs.push({ userId, type, title, body });
    }
  } else if (event === 'cancelled') {
    const type = NOTIFICATION_TYPES.VISIT_CANCELLED;
    const title = 'Visit cancelled';
    const body = `A visit scheduled for ${when} was cancelled at ${companyLabel}.`;
    for (const maidUserId of maidUserIds) {
      jobs.push({ userId: maidUserId, type, title, body });
    }
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
  } else if (event === 'no_show') {
    const type = NOTIFICATION_TYPES.VISIT_NO_SHOW;
    const title = 'Visit marked no-show';
    const body = `A visit scheduled for ${when} was marked no-show at ${companyLabel}.`;
    for (const maidUserId of maidUserIds) {
      jobs.push({ userId: maidUserId, type, title, body });
    }
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
    const staffIds = await resolveStaffUserIds(companyId);
    for (const userId of staffIds) {
      jobs.push({ userId, type, title, body });
    }
  }

  const recipients = await uniqueUserIds(jobs.map((j) => j.userId));
  const byUser = new Map();
  for (const job of jobs) {
    const key = String(job.userId);
    if (!byUser.has(key)) byUser.set(key, job);
  }

  const created = [];
  for (const userId of recipients) {
    const job = byUser.get(String(userId));
    if (!job) continue;
    const notification = await createNotification({
      userId: job.userId,
      companyId,
      type: job.type,
      title: job.title,
      body: job.body,
      payload,
      email: true,
    });
    if (notification) created.push(notification);
  }
  return created;
}

module.exports = {
  createNotification,
  notifyVisitEvent,
  resolveStaffUserIds,
  NOTIFICATION_TYPES,
};
