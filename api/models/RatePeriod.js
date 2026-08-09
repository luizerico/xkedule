const mongoose = require('mongoose');
const Schema = mongoose.Schema;

/**
 * Maid hourly pay rate over a date range.
 * hourlyRate is a decimal amount in `currency` (e.g. 25.50 USD).
 */
const ratePeriodSchema = new Schema(
  {
    maidId: {
      type: Schema.Types.ObjectId,
      ref: 'MaidProfile',
      required: true,
      index: true,
    },
    companyId: {
      type: Schema.Types.ObjectId,
      ref: 'Company',
      required: true,
      index: true,
    },
    hourlyRate: {
      type: Number,
      required: true,
      min: 0,
    },
    currency: {
      type: String,
      default: 'USD',
      trim: true,
      uppercase: true,
      maxlength: 3,
    },
    effectiveFrom: { type: Date, required: true },
    effectiveTo: { type: Date, default: null },
  },
  { timestamps: true }
);

ratePeriodSchema.index({ maidId: 1, effectiveFrom: -1 });

module.exports = mongoose.model('RatePeriod', ratePeriodSchema);
