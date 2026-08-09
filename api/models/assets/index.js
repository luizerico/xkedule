/**
 * Concrete Asset subclasses — each has its own collection.
 */
const Company = require('./Company');
const Client = require('./Client');
const Staff = require('./Staff');
const Maid = require('./Maid');
const Locality = require('./Locality');
const { ASSET_KINDS, ASSET_TYPE_LABELS, ASSET_DISCRIMINATORS } = require('../../constants/assetTypes');

const KIND_MODELS = {
  COMPANY: Company,
  CLIENT: Client,
  STAFF: Staff,
  MAID: Maid,
  LOCALITY: Locality,
};

function modelForKind(kind) {
  const key = String(kind || '').toUpperCase();
  return KIND_MODELS[key] || null;
}

/**
 * Find one asset by id across RBAC asset collections.
 */
async function findAssetById(id) {
  if (!id) return null;
  const results = await Promise.all(
    Object.values(KIND_MODELS).map((Model) => Model.findById(id))
  );
  return results.find(Boolean) || null;
}

/**
 * Find assets across one or more kinds, merge, and optionally sort.
 * @param {object} filter Mongo filter applied to each collection
 * @param {{ kinds?: string[], sort?: Record<string, 1|-1>, populate?: Array<[string, string]> }} options
 */
async function findAssets(filter = {}, options = {}) {
  const kinds = (options.kinds || ASSET_KINDS).map((k) => String(k).toUpperCase());
  const models = kinds.map((k) => KIND_MODELS[k]).filter(Boolean);

  let queries = models.map((Model) => {
    let q = Model.find(filter);
    if (options.populate) {
      for (const [path, select] of options.populate) {
        q = q.populate(path, select);
      }
    }
    return q.lean();
  });

  const batches = await Promise.all(queries.map((q) => q.exec()));
  let rows = batches.flat();

  const sort = options.sort;
  if (sort && Object.keys(sort).length) {
    const [[field, dir]] = Object.entries(sort);
    const factor = dir === 1 || dir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      const av = a[field];
      const bv = b[field];
      if (av === bv) return 0;
      if (av == null) return 1;
      if (bv == null) return -1;
      return av > bv ? factor : -factor;
    });
  }

  return rows;
}

module.exports = {
  Company,
  Client,
  Staff,
  Maid,
  Locality,
  ASSET_KINDS,
  ASSET_TYPE_LABELS,
  ASSET_DISCRIMINATORS,
  KIND_MODELS,
  modelForKind,
  findAssetById,
  findAssets,
};
