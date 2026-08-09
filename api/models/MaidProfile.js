const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const maidProfileSchema = new Schema(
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

maidProfileSchema.index({ companyId: 1, displayName: 1 });
maidProfileSchema.index(
  { companyId: 1, userId: 1 },
  { unique: true, partialFilterExpression: { userId: { $type: 'objectId' } } }
);

module.exports = mongoose.model('MaidProfile', maidProfileSchema);
