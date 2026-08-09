const { createAssetSchema, registerAssetModel } = require('../Asset');
const { ASSET_TYPE_LABELS } = require('../../constants/assetTypes');
const Schema = require('mongoose').Schema;

const staffSchema = createAssetSchema(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    userId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    active: { type: Boolean, default: true },
  },
  {
    collection: 'staff',
    assetType: ASSET_TYPE_LABELS.STAFF,
    kind: 'STAFF',
  }
);

staffSchema.index({ companyId: 1, name: 1 });
staffSchema.index(
  { companyId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } }
);

module.exports = registerAssetModel('Staff', staffSchema);
