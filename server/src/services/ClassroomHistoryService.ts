import mongoose from 'mongoose';
import Classroom from '../models/ClassroomModel';
import Participant from '../models/ClassroomParticipantModel';
import {ClassroomHistoryPreference as Preference} from '../models/ClassroomHistoryPreferenceModel';
import {HttpError} from '../utils/HttpError';
export class ClassroomHistoryService {
 private async accessFilter(userId:string){const memberships=await Participant.find({userId,status:{$in:['accepted','pending']}}).distinct('classroomId');return {$or:[{ownerId:new mongoose.Types.ObjectId(userId)},{_id:{$in:memberships}}]};}
 async active(userId:string){return Classroom.find({...await this.accessFilter(userId),status:'active'}).sort({updatedAt:-1,_id:-1});}
 async list(userId:string,page:number,limit:number){const hidden=await Preference.find({userId}).distinct('classroomId');const filter={...await this.accessFilter(userId),status:'ended',_id:{$nin:hidden}};const total=await Classroom.countDocuments(filter);const totalPages=Math.max(1,Math.ceil(total/limit));const currentPage=Math.min(page,totalPages);const items=await Classroom.find(filter).sort({endedAt:-1,_id:-1}).skip((currentPage-1)*limit).limit(limit);return {items,total,page:currentPage,limit,totalPages};}
 async remove(userId:string,classroomId:string){if(!mongoose.isValidObjectId(classroomId))throw new HttpError(400,'Invalid classroom');const classroom=await Classroom.findOne({_id:classroomId,...await this.accessFilter(userId)});if(!classroom)throw new HttpError(404,'Classroom not found');if(classroom.status!=='ended')throw new HttpError(409,'Only previous classrooms can be removed');try{await Preference.updateOne({userId,classroomId},{$setOnInsert:{userId,classroomId,hiddenAt:new Date()}},{upsert:true});}catch(error){if((error as {code?:number}).code!==11000)throw error;}}
}
export const classroomHistoryService=new ClassroomHistoryService();
