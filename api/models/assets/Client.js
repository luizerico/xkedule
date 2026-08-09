const { createAssetSchema, registerAssetModel } = require('../Asset');
const { ASSET_TYPE_LABELS } = require('../../constants/assetTypes');
const Schema = require('mongoose').Schema;

const clientSchema = createAssetSchema(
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
    collection: 'clients',
    assetType: ASSET_TYPE_LABELS.CLIENT,
    kind: 'CLIENT',
  }
);

clientSchema.index({ companyId: 1, name: 1 });
clientSchema.index(
  { companyId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } }
);

module.exports = registerAssetModel('Client', clientSchema);
