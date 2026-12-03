import { Schema, model } from "mongoose";
import { ExamEvaluation } from "./ExamAttempt";

export interface ExamSubmissionData {
  classroomId: string; userId: string; attemptId: string; index: number; revision: number; answerRevision: number;
  code: string; codeHash: string; submittedAt: Date; state: "queued" | "running" | "completed" | "infrastructure-error" | "superseded";
  isRetry?: boolean; result?: ExamEvaluation; enqueuedAt?: Date; attempts?: number; createdAt: Date; updatedAt: Date;
}
const schema = new Schema<ExamSubmissionData>({
  classroomId: {type:String,required:true,immutable:true}, userId:{type:String,required:true,immutable:true},
  attemptId:{type:String,required:true,immutable:true}, index:{type:Number,required:true,immutable:true},
  revision:{type:Number,required:true,immutable:true}, answerRevision:{type:Number,required:true,immutable:true},
  code:{type:String,required:true,immutable:true}, codeHash:{type:String,required:true,immutable:true}, submittedAt:{type:Date,required:true,immutable:true},
  state:{type:String,enum:["queued","running","completed","infrastructure-error","superseded"],default:"queued"},
  isRetry: {type:Boolean,immutable:true},
  result:Schema.Types.Mixed, enqueuedAt:Date, attempts:{type:Number,default:0},
},{timestamps:true});
schema.index({attemptId:1,index:1,revision:1},{unique:true});
schema.index({state:1,updatedAt:1});
export const ExamSubmission = model("ExamSubmission",schema);
