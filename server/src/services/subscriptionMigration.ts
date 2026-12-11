import { BillingOrder } from '../models/BillingOrderModel';
import Payment from '../models/PaymentModel';
import Classroom from '../models/ClassroomModel';
import { entitlements } from './EntitlementService';
import Subscription from '../models/SubscriptionModel';
import UserSubscription from '../models/UserSubscriptionModel';
import { UsageModel } from '../models/UsageModel';
import { PLAN_DEFAULTS } from '../config/plans';
export async function migrateSubscriptions() {
    await Promise.all([Subscription.createIndexes(), BillingOrder.createIndexes(), Payment.createIndexes()]);
    for (const plan of PLAN_DEFAULTS)
        await Subscription.updateOne({ name: plan.name }, { $setOnInsert: plan }, { upsert: true });
    // Fill only missing legacy fields. Existing plan IDs and admin settings remain intact.
    for (const plan of PLAN_DEFAULTS) {
        for (const [field, value] of Object.entries(plan)) {
            if (field === 'name' || field === 'chatSupport') continue;
            const entries = typeof value === 'object' && value !== null
                ? Object.entries(value).map(([child, childValue]) => [`${field}.${child}`, childValue] as const)
                : [[field, value] as const];
            for (const [path, defaultValue] of entries)
                await Subscription.collection.updateOne({ name: plan.name, [path]: { $exists: false } }, { $set: { [path]: defaultValue } });
        }
        await Subscription.collection.updateOne({ name: plan.name, maxPrivateProjects: { $exists: true } }, { $unset: { maxPrivateProjects: '' } });
    }
    await Subscription.updateMany({ 'chatSupport.text': { $exists: false } }, { $set: { 'chatSupport.text': true } });
    await Subscription.updateMany({ 'chatSupport.voice': { $exists: false } }, { $set: { 'chatSupport.voice': true } });
    // Query individual histories only for users who actually have duplicates.
    const duplicates = UserSubscription.aggregate([
        { $match: { isActive: true } },
        { $group: { _id: '$userId', count: { $sum: 1 } } },
        { $match: { count: { $gt: 1 } } },
    ]).allowDiskUse(true).cursor();
    for await (const { _id: userId } of duplicates) {
        const rows = await UserSubscription.find({ userId, isActive: true }).sort({ createdAt: -1 });
        if (rows.length > 1)
            await UserSubscription.updateMany({ _id: { $in: rows.slice(1).map(r => r._id) } }, { $set: { isActive: false } });
    }
    await UserSubscription.collection.createIndex({ userId: 1 }, { unique: true, partialFilterExpression: { isActive: true }, name: 'one_active_subscription' });
    await UsageModel.createIndexes();
    const rooms = await Classroom.find({ status: 'active', expiresAt: { $exists: false } });
    for (const room of rooms) {
        const { plan } = await entitlements.current(String(room.ownerId));
        const deadline = new Date(room.startedAt.getTime() + plan.classroomDurationMinutes * 60000);
        await Classroom.updateOne({ _id: room._id, expiresAt: { $exists: false } }, { $set: { expiresAt: deadline }, ...(room.examPhase === 'started' ? { $min: { examEndsAt: deadline } } : {}) });
    }
}
