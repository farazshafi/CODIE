import Subscription from '../models/SubscriptionModel';
import {PLAN_DEFAULTS} from '../config/plans';
export default async function seedSubscriptions(){for(const plan of PLAN_DEFAULTS)await Subscription.updateOne({name:plan.name},{$set:plan},{upsert:true});}
