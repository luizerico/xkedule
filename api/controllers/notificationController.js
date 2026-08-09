const Notification = require('../models/Notification');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
} = require('../utils/listQuery');

const NOTIFICATION_SORT_FIELDS = new Set(['createdAt', 'readAt', 'type']);

function presentNotification(doc) {
  const item = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    _id: item._id,
    userId: item.userId,
    companyId: item.companyId,
    type: item.type,
    title: item.title,
    body: item.body || '',
    payload: item.payload || {},
    readAt: item.readAt,
    emailedAt: item.emailedAt,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
  };
}

exports.listNotifications = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      NOTIFICATION_SORT_FIELDS,
      'createdAt'
    );

    const filter = { userId: req.user._id };
    if (req.companyId) {
      filter.companyId = req.companyId;
    }
    if (req.query.unread === 'true') {
      filter.readAt = null;
    } else if (req.query.unread === 'false') {
      filter.readAt = { $ne: null };
    }
    if (req.query.type) {
      filter.type = String(req.query.type).trim();
    }

    const total = await Notification.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);
    const items = await Notification.find(filter)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit)
      .lean();

    res.status(200).json(
      paginatedResponse({
        items: items.map(presentNotification),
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
    return sendServerError(res, error, 'Error listing notifications.');
  }
};

exports.unreadCount = async (req, res) => {
  try {
    const filter = { userId: req.user._id, readAt: null };
    if (req.companyId) {
      filter.companyId = req.companyId;
    }
    const count = await Notification.countDocuments(filter);
    res.status(200).json({ count });
  } catch (error) {
    return sendServerError(res, error, 'Error counting unread notifications.');
  }
};

exports.markRead = async (req, res) => {
  try {
    const notification = await Notification.findOne({
      _id: req.params.id,
      userId: req.user._id,
    });
    if (!notification) {
      return sendError(res, 404, 'Notification not found.', ERROR_CODES.NOT_FOUND);
    }
    if (!notification.readAt) {
      notification.readAt = new Date();
      await notification.save();
    }
    res.status(200).json({ notification: presentNotification(notification) });
  } catch (error) {
    return sendServerError(res, error, 'Error marking notification read.');
  }
};

exports.markAllRead = async (req, res) => {
  try {
    const filter = { userId: req.user._id, readAt: null };
    if (req.companyId) {
      filter.companyId = req.companyId;
    }
    const result = await Notification.updateMany(filter, { $set: { readAt: new Date() } });
    res.status(200).json({
      message: 'Notifications marked read.',
      modifiedCount: result.modifiedCount || 0,
    });
  } catch (error) {
    return sendServerError(res, error, 'Error marking notifications read.');
  }
};
