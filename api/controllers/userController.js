const User = require('../models/User');
const Group = require('../models/Group');
const bcrypt = require('bcryptjs');
const { assertPasswordPolicy } = require('../utils/passwordPolicy');
const { sendError, sendServerError, ERROR_CODES } = require('../utils/httpErrors');
const { USER_PUBLIC_EXCLUDE, attachUserGroups } = require('../utils/userPresentation');
const { revokeAllUserSessions } = require('../services/sessionService');
const {
  parseListQuery,
  clampPage,
  paginatedResponse,
  textSearchOr,
  escapeRegex,
} = require('../utils/listQuery');

const USER_SORT_FIELDS = new Set([
  'username',
  'email',
  'createdAt',
  'lastLoginAt',
  'isVerified',
  'isLocked',
]);

exports.getAllUsers = async (req, res) => {
  try {
    const { page: rawPage, limit, sortField, sortOrder, orderLabel } = parseListQuery(
      req.query,
      USER_SORT_FIELDS,
      'createdAt'
    );

    const filter = {};
    const qOr = textSearchOr(['username', 'email'], req.query.q);
    if (qOr) filter.$or = qOr;

    if (req.query.username) {
      filter.username = { $regex: escapeRegex(String(req.query.username).trim()), $options: 'i' };
    }
    if (req.query.email) {
      filter.email = { $regex: escapeRegex(String(req.query.email).trim()), $options: 'i' };
    }

    if (req.query.isVerified === 'true' || req.query.isVerified === 'false') {
      filter.isVerified = req.query.isVerified === 'true';
    }
    if (req.query.isLocked === 'true' || req.query.isLocked === 'false') {
      filter.isLocked = req.query.isLocked === 'true';
    }

    const groupId = typeof req.query.groupId === 'string' ? req.query.groupId.trim() : '';
    if (groupId) {
      const group = await Group.findById(groupId).select('members');
      if (!group) {
        return res.status(200).json(
          paginatedResponse({
            items: [],
            total: 0,
            page: 1,
            limit,
            sortField,
            orderLabel,
          })
        );
      }
      const memberIds = [...(group.members || [])];
      filter._id = { $in: memberIds };
    }

    const total = await User.countDocuments(filter);
    const { page, skip } = clampPage(rawPage, total, limit);

    const users = await User.find(filter)
      .select(USER_PUBLIC_EXCLUDE)
      .sort({ [sortField]: sortOrder, _id: sortOrder })
      .skip(skip)
      .limit(limit);

    const withGroups = await attachUserGroups(users);

    res.status(200).json(
      paginatedResponse({
        items: withGroups,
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
    return sendServerError(res, error, 'Error fetching users');
  }
};

exports.getUserById = async (req, res) => {
  try {
    const user = await User.findById(req.params.id).select(USER_PUBLIC_EXCLUDE);
    if (!user) {
      return sendError(res, 404, 'User not found.', ERROR_CODES.NOT_FOUND);
    }
    const withGroups = await attachUserGroups(user);
    res.status(200).json(withGroups);
  } catch (error) {
    return sendServerError(res, error, 'Error fetching user');
  }
};

exports.createUser = async (req, res) => {
  try {
    const { username, email, password } = req.validated || req.body;

    const passwordCheck = assertPasswordPolicy(password);
    if (!passwordCheck.ok) {
      return sendError(res, 400, passwordCheck.message, ERROR_CODES.VALIDATION);
    }

    const existing = await User.findOne({ $or: [{ username }, { email }] });
    if (existing) {
      return sendError(res, 400, 'User or email already exists.', ERROR_CODES.CONFLICT);
    }

    const hashedPassword = await bcrypt.hash(password, 10);
    const user = await User.create({
      username,
      email,
      password: hashedPassword,
      isVerified: true,
    });

    const withGroups = await attachUserGroups(
      await User.findById(user._id).select(USER_PUBLIC_EXCLUDE)
    );

    res.status(201).json(withGroups);
  } catch (error) {
    return sendServerError(res, error, 'Error creating user');
  }
};

const USER_UPDATE_ALLOWED = ['username', 'email', 'isVerified', 'isLocked'];

exports.updateUser = async (req, res) => {
  try {
    const updates = {};
    for (const key of USER_UPDATE_ALLOWED) {
      if (!Object.prototype.hasOwnProperty.call(req.body, key)) continue;
      if (key === 'isVerified' || key === 'isLocked') {
        if (typeof req.body[key] !== 'boolean') {
          return res.status(400).json({ message: `${key} must be a boolean.` });
        }
        updates[key] = req.body[key];
        continue;
      }
      updates[key] = req.body[key];
    }

    if (Object.keys(updates).length === 0) {
      return res.status(400).json({
        message: `No updatable fields provided. Allowed: ${USER_UPDATE_ALLOWED.join(', ')}.`,
      });
    }

    if (Object.prototype.hasOwnProperty.call(updates, 'isVerified')) {
      if (updates.isVerified) {
        updates.verificationTokenHash = null;
        updates.verificationTokenExpiry = null;
      }
    }

    const user = await User.findByIdAndUpdate(req.params.id, updates, {
      returnDocument: 'after',
      runValidators: true,
    }).select(USER_PUBLIC_EXCLUDE);

    if (!user) {
      return sendError(res, 404, 'User not found.', ERROR_CODES.NOT_FOUND);
    }

    if (updates.isVerified === false || updates.isLocked === true) {
      const { recordAction } = require('../services/actionLogService');
      await revokeAllUserSessions(
        user._id,
        updates.isLocked ? 'account_locked' : 'verification_revoked'
      );
      await recordAction({
        method: req.method,
        path: req.originalUrl || req.path,
        action: updates.isLocked ? 'user.lock' : updates.isVerified === false ? 'user.unverify' : 'user.update',
        statusCode: 200,
        username: req.user?.username,
        userId: req.user?._id,
        resourceType: 'USER',
        resourceId: user._id,
        success: true,
        meta: updates,
      });
    } else if (updates.isLocked === false) {
      const { recordAction } = require('../services/actionLogService');
      await recordAction({
        method: req.method,
        path: req.originalUrl || req.path,
        action: 'user.unlock',
        statusCode: 200,
        username: req.user?.username,
        userId: req.user?._id,
        resourceType: 'USER',
        resourceId: user._id,
        success: true,
        meta: updates,
      });
    }

    const withGroups = await attachUserGroups(user);
    res.status(200).json(withGroups);
  } catch (error) {
    return sendServerError(res, error, 'Error updating user');
  }
};

exports.deleteUser = async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.params.id);
    if (!user) {
      return sendError(res, 404, 'User not found.', ERROR_CODES.NOT_FOUND);
    }
    await Group.updateMany({ members: user._id }, { $pull: { members: user._id } });
    await revokeAllUserSessions(user._id, 'user_deleted');
    res.status(200).json({ message: 'User deleted successfully.' });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting user');
  }
};
