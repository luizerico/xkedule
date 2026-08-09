const Visit = require('../models/Visit');
const Maid = require('../models/assets/Maid');
const Client = require('../models/assets/Client');
const RatePeriod = require('../models/RatePeriod');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');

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

function visitHours(visit) {
  const start = visit.actualStart || visit.scheduledStart;
  const end = visit.actualEnd || visit.scheduledEnd;
  if (!start || !end) return 0;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return ms / MS_PER_HOUR;
}

function rateForVisit(ratesByMaid, maidId, at) {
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
 * OWNER/STAFF only. Completes visits in [from, to] (by actualEnd, else scheduledEnd).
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

    const visits = await Visit.find(filter)
      .select('maidIds clientId localityId scheduledStart scheduledEnd actualStart actualEnd status')
      .lean();

    const maidIds = [...new Set(visits.flatMap((v) => (v.maidIds || []).map(String)))];
    const clientIds = [...new Set(visits.map((v) => String(v.clientId)))];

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

    for (const visit of visits) {
      const hours = visitHours(visit);
      const at = visit.actualStart || visit.scheduledStart;
      totalHours += hours;

      const crew = Array.isArray(visit.maidIds) && visit.maidIds.length ? visit.maidIds : [null];
      for (const maidId of crew) {
        const rate = maidId ? rateForVisit(ratesByMaid, maidId, at) : null;
        const hourlyRate = rate ? Number(rate.hourlyRate) : 0;
        if (rate?.currency) currency = rate.currency;
        if (!rate) missingRateCount += 1;
        const cost = hours * hourlyRate;
        totalCost += cost;

        const parts = [];
        if (groupByMaid) parts.push(`m:${maidId}`);
        if (groupByClient) parts.push(`c:${visit.clientId}`);
        const key = parts.join('|');

        let row = buckets.get(key);
        if (!row) {
          row = {
            maidId: groupByMaid ? (maidId ? String(maidId) : null) : null,
            maidName: groupByMaid && maidId ? maidNameById.get(String(maidId)) || null : null,
            clientId: groupByClient ? String(visit.clientId) : null,
            clientName: groupByClient ? clientNameById.get(String(visit.clientId)) || null : null,
            visitCount: 0,
            hours: 0,
            cost: 0,
            currency,
          };
          buckets.set(key, row);
        }
        row.visitCount += 1;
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
        visitCount: visits.length,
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
