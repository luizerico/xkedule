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

async function resolveAppointmentPartyUserIds(appointment) {
  const maidIds = Array.isArray(appointment.maidIds)
    ? appointment.maidIds
    : appointment.maidId
      ? [appointment.maidId]
      : [];
  const [maids, client] = await Promise.all([
    Maid.find({ _id: { $in: maidIds } }).select('userId').lean(),
    Client.findById(appointment.clientId).select('userId').lean(),
  ]);
  return {
    maidUserIds: maids.map((m) => m.userId).filter(Boolean),
    clientUserId: client?.userId || null,
  };
}

function formatAppointmentWhen(appointment) {
  const start = appointment.scheduledStart ? new Date(appointment.scheduledStart) : null;
  if (!start || Number.isNaN(start.getTime())) return 'upcoming';
  return start.toISOString();
}

function appointmentPayload(appointment) {
  const maidIds = Array.isArray(appointment.maidIds)
    ? appointment.maidIds.map(String)
    : appointment.maidId
      ? [String(appointment.maidId)]
      : [];
  return {
    appointmentId: String(appointment._id),
    maidIds,
    maidId: maidIds[0] || null,
    clientId: String(appointment.clientId),
    localityId: String(appointment.localityId),
    status: appointment.status,
    scheduledStart: appointment.scheduledStart,
    scheduledEnd: appointment.scheduledEnd,
  };
}

/**
 * Notify parties for an appointment lifecycle event.
 * @param {'created'|'updated'|'started'|'completed'|'cancelled'|'no_show'|'confirmed'} event
 * @param {object} appointment
 * @param {{ companyName?: string }} [options]
 */
async function notifyAppointmentEvent(event, appointment, options = {}) {
  const companyId = appointment.companyId;
  const when = formatAppointmentWhen(appointment);
  const companyLabel = options.companyName || 'your company';
  const payload = appointmentPayload(appointment);
  const { maidUserIds, clientUserId } = await resolveAppointmentPartyUserIds(appointment);

  /** @type {{ userId: any, type: string, title: string, body: string }[]} */
  const jobs = [];

  if (event === 'created' || event === 'updated') {
    const type =
      event === 'created'
        ? NOTIFICATION_TYPES.APPOINTMENT_CREATED
        : NOTIFICATION_TYPES.APPOINTMENT_UPDATED;
    const verb = event === 'created' ? 'scheduled' : 'updated';
    const title = `Appointment ${verb}`;
    const body = `An appointment was ${verb} for ${when} at ${companyLabel}.`;
    for (const maidUserId of maidUserIds) {
      jobs.push({ userId: maidUserId, type, title, body });
    }
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
  } else if (event === 'confirmed') {
    const type = NOTIFICATION_TYPES.APPOINTMENT_CONFIRMED;
    const title = 'Appointment confirmed';
    const body = `Your appointment on ${when} was confirmed at ${companyLabel}.`;
    for (const maidUserId of maidUserIds) {
      jobs.push({ userId: maidUserId, type, title, body });
    }
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
  } else if (event === 'started' || event === 'completed') {
    const type =
      event === 'started'
        ? NOTIFICATION_TYPES.APPOINTMENT_STARTED
        : NOTIFICATION_TYPES.APPOINTMENT_COMPLETED;
    const verb = event === 'started' ? 'started' : 'completed';
    const title = `Appointment ${verb}`;
    const body = `An appointment ${verb} (${when}) at ${companyLabel}.`;
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
    const staffIds = await resolveStaffUserIds(companyId);
    for (const userId of staffIds) {
      jobs.push({ userId, type, title, body });
    }
  } else if (event === 'cancelled') {
    const type = NOTIFICATION_TYPES.APPOINTMENT_CANCELLED;
    const title = 'Appointment cancelled';
    const body = `An appointment scheduled for ${when} was cancelled at ${companyLabel}.`;
    for (const maidUserId of maidUserIds) {
      jobs.push({ userId: maidUserId, type, title, body });
    }
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
  } else if (event === 'restored') {
    const type = NOTIFICATION_TYPES.APPOINTMENT_UPDATED;
    const title = 'Appointment restored';
    const body = `A cancelled appointment for ${when} was restored at ${companyLabel}.`;
    for (const maidUserId of maidUserIds) {
      jobs.push({ userId: maidUserId, type, title, body });
    }
    if (clientUserId) jobs.push({ userId: clientUserId, type, title, body });
  } else if (event === 'no_show') {
    const type = NOTIFICATION_TYPES.APPOINTMENT_NO_SHOW;
    const title = 'Appointment marked no-show';
    const body = `An appointment scheduled for ${when} was marked no-show at ${companyLabel}.`;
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
  notifyAppointmentEvent,
  resolveStaffUserIds,
  NOTIFICATION_TYPES,
};
