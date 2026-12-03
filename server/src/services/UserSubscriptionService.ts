import {billing} from './BillingService';
import {entitlements} from './EntitlementService';
import UserSubscriptionModel from '../models/UserSubscriptionModel';
import mongoose from "mongoose";
import { ISubscription } from "../models/SubscriptionModel";
import { ISubscriptionRepository } from "../repositories/interface/ISubscriptionRepository";
import { IUserSubscriptionRepository } from "../repositories/interface/IUserSubscriptionRepository";
import { HttpError } from "../utils/HttpError";
import { IUserSubscriptionService } from "./interface/IUserSubscriptionService";
import { ENV } from "../config/env";
import * as crypto from "crypto";
import { IUserSubscription } from "../models/UserSubscriptionModel";
import { IMailService } from "./interface/IMailService";
import { IUserRepository } from "../repositories/interface/IUserRepository";
import { IPaymentService } from "./interface/IPaymentService";
import { GetSubscriptionHistoryResult } from "../repositories/UserSubscriptionRepository";


export class UserSubscriptionService implements IUserSubscriptionService {
    constructor(
        private readonly _userSubscriptionRepo: IUserSubscriptionRepository,
        private readonly _subscriptionRepo: ISubscriptionRepository,
        private readonly _mailService: IMailService,
        private readonly _userRepository: IUserRepository,
        private readonly _paymentService: IPaymentService,
    ) { }

    async findUserSubscription(userId: string): Promise<ISubscription> {
        try {
            return (await entitlements.current(userId)).plan

        } catch (error) {
            if (error instanceof HttpError) {
                throw error
            }
            throw new HttpError(500, "Server error ,While Finding subscription")
        }

    }

    async getUserSubscription(userId: string): Promise<IUserSubscription> {
        try {
            return (await entitlements.current(userId)).sub

        } catch (error) {
            if (error instanceof HttpError) {
                throw error
            }
            throw new HttpError(500, "Server error ,While Finding subscription")
        }

    }

    async verifyPaymentAndUpdateUserSubscription(orderId:string,paymentId:string,signature:string,userId:string,_planId:string,_amount:number):Promise<IUserSubscription>{return billing.verify(userId,orderId,paymentId,signature);}
    async applyDowngrade():Promise<void>{const rows=await UserSubscriptionModel.find({isActive:true,endDate:{$lte:new Date()}});for(const row of rows)await entitlements.current(String(row.userId));}
    async downgradeToFreePlan(userId:string):Promise<IUserSubscription>{
      const {sub,plan}=await entitlements.current(userId);
      if(plan.name==='Free')return sub;
      if(sub.nextPlan)throw new HttpError(409,'A plan change is already scheduled');
      const free=await this._subscriptionRepo.findOne({name:'Free'});
      const updated=await UserSubscriptionModel.findOneAndUpdate({_id:sub._id,isActive:true,nextPlan:null,endDate:sub.endDate,planId:sub.planId},{$set:{nextPlan:free._id,cancelledDate:new Date()}},{new:true});
      if(!updated)throw new HttpError(409,'Subscription changed; refresh and retry');return updated;
    }

    async sendExpiryReminder(): Promise<void> {
        const now = new Date()
        const threeDaysFromNow = new Date()

        threeDaysFromNow.setDate(now.getDate() + 3)

        const expireSoon = await this._userSubscriptionRepo.find({
            endDate: { $gt: now, $lt: threeDaysFromNow },
            isActive: true
        })

        for (const sub of expireSoon) {
            const user = await this._userRepository.findById(String(sub.userId))
            await this._mailService.sendPlanExpiryNotification(user.email, String(sub.endDate))
        }
    }

    async getAiUsage(userId: string): Promise<number> {
        try {
            const userSubscription = (await entitlements.current(userId)).sub
            if (!userSubscription) {
                throw new HttpError(404, "User subscription not found!")
            }
            return userSubscription.aiUsage
        } catch (error) {
            if (error instanceof HttpError) {
                throw error
            }
            console.log(error)
            throw new HttpError(500, "Error Occured While getting Ai usage")
        }
    }

    async getSubscriptionHistory(year?: number, month?: number, sort?: string, currentPage?: number, limit?: number, search?: string): Promise<GetSubscriptionHistoryResult> {
        try {
            return await this._userSubscriptionRepo.getSubscriptionHistory({ year, month, sort, currentPage, limit, search });
        } catch (error) {
            console.log(error)
            throw new HttpError(500, "Error Occured While getting subscription history")
        }
    }
}