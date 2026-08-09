const {
  modelForKind,
  findAssetById,
  ASSET_KINDS,
} = require('../models/assets');
const { kindToDiscriminator } = require('../constants/assetTypes');
const { sendServerError, sendError, ERROR_CODES } = require('../utils/httpErrors');

function auditFields(userId, existing) {
  if (existing) {
    return { updatedBy: userId };
  }
  return {
    ownerId: userId,
    createdBy: userId,
    updatedBy: userId,
  };
}

/** Generic asset create is disabled — use dedicated domain APIs. */
const CREATE_KINDS = new Set([]);

/**
 * List assets the caller can VIEW across concrete collections.
 */
exports.getAllAssets = async (req, res) => {
  try {
    const { listAccessibleResources } = require('../services/rbacService');

    const kindFilter = req.query.kind
      ? [String(req.query.kind).toUpperCase()]
      : null;

    const kindsToCheck = kindFilter || [...ASSET_KINDS];
    const batches = [];

    for (const kind of kindsToCheck) {
      if (!ASSET_KINDS.includes(kind)) continue;
      const Model = modelForKind(kind);
      if (!Model) continue;

      const access = await listAccessibleResources(req.user, `${kind}:VIEW`);
      const filter = {};
      if (req.query.assetType) filter.assetType = req.query.assetType;

      if (access.all) {
        // no id restriction
      } else if (access.ids.length) {
        filter._id = { $in: access.ids };
      } else {
        continue;
      }

      const rows = await Model.find(filter)
        .populate('createdBy', 'username email')
        .populate('updatedBy', 'username email')
        .populate('ownerId', 'username email')
        .lean();
      batches.push(...rows);
    }

    batches.sort((a, b) => {
      const at = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
      const bt = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
      return bt - at;
    });

    res.status(200).json(batches);
  } catch (error) {
    return sendServerError(res, error, 'Error fetching assets');
  }
};

exports.createAsset = async (req, res) => {
  return sendError(
    res,
    400,
    'Use dedicated APIs (/companies, /clients, /staff, /maids, /localities) to create domain assets.',
    ERROR_CODES.VALIDATION
  );
};

exports.updateAsset = async (req, res) => {
  try {
    const asset = await findAssetById(req.params.id);
    if (!asset) {
      return sendError(res, 404, 'Asset not found.', ERROR_CODES.NOT_FOUND);
    }

    const { name, description } = req.body;
    if (name !== undefined) asset.name = name;
    if (description !== undefined) asset.description = description;
    Object.assign(asset, auditFields(req.user._id, true));
    await asset.save();

    res.status(200).json(asset);
  } catch (error) {
    return sendServerError(res, error, 'Error updating asset');
  }
};

exports.deleteAsset = async (req, res) => {
  try {
    const asset = await findAssetById(req.params.id);
    if (!asset) {
      return sendError(res, 404, 'Asset not found.', ERROR_CODES.NOT_FOUND);
    }
    await asset.deleteOne();
    res.status(200).json({ message: 'Asset deleted.', id: req.params.id });
  } catch (error) {
    return sendServerError(res, error, 'Error deleting asset');
  }
};

exports.getAssetById = async (req, res) => {
  try {
    const asset = await findAssetById(req.params.id);
    if (!asset) {
      return sendError(res, 404, 'Asset not found.', ERROR_CODES.NOT_FOUND);
    }
    res.status(200).json(asset);
  } catch (error) {
    return sendServerError(res, error, 'Error fetching asset');
  }
};

module.exports.CREATE_KINDS = CREATE_KINDS;
module.exports.kindToDiscriminator = kindToDiscriminator;
