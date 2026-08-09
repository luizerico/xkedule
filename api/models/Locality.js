const mongoose = require('mongoose');
const Schema = mongoose.Schema;

const localitySchema = new Schema(
  {
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    clientId: {
      type: Schema.Types.ObjectId,
      ref: 'ClientProfile',
      required: true,
      index: true,
    },
    label: { type: String, required: true, trim: true, maxlength: 200 },
    address: { type: String, default: '', trim: true, maxlength: 500 },
    notes: { type: String, default: '', trim: true, maxlength: 2000 },
  },
  { timestamps: true }
);

localitySchema.index({ companyId: 1, clientId: 1, label: 1 });

module.exports = mongoose.model('Locality', localitySchema);
