const DEFAULT_WORK_DAY_START = '09:00';
const DEFAULT_WORK_DAY_END = '17:00';

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;

function isValidWorkDayTime(value) {
  return typeof value === 'string' && TIME_RE.test(value.trim());
}

function normalizeWorkDayTime(value, fallback) {
  if (value == null || value === '') return fallback;
  const trimmed = String(value).trim();
  if (!TIME_RE.test(trimmed)) return null;
  return trimmed;
}

function parseWorkDayTime(value, label, { required = false, defaultValue = undefined } = {}) {
  if (value == null || value === '') {
    if (required) {
      const err = new Error(`${label} is required.`);
      err.status = 400;
      throw err;
    }
    return defaultValue === undefined ? undefined : defaultValue;
  }
  const normalized = normalizeWorkDayTime(value, null);
  if (!normalized) {
    const err = new Error(`${label} must be HH:mm (24h).`);
    err.status = 400;
    throw err;
  }
  return normalized;
}

function assertWorkDayOrder(start, end, label = 'Work day') {
  if (start && end && start >= end) {
    const err = new Error(`${label} end must be after start.`);
    err.status = 400;
    throw err;
  }
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toDateKey(date) {
  const d = new Date(date);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function startOfLocalDayFromKey(dateKey) {
  const [y, m, day] = String(dateKey).split('-').map(Number);
  return new Date(y, m - 1, day, 0, 0, 0, 0);
}

function combineDateAndTime(dateKey, hhmm) {
  const [h, min] = String(hhmm).split(':').map(Number);
  const [y, m, day] = String(dateKey).split('-').map(Number);
  return new Date(y, m - 1, day, h, min, 0, 0);
}

/**
 * Calendar days covered by [scheduledStart, scheduledEnd) half-open interval.
 * If end is exactly midnight, last covered day is the previous calendar day.
 */
function coveredDateKeys(scheduledStart, scheduledEnd) {
  const start = new Date(scheduledStart);
  const end = new Date(scheduledEnd);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return [];
  }

  const keys = [];
  let cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
  const endDay = new Date(end.getFullYear(), end.getMonth(), end.getDate());
  if (end.getTime() === endDay.getTime()) {
    endDay.setDate(endDay.getDate() - 1);
  }

  while (cursor.getTime() <= endDay.getTime()) {
    keys.push(toDateKey(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return keys;
}

function effectiveWorkDayHours(appointment, locality) {
  const start =
    normalizeWorkDayTime(appointment?.workDayStart, null) ||
    normalizeWorkDayTime(locality?.workDayStart, null) ||
    DEFAULT_WORK_DAY_START;
  const end =
    normalizeWorkDayTime(appointment?.workDayEnd, null) ||
    normalizeWorkDayTime(locality?.workDayEnd, null) ||
    DEFAULT_WORK_DAY_END;
  return { workDayStart: start, workDayEnd: end };
}

function appointmentMaidIds(appointment) {
  return (appointment?.maidIds || [])
    .map((id) => {
      if (!id) return null;
      if (typeof id === 'object' && id._id) return String(id._id);
      return String(id);
    })
    .filter(Boolean);
}

function plainDailyLog(entry) {
  const plain = typeof entry?.toObject === 'function' ? entry.toObject() : entry || {};
  return {
    date: plain.date,
    maidId: plain.maidId ? String(plain.maidId) : null,
    actualStart: plain.actualStart || null,
    actualEnd: plain.actualEnd || null,
    noShow: Boolean(plain.noShow),
  };
}

function sameMaidId(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return String(a) === String(b);
}

function findDailyLog(appointment, dateKey, maidId = null) {
  const logs = appointment.dailyLogs || [];
  if (maidId) {
    const scoped = logs.find(
      (log) => log.date === dateKey && log.maidId && String(log.maidId) === String(maidId)
    );
    if (scoped) return scoped;
    return logs.find((log) => log.date === dateKey && !log.maidId) || null;
  }
  return (
    logs.find((log) => log.date === dateKey && !log.maidId) ||
    logs.find((log) => log.date === dateKey) ||
    null
  );
}

function upsertDailyLog(appointment, dateKey, patch = {}, maidId = null) {
  const logs = (Array.isArray(appointment.dailyLogs) ? appointment.dailyLogs : []).map(
    plainDailyLog
  );
  const targetMaidId = maidId ? String(maidId) : null;
  let idx = logs.findIndex(
    (entry) => entry.date === dateKey && sameMaidId(entry.maidId, targetMaidId)
  );
  // Prefer migrating a legacy unscoped row when writing for a single maid.
  if (idx < 0 && targetMaidId) {
    const legacyIdx = logs.findIndex((entry) => entry.date === dateKey && !entry.maidId);
    if (legacyIdx >= 0) {
      const maidIds = appointmentMaidIds(appointment);
      if (maidIds.length <= 1) idx = legacyIdx;
    }
  }
  const current =
    idx >= 0
      ? logs[idx]
      : {
          date: dateKey,
          maidId: targetMaidId,
          actualStart: null,
          actualEnd: null,
          noShow: false,
        };
  const next = {
    date: dateKey,
    maidId: targetMaidId || current.maidId || null,
    actualStart: Object.prototype.hasOwnProperty.call(patch, 'actualStart')
      ? patch.actualStart
      : current.actualStart,
    actualEnd: Object.prototype.hasOwnProperty.call(patch, 'actualEnd')
      ? patch.actualEnd
      : current.actualEnd,
    noShow: Object.prototype.hasOwnProperty.call(patch, 'noShow')
      ? Boolean(patch.noShow)
      : current.noShow,
  };
  if (next.noShow) {
    next.actualStart = null;
    next.actualEnd = null;
  }
  if (idx >= 0) logs[idx] = next;
  else logs.push(next);
  logs.sort((a, b) => {
    const byDate = String(a.date).localeCompare(String(b.date));
    if (byDate !== 0) return byDate;
    return String(a.maidId || '').localeCompare(String(b.maidId || ''));
  });
  appointment.dailyLogs = logs;
  if (typeof appointment.markModified === 'function') {
    appointment.markModified('dailyLogs');
  }
  return next;
}

function syncDerivedActualTimes(appointment) {
  const logs = (Array.isArray(appointment.dailyLogs) ? appointment.dailyLogs : []).map(
    plainDailyLog
  );
  const timed = logs.filter((log) => !log.noShow);
  const starts = timed
    .map((log) => (log.actualStart ? new Date(log.actualStart).getTime() : null))
    .filter((t) => t != null)
    .sort((a, b) => a - b);
  const ends = timed
    .map((log) => (log.actualEnd ? new Date(log.actualEnd).getTime() : null))
    .filter((t) => t != null)
    .sort((a, b) => a - b);
  appointment.actualStart = starts.length ? new Date(starts[0]) : null;
  appointment.actualEnd = ends.length ? new Date(ends[ends.length - 1]) : null;
}

function ensureDailyLogsFromLegacy(appointment) {
  if (Array.isArray(appointment.dailyLogs) && appointment.dailyLogs.length) {
    return;
  }
  if (!appointment.actualStart && !appointment.actualEnd) {
    return;
  }
  const dateKey =
    toDateKey(appointment.actualStart || appointment.scheduledStart) ||
    coveredDateKeys(appointment.scheduledStart, appointment.scheduledEnd)[0];
  if (!dateKey) return;
  const maidIds = appointmentMaidIds(appointment);
  appointment.dailyLogs = [
    {
      date: dateKey,
      maidId: maidIds.length === 1 ? maidIds[0] : null,
      actualStart: appointment.actualStart || null,
      actualEnd: appointment.actualEnd || null,
      noShow: false,
    },
  ];
}

function maidDayIsComplete(log) {
  if (!log) return false;
  return Boolean(log.noShow || log.actualEnd);
}

function allCoveredDaysCheckedOut(appointment) {
  const keys = coveredDateKeys(appointment.scheduledStart, appointment.scheduledEnd);
  if (!keys.length) return false;
  const maidIds = appointmentMaidIds(appointment);
  if (!maidIds.length) {
    return keys.every((key) => maidDayIsComplete(findDailyLog(appointment, key)));
  }
  return keys.every((key) =>
    maidIds.every((maidId) => maidDayIsComplete(findDailyLog(appointment, key, maidId)))
  );
}

function allMaidsNoShow(appointment) {
  const keys = coveredDateKeys(appointment.scheduledStart, appointment.scheduledEnd);
  const maidIds = appointmentMaidIds(appointment);
  if (!keys.length || !maidIds.length) return false;
  return maidIds.every((maidId) =>
    keys.every((key) => Boolean(findDailyLog(appointment, key, maidId)?.noShow))
  );
}

function presentDailyLogs(appointment) {
  ensureDailyLogsFromLegacy(appointment);
  const keys = coveredDateKeys(appointment.scheduledStart, appointment.scheduledEnd);
  const maidIds = appointmentMaidIds(appointment);
  const rows = [];
  if (maidIds.length) {
    for (const date of keys) {
      for (const maidId of maidIds) {
        const log = findDailyLog(appointment, date, maidId);
        rows.push({
          date,
          maidId,
          actualStart: log?.noShow ? null : log?.actualStart || null,
          actualEnd: log?.noShow ? null : log?.actualEnd || null,
          noShow: Boolean(log?.noShow),
        });
      }
    }
    return rows;
  }
  return keys.map((date) => {
    const log = findDailyLog(appointment, date);
    return {
      date,
      maidId: null,
      actualStart: log?.actualStart || null,
      actualEnd: log?.actualEnd || null,
      noShow: Boolean(log?.noShow),
    };
  });
}

function sumLogHours(logs) {
  let hours = 0;
  for (const log of logs) {
    if (log.noShow || !log.actualStart || !log.actualEnd) continue;
    const ms = new Date(log.actualEnd).getTime() - new Date(log.actualStart).getTime();
    if (Number.isFinite(ms) && ms > 0) hours += ms / (1000 * 60 * 60);
  }
  return hours;
}

function sumDailyLogHours(appointment) {
  ensureDailyLogsFromLegacy(appointment);
  const logs = (appointment.dailyLogs || []).map(plainDailyLog);
  if (!logs.length) {
    const start = appointment.actualStart || appointment.scheduledStart;
    const end = appointment.actualEnd || appointment.scheduledEnd;
    if (!start || !end) return 0;
    const ms = new Date(end).getTime() - new Date(start).getTime();
    return Number.isFinite(ms) && ms > 0 ? ms / (1000 * 60 * 60) : 0;
  }
  const hasScoped = logs.some((log) => log.maidId);
  return sumLogHours(hasScoped ? logs.filter((log) => log.maidId) : logs);
}

function sumDailyLogHoursForMaid(appointment, maidId) {
  ensureDailyLogsFromLegacy(appointment);
  const logs = (appointment.dailyLogs || []).map(plainDailyLog);
  const scoped = logs.filter((log) => log.maidId && String(log.maidId) === String(maidId));
  if (scoped.length) return sumLogHours(scoped);
  const unscoped = logs.filter((log) => !log.maidId);
  if (unscoped.length) return sumLogHours(unscoped);
  return 0;
}

module.exports = {
  DEFAULT_WORK_DAY_START,
  DEFAULT_WORK_DAY_END,
  isValidWorkDayTime,
  normalizeWorkDayTime,
  parseWorkDayTime,
  assertWorkDayOrder,
  toDateKey,
  startOfLocalDayFromKey,
  combineDateAndTime,
  coveredDateKeys,
  effectiveWorkDayHours,
  findDailyLog,
  upsertDailyLog,
  syncDerivedActualTimes,
  ensureDailyLogsFromLegacy,
  allCoveredDaysCheckedOut,
  allMaidsNoShow,
  presentDailyLogs,
  sumDailyLogHours,
  sumDailyLogHoursForMaid,
  appointmentMaidIds,
};
