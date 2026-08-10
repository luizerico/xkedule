const Appointment = require('../models/Appointment');
const Maid = require('../models/assets/Maid');
const Client = require('../models/assets/Client');
const RatePeriod = require('../models/RatePeriod');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const { sumDailyLogHours, sumDailyLogHoursForMaid } = require('../utils/workDay');

const MS_PER_HOUR = 1000 * 60 * 60;

function parseDate(value, label) {
  if (value == null || value === '') return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) {
    const err = new Error(`Invalid ${label} date.`);
    err.status = 400;
    throw err;
  }
  return d;
}

function appointmentHours(appointment) {
  return sumDailyLogHours(appointment);
}

function rateForAppointment(ratesByMaid, maidId, at) {
  const rates = ratesByMaid.get(String(maidId)) || [];
  const t = new Date(at).getTime();
  for (const rate of rates) {
    const from = new Date(rate.effectiveFrom).getTime();
    const to = rate.effectiveTo ? new Date(rate.effectiveTo).getTime() : null;
    if (t >= from && (to == null || t < to)) {
      return rate;
    }
  }
  return null;
}

function roundMoney(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function roundHours(n) {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

/**
 * Aggregated hours × rate for payroll/cost reports.
 * OWNER/STAFF only. Completes appointments in [from, to] (by actualEnd, else scheduledEnd).
 */
exports.getHoursReport = async (req, res) => {
  try {
    const from = parseDate(req.query.from, 'from');
    const to = parseDate(req.query.to, 'to');
    if (!from || !to) {
      return sendError(res, 400, 'Query params from and to are required (ISO dates).', {
        code: 'VALIDATION',
      });
    }
    if (to < from) {
      return sendError(res, 400, 'to must be on or after from.', { code: 'VALIDATION' });
    }

    const groupByRaw = String(req.query.groupBy || 'maid').toLowerCase();
    const groupByMaid = groupByRaw.includes('maid');
    const groupByClient = groupByRaw.includes('client');
    if (!groupByMaid && !groupByClient) {
      return sendError(res, 400, 'groupBy must include maid and/or client.', {
        code: 'VALIDATION',
      });
    }

    const filter = {
      companyId: req.companyId,
      status: 'COMPLETED',
      $or: [
        { actualEnd: { $gte: from, $lte: to } },
        {
          actualEnd: null,
          scheduledEnd: { $gte: from, $lte: to },
        },
      ],
    };

    if (req.query.maidId) filter.maidIds = req.query.maidId;
    if (req.query.clientId) filter.clientId = req.query.clientId;

    const appointments = await Appointment.find(filter)
      .select('maidIds clientId localityId scheduledStart scheduledEnd actualStart actualEnd status')
      .lean();

    const maidIds = [...new Set(appointments.flatMap((v) => (v.maidIds || []).map(String)))];
    const clientIds = [...new Set(appointments.map((v) => String(v.clientId)))];

    const [maids, clients, rates] = await Promise.all([
      Maid.find({ _id: { $in: maidIds }, companyId: req.companyId })
        .select('name')
        .lean(),
      Client.find({ _id: { $in: clientIds }, companyId: req.companyId })
        .select('name')
        .lean(),
      RatePeriod.find({ companyId: req.companyId, maidId: { $in: maidIds } })
        .sort({ effectiveFrom: -1 })
        .lean(),
    ]);

    const maidNameById = new Map(maids.map((m) => [String(m._id), m.name]));
    const clientNameById = new Map(clients.map((c) => [String(c._id), c.name]));
    const ratesByMaid = new Map();
    for (const rate of rates) {
      const key = String(rate.maidId);
      if (!ratesByMaid.has(key)) ratesByMaid.set(key, []);
      ratesByMaid.get(key).push(rate);
    }

    const buckets = new Map();
    let totalHours = 0;
    let totalCost = 0;
    let missingRateCount = 0;
    let currency = 'USD';

    for (const appointment of appointments) {
      const at = appointment.actualStart || appointment.scheduledStart;

      const crew =
        Array.isArray(appointment.maidIds) && appointment.maidIds.length
          ? appointment.maidIds
          : [null];
      for (const maidId of crew) {
        const hours = maidId
          ? sumDailyLogHoursForMaid(appointment, maidId)
          : appointmentHours(appointment);
        totalHours += hours;
        const rate = maidId ? rateForAppointment(ratesByMaid, maidId, at) : null;
        const hourlyRate = rate ? Number(rate.hourlyRate) : 0;
        if (rate?.currency) currency = rate.currency;
        if (!rate) missingRateCount += 1;
        const cost = hours * hourlyRate;
        totalCost += cost;

        const parts = [];
        if (groupByMaid) parts.push(`m:${maidId}`);
        if (groupByClient) parts.push(`c:${appointment.clientId}`);
        const key = parts.join('|');

        let row = buckets.get(key);
        if (!row) {
          row = {
            maidId: groupByMaid ? (maidId ? String(maidId) : null) : null,
            maidName: groupByMaid && maidId ? maidNameById.get(String(maidId)) || null : null,
            clientId: groupByClient ? String(appointment.clientId) : null,
            clientName: groupByClient
              ? clientNameById.get(String(appointment.clientId)) || null
              : null,
            appointmentCount: 0,
            hours: 0,
            cost: 0,
            currency,
          };
          buckets.set(key, row);
        }
        row.appointmentCount += 1;
        row.hours += hours;
        row.cost += cost;
      }
    }

    const rows = [...buckets.values()]
      .map((row) => ({
        ...row,
        hours: roundHours(row.hours),
        cost: roundMoney(row.cost),
      }))
      .sort((a, b) => {
        const an = (a.maidName || a.clientName || '').localeCompare(b.maidName || b.clientName || '');
        if (an !== 0) return an;
        return String(a.clientName || '').localeCompare(String(b.clientName || ''));
      });

    res.status(200).json({
      from: from.toISOString(),
      to: to.toISOString(),
      groupBy: groupByRaw,
      currency,
      totals: {
        appointmentCount: appointments.length,
        hours: roundHours(totalHours),
        cost: roundMoney(totalCost),
        missingRateCount,
      },
      rows,
    });
  } catch (error) {
    if (error?.status === 400) {
      return sendError(res, 400, error.message, ERROR_CODES.VALIDATION);
    }
    return sendServerError(res, error, 'Error building hours report.');
  }
};
