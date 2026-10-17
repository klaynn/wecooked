const mongoose = require('mongoose');

const targetSchema = new mongoose.Schema({
  installationId: { type: String, required: true, immutable: true },
  token: { type: String, required: true, select: false, immutable: true },
  sessionId: { type: mongoose.Schema.Types.ObjectId, required: true, immutable: true },
  bindingGeneration: { type: Number, required: true, min: 1, immutable: true },
  platform: { type: String, required: true, enum: ['ios', 'android'], immutable: true },
  status: {
    type: String, required: true,
    enum: ['pendingSend', 'sending', 'waitingReceipt', 'providerAccepted',
      'providerRejected', 'suppressed', 'expiredUnsent', 'unknown'],
    default: 'pendingSend',
  },
  sendAttempts: { type: Number, required: true, min: 0, max: 5, default: 0 },
  receiptProbes: { type: Number, required: true, min: 0, max: 24, default: 0 },
  ticketId: { type: String, select: false, default: null },
  acceptedAt: { type: Date, default: null },
  lastAttemptAt: { type: Date, default: null },
  nextReceiptAt: { type: Date, default: null },
  cleanupPending: { type: Boolean, required: true, default: false },
  cleanupAttempts: { type: Number, required: true, min: 0, default: 0 },
  code: { type: String, default: null, maxlength: 64 },
}, { _id: false, strict: 'throw' });

const deliverySchema = new mongoose.Schema({
  notificationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Notification', required: true, immutable: true },
  sourceFollowId: { type: mongoose.Schema.Types.ObjectId, ref: 'CommunityFollow', required: true, immutable: true },
  followerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, select: false, immutable: true },
  recipientId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, immutable: true },
  recipientGeneration: { type: Number, required: true, min: 0, immutable: true },
  pushEligibleAtCreation: { type: Boolean, required: true, immutable: true },
  targets: { type: [targetSchema], required: true, default: [] },
  status: { type: String, required: true, enum: ['pending', 'leased', 'done', 'dead'] },
  nextAttemptAt: { type: Date, default: null },
  leaseToken: { type: String, select: false, default: null },
  leaseUntil: { type: Date, default: null },
  code: { type: String, default: null, maxlength: 64 },
  expiresAt: { type: Date, required: true, immutable: true },
}, { timestamps: { createdAt: true, updatedAt: true }, strict: 'throw', autoIndex: false });

deliverySchema.pre('validate', function validateInitialState() {
  if (!this.isNew) return;
  if (this.targets.length > 500) this.invalidate('targets', 'At most 500 targets may be retained.');
  if (this.status === 'pending' && (!this.pushEligibleAtCreation || this.targets.length === 0 || !this.nextAttemptAt)) {
    this.invalidate('status', 'Pending delivery requires eligible targets and a due time.');
  }
  if ((this.status === 'done' || this.status === 'dead') && this.targets.length !== 0) {
    this.invalidate('status', 'Terminal creation may not retain targets.');
  }
  if (this.createdAt && this.expiresAt > new Date(this.createdAt.getTime() + 90 * 24 * 60 * 60 * 1000)) {
    this.invalidate('expiresAt', 'Delivery expiry cannot exceed inbox retention.');
  }
});

module.exports = mongoose.model('NotificationDelivery', deliverySchema);
