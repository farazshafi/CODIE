import { Schema, model } from 'mongoose';

const schema = new Schema({
    userId: { type: String, required: true },
    idempotencyKey: { type: String, required: true },
    planId: { type: String, required: true },
    orderId: String,
    amount: Number,
    currency: String,
}, { timestamps: true });

schema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });

export const BillingRequest = model('BillingRequest', schema);
