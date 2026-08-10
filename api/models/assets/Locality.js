const { createAssetSchema, registerAssetModel } = require('../Asset');
const { ASSET_TYPE_LABELS } = require('../../constants/assetTypes');
const Schema = require('mongoose').Schema;

const localitySchema = createAssetSchema(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    clientId: {
      type: Schema.Types.ObjectId,
      ref: 'Client',
      required: true,
      index: true,
    },
    address: { type: String, default: '', trim: true, maxlength: 500 },
    notes: { type: String, default: '', trim: true, maxlength: 2000 },
    /** Default daily work window (HH:mm, locality-local). */
    workDayStart: {
      type: String,
      default: '09:00',
      trim: true,
      maxlength: 5,
    },
    workDayEnd: {
      type: String,
      default: '17:00',
      trim: true,
      maxlength: 5,
    },
  },
  {
    collection: 'localities',
    assetType: ASSET_TYPE_LABELS.LOCALITY,
    kind: 'LOCALITY',
  }
);

localitySchema.index({ companyId: 1, clientId: 1, name: 1 });

module.exports = registerAssetModel('Locality', localitySchema);
