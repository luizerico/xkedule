const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const clientProfileSchema = new Schema(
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
    displayName: { type: String, required: true, trim: true, maxlength: 200 },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

clientProfileSchema.index({ companyId: 1, displayName: 1 });
clientProfileSchema.index(
  { companyId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } }
);

module.exports = mongoose.model('ClientProfile', clientProfileSchema);
