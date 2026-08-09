const { createAssetSchema, registerAssetModel } = require('../Asset');
const { ASSET_TYPE_LABELS } = require('../../constants/assetTypes');
const { COMPANY_STATUSES } = require('../../constants/companyStatuses');

const companySchema = createAssetSchema(
  {
    status: {
      type: String,
      enum: COMPANY_STATUSES,
      default: 'ACTIVE',
      index: true,
    },
    timezone: {
      type: String,
      default: 'UTC',
      trim: true,
      maxlength: 64,
    },
  },
  {
    collection: 'companies',
    assetType: ASSET_TYPE_LABELS.COMPANY,
    kind: 'COMPANY',
  }
);

companySchema.index({ name: 1 });

module.exports = registerAssetModel('Company', companySchema);
