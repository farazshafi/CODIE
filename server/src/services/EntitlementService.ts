import {ResourceEvent} from '../models/ResourceEventModel';
import mongoose from 'mongoose';
import Subscription from '../models/SubscriptionModel';
import UserSubscription from '../models/UserSubscriptionModel';
import { UsageModel } from '../models/UsageModel';
import { HttpError } from '../utils/HttpError';
export function usagePeriod(metric: string, now = new Date()) { return now.toISOString().slice(0, metric === 'personalExecutions' ? 10 : 7); }
export class EntitlementService {
    async current(userId: string, session?: mongoose.ClientSession) {
        let sub = await UserSubscription.findOne({ userId, isActive: true }).sort({ createdAt: -1 }).session(session || null);
        const free = await Subscription.findOne({ name: 'Free' }).session(session || null);
        if (!free)
            throw new HttpError(503, 'Subscription plans are unavailable');
        if (sub?.endDate && sub.endDate <= new Date()) {
            // Compare-and-set makes expiry safe against concurrent renewal.
            const next = sub.nextPlan ? await Subscription.findById(sub.nextPlan).session(session || null) : free;
            const now = new Date();
            const paid = next && next.pricePerMonth > 0 && addMonth(sub.endDate) > now;
            sub = await UserSubscription.findOneAndUpdate({ _id: sub._id, isActive: true, endDate: sub.endDate, planId: sub.planId, nextPlan: sub.nextPlan || null }, { $set: { planId: (paid ? next : free)._id, nextPlan: null, startDate: paid ? sub.endDate : now, endDate: paid ? addMonth(sub.endDate) : null, cancelledDate: null, aiUsage: 0 } }, { new: true, session });
            if (!sub)
                return this.current(userId, session);
        }
        if (!sub) {
            try {
                sub = await UserSubscription.findOneAndUpdate({ userId, isActive: true }, { $setOnInsert: { userId, planId: free._id, isActive: true, endDate: null } }, { upsert: true, new: true, session });
            }
            catch (e) {
                if ((e as {
                    code?: number;
                }).code !== 11000)
                    throw e;
                return this.current(userId, session);
            }
        }
        const plan = await Subscription.findById(sub.planId).session(session || null);
        if (!plan)
            throw new HttpError(503, 'Subscription plan is unavailable');
        return { sub, plan };
    }
    async consume(userId: string, metric: 'personalExecutions' | 'classrooms' | 'aiGenerations', session?: mongoose.ClientSession) {
        const { plan } = await this.current(userId, session);
        const limit = metric === 'personalExecutions' ? plan.limits.codeExecutionsPerDay : metric === 'classrooms' ? plan.classroomsPerMonth : plan.aiGenerationsPerMonth;
        const key = { userId, metric, period: usagePeriod(metric) };
        if (limit <= 0)
            throw new HttpError(429, 'Your plan quota has been reached');
        // Initialize separately to avoid upsert/filter races at the limit.
        try {
            await UsageModel.updateOne(key, { $setOnInsert: { ...key, count: 0 } }, { upsert: true, session });
        }
        catch (e) {
            if ((e as {
                code?: number;
            }).code !== 11000)
                throw e;
        }
        const row = await UsageModel.findOneAndUpdate({ ...key, count: { $lt: limit } }, { $inc: { count: 1 } }, { new: true, session });
        if (!row)
            throw new HttpError(429, 'Your ' + metric + ' quota has been reached. Upgrade your plan or wait for the next period.');
        await ResourceEvent.create([{metric,userId}],{session});
        return row;
    }
    async usage(userId: string) { return UsageModel.find({ userId, period: { $in: [usagePeriod('personalExecutions'), usagePeriod('classrooms')] } }); }
}
export function addMonth(date: Date) { const next = new Date(date); const day = next.getUTCDate(); next.setUTCDate(1); next.setUTCMonth(next.getUTCMonth() + 1); next.setUTCDate(Math.min(day, new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate())); return next; }
export const entitlements = new EntitlementService();
