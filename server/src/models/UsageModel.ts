import { Schema, model } from 'mongoose';
const schema = new Schema({ userId: { type: String, required: true }, metric: { type: String, required: true }, period: { type: String, required: true }, count: { type: Number, default: 0 } }, { timestamps: true });
schema.index({ userId: 1, metric: 1, period: 1 }, { unique: true });
export const UsageModel = model('Usage', schema);
