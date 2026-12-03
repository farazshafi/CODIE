import {Schema,model} from 'mongoose';
const schema=new Schema({userId:{type:Schema.Types.ObjectId,ref:'User',required:true},classroomId:{type:Schema.Types.ObjectId,ref:'Classroom',required:true},hiddenAt:{type:Date,default:Date.now}});
schema.index({userId:1,classroomId:1},{unique:true});
export const ClassroomHistoryPreference=model('ClassroomHistoryPreference',schema);
