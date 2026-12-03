import { BillingOrder } from '../models/BillingOrderModel';
import Payment from '../models/PaymentModel';
import Classroom from '../models/ClassroomModel';
import { entitlements } from './EntitlementService';
import Subscription from '../models/SubscriptionModel';
import UserSubscription from '../models/UserSubscriptionModel';
import { UsageModel } from '../models/UsageModel';
import { PLAN_DEFAULTS } from '../config/plans';
export async function migrateSubscriptions() {
    await Promise.all([Subscription.init(), BillingOrder.init(), Payment.init()]);
    for (const plan of PLAN_DEFAULTS)
        await Subscription.updateOne({ name: plan.name }, { $setOnInsert: plan }, { upsert: true });
    // Only convert legacy records; future admin edits are preserved.
    for (const plan of PLAN_DEFAULTS)
        await Subscription.collection.updateOne({ name: plan.name, studentsPerClassroom: { $exists: false } }, { $set: plan, $unset: { maxPrivateProjects: '' } });
    await Subscription.updateMany({}, { $set: { chatSupport: { text: true, voice: true } } });
    const users = await UserSubscription.distinct('userId', { isActive: true });
    for (const userId of users) {
        const rows = await UserSubscription.find({ userId, isActive: true }).sort({ createdAt: -1 });
        if (rows.length > 1)
            await UserSubscription.updateMany({ _id: { $in: rows.slice(1).map(r => r._id) } }, { $set: { isActive: false } });
    }
    await UserSubscription.collection.createIndex({ userId: 1 }, { unique: true, partialFilterExpression: { isActive: true }, name: 'one_active_subscription' });
    await UsageModel.init();
    const rooms = await Classroom.find({ status: 'active', expiresAt: { $exists: false } });
    for (const room of rooms) {
        const { plan } = await entitlements.current(String(room.ownerId));
        const deadline = new Date(room.startedAt.getTime() + plan.classroomDurationMinutes * 60000);
        await Classroom.updateOne({ _id: room._id, expiresAt: { $exists: false } }, { $set: { expiresAt: deadline }, ...(room.examPhase === 'started' ? { $min: { examEndsAt: deadline } } : {}) });
    }
}
