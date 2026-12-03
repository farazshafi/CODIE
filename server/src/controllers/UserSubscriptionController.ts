import {billing} from '../services/BillingService';
import {entitlements} from '../services/EntitlementService';
import {HttpError} from '../utils/HttpError';
import {z} from 'zod';
import { NextFunction, Request, Response } from "express";
import { IUserSubscriptionService } from "../services/interface/IUserSubscriptionService";
import { razorpayInstance } from "../config/razorpay";
import { HttpStatusCode } from "../utils/httpStatusCodes";
import { ApiResponse } from "../utils/ApiResponse";


export class UserSubscriptionController {
    constructor(
        private readonly _userSubscriptionService: IUserSubscriptionService,
    ) { }

    getUserSubscription = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { userId } = req.params
            if(userId!==req.user.id)throw new HttpError(403,"You can only read your own subscription");
            const userPlan = await this._userSubscriptionService.findUserSubscription(userId)
            const userSubsription = await this._userSubscriptionService.getUserSubscription(userId)

            const response = new ApiResponse(HttpStatusCode.OK, {
                text: true,
                voice: true,
                id: userPlan.id, name: userPlan.name,
                pricePerMonth: userPlan.pricePerMonth,
                maxProjects: userPlan.maxProjects,
                maxCollaborators:userPlan.maxCollaborators,
                studentsPerClassroom:userPlan.studentsPerClassroom,
                classroomsPerMonth:userPlan.classroomsPerMonth,
                classroomDurationMinutes:userPlan.classroomDurationMinutes,
                aiGenerationsPerMonth:userPlan.aiGenerationsPerMonth,
                limits:userPlan.limits,
                usage: userId===req.user.id ? await entitlements.usage(userId): [],
                nextPlanId: userSubsription.nextPlan,
                endDate: userSubsription.endDate,
                startDate: userSubsription.startDate,
            }, "Fetched User subscription")
            res.status(response.statusCode).json(response)

        } catch (error) {
            next(error)
        }
    }

    subscribeToPlan = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const {planId}=z.object({planId:z.string().regex(/^[a-f0-9]{24}$/i)}).parse(req.body);
            const order=await billing.create(req.user.id,planId);
            const response = new ApiResponse(HttpStatusCode.CREATED, order, "Payment order created")
            res.status(response.statusCode).json(response)
        } catch (error) {
            next(error)
        }
    }

    verifyPaymentAndUpdateUserSubscription = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body

            const userSub = await this._userSubscriptionService.verifyPaymentAndUpdateUserSubscription(razorpay_order_id, razorpay_payment_id, razorpay_signature, req.user.id, "", 0)

            const response = new ApiResponse(HttpStatusCode.OK, userSub, "Successfully Subscribed To see details navigate to profile.")
            res.status(response.statusCode).json(response)

        } catch (error) {
            next(error)
        }
    }

    downgradeToFree = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const userId = req.user.id
            if (!userId) {
                const response = new ApiResponse(HttpStatusCode.BAD_REQUEST, null, "User id is required")
                res.status(response.statusCode).json(response)
            }

            const userSub = await this._userSubscriptionService.downgradeToFreePlan(userId)

            const response = new ApiResponse(HttpStatusCode.OK, userSub, "Successfully Subscribed To see details navigate to profile.")
            res.status(response.statusCode).json(response)
        } catch (error) {
            next(error)
        }
    }

    getUserAiUsage = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const userId = req.user.id

            const aiUsage = await this._userSubscriptionService.getAiUsage(userId)

            const response = new ApiResponse(HttpStatusCode.OK, aiUsage, "Successfully Fetched ai usage.")
            res.status(response.statusCode).json(response)
        } catch (error) {
            next(error)
        }
    }
}