import crypto from 'crypto';
import mongoose from 'mongoose';
import { razorpayInstance as razorpay } from '../config/razorpay';
import { ENV } from '../config/env';
import { BillingOrder } from '../models/BillingOrderModel';
import { BillingRequest } from '../models/BillingRequestModel';
import Payment from '../models/PaymentModel';
import Subscription from '../models/SubscriptionModel';
import UserSubscription from '../models/UserSubscriptionModel';
import { entitlements, addMonth } from './EntitlementService';
import { HttpError } from '../utils/HttpError';
export function validSignature(body: string | Buffer, signature: string, secret: string) { if (!secret || !signature || !/^[a-f0-9]{64}$/i.test(signature))
    return false; const expected = crypto.createHmac('sha256', secret).update(body).digest(); return crypto.timingSafeEqual(expected, Buffer.from(signature, 'hex')); }
export function subscriptionChange(current: {
    planId: unknown;
    startDate?: Date;
    endDate?: Date;
    nextPlan?: unknown;
}, oldPrice: number, plan: {
    _id: unknown;
    pricePerMonth: number;
}, now = new Date()) {
    const active = !!current.endDate && current.endDate > now;
    if (active && plan.pricePerMonth < oldPrice)
        return { nextPlan: plan._id, cancelledDate: null };
    return { planId: plan._id, startDate: active && String(current.planId) === String(plan._id) ? current.startDate : now, endDate: addMonth(active && String(current.planId) === String(plan._id) ? current.endDate! : now), nextPlan: null, cancelledDate: null, isActive: true };
}
export class BillingService {
    async create(userId: string, planId: string, idempotencyKey: string) {
        if (!/^[a-zA-Z0-9_-]{16,128}$/.test(idempotencyKey))
            throw new HttpError(400, 'A valid Idempotency-Key header is required');
        if (!mongoose.isValidObjectId(planId))
            throw new HttpError(400, 'Invalid plan');
        const previous = await BillingRequest.findOne({ userId, idempotencyKey });
        if (previous) return this.existingRequest(previous, planId);
        const plan = await Subscription.findOne({ _id: planId, isVisible: true });
        if (!plan || plan.pricePerMonth <= 0)
            throw new HttpError(400, 'Choose a paid available plan');
        const { sub } = await entitlements.current(userId);
        if (sub.nextPlan)
            throw new HttpError(409, 'A plan change is already scheduled');
        const amount = Math.round(plan.pricePerMonth * 100);
        let claim;
        try {
            claim = await BillingRequest.create({ userId, idempotencyKey, planId });
        } catch (error) {
            if ((error as { code?: number }).code !== 11000) throw error;
            const existing = await BillingRequest.findOne({ userId, idempotencyKey });
            if (!existing) throw new HttpError(409, 'Payment request is being created; retry shortly');
            return this.existingRequest(existing, planId);
        }
        try {
            const order = await razorpay.orders.create({ amount, currency: 'INR', receipt: crypto.randomUUID() });
            await BillingOrder.create({ orderId: order.id, userId, planId, amount, currency: 'INR', entitlementSnapshot: plan.toObject() });
            await BillingRequest.updateOne({ _id: claim._id }, { $set: { orderId: order.id, amount, currency: 'INR' } });
            return { id: order.id, amount, currency: 'INR' };
        } catch (error) {
            await BillingRequest.deleteOne({ _id: claim._id, orderId: { $exists: false } });
            throw error;
        }
    }
    private existingRequest(request: { planId: string; orderId?: string; amount?: number; currency?: string }, planId: string) {
        if (request.planId !== planId)
            throw new HttpError(409, 'Idempotency key was already used for another plan');
        if (!request.orderId || request.amount === undefined || !request.currency)
            throw new HttpError(409, 'Payment request is being created; retry shortly');
        return { id: request.orderId, amount: request.amount, currency: request.currency };
    }
    async verify(userId: string, orderId: string, paymentId: string, signature: string) {
        const order = await BillingOrder.findOne({ orderId, userId });
        if (!order)
            throw new HttpError(404, 'Payment order not found');
        if (!validSignature(orderId + '|' + paymentId, signature, ENV.RAZORPAY_SECRET_ID))
            throw new HttpError(400, 'Invalid payment signature');
        return this.settle(orderId, paymentId);
    }
    async settle(orderId: string, paymentId: string) {
        const order = await BillingOrder.findOne({ orderId });
        if (!order)
            throw new HttpError(404, 'Payment order not found');
        if (order.processedAt) {
            if (order.paymentId !== paymentId)
                throw new HttpError(409, 'Order already paid');
            return (await entitlements.current(order.userId)).sub;
        }
        const [payment, remoteOrder] = await Promise.all([razorpay.payments.fetch(paymentId), razorpay.orders.fetch(orderId)]);
        if (payment.order_id !== orderId || payment.status !== 'captured' || Number(payment.amount) !== order.amount || payment.currency !== order.currency || remoteOrder.status !== 'paid' || Number(remoteOrder.amount) !== order.amount)
            throw new HttpError(409, 'Payment is not captured or does not match the order');
        // Ensure the active row exists outside the transaction; transactions serialize competing payments on it.
        await entitlements.current(order.userId);
        const session = await mongoose.startSession();
        try {
            return await session.withTransaction(async () => {
                const currentOrder = await BillingOrder.findOne({ orderId }).session(session);
                if (currentOrder.processedAt)
                    return (await entitlements.current(order.userId, session)).sub;
                const { sub, plan: currentPlan } = await entitlements.current(order.userId, session);
                if (sub.nextPlan)
                    throw new HttpError(409, 'A plan change is already scheduled; contact support about this payment');
                const target = await Subscription.findById(order.planId).session(session);
                if (!target)
                    throw new HttpError(409, 'Purchased plan is unavailable; contact support');
                const change = subscriptionChange(sub, currentPlan.pricePerMonth, { _id: target._id, pricePerMonth: Number((order.entitlementSnapshot as {
                        pricePerMonth?: number;
                    })?.pricePerMonth ?? target.pricePerMonth) });
                const updated = await UserSubscription.findByIdAndUpdate(sub._id, { $set: { ...change, paymentOptions: { paymentTime: new Date(), paymentMethod: 'Razorpay' } } }, { new: true, session });
                await Payment.create([{ userId: order.userId, subscriptionId: order.planId, amount: order.amount / 100, currency: order.currency, paymentStatus: 'completed', transactionId: paymentId }], { session });
                await BillingOrder.updateOne({ _id: order._id, processedAt: { $exists: false } }, { $set: { processedAt: new Date(), paymentId } }, { session });
                return updated;
            });
        }
        finally {
            await session.endSession();
        }
    }
    async webhook(body: Buffer, signature: string) {
        if (!process.env.RAZORPAY_WEBHOOK_SECRET)
            throw new HttpError(503, 'Webhook is not configured');
        if (!validSignature(body, signature, process.env.RAZORPAY_WEBHOOK_SECRET))
            throw new HttpError(400, 'Invalid webhook signature');
        const event = JSON.parse(body.toString());
        if (!['payment.captured', 'order.paid'].includes(event.event))
            return;
        const payment = event.payload?.payment?.entity;
        if (!payment?.order_id || !payment?.id)
            throw new HttpError(400, 'Missing webhook payment');
        // Ignore payments for other applications sharing this Razorpay account.
        if (!await BillingOrder.exists({ orderId: payment.order_id }))
            return;
        await this.settle(payment.order_id, payment.id);
    }
}
export const billing = new BillingService();
