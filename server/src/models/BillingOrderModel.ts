import { Schema, model } from 'mongoose';
const schema = new Schema({ orderId: { type: String, required: true, unique: true }, userId: { type: String, required: true }, planId: { type: String, required: true }, amount: { type: Number, required: true }, currency: { type: String, default: 'INR' }, processedAt: Date, paymentId: String, entitlementSnapshot: Schema.Types.Mixed }, { timestamps: true });
export const BillingOrder = model('BillingOrder', schema);
