import mongoose, { Document, Model, Schema } from "mongoose";
import type { ExamDraft } from "../validation/classroomExamValidation";

export type ClassroomJoinPolicy = "automatic" | "approval";
export type ClassroomStatus = "active" | "ended";
export type ClassroomMode = "teaching" | "practice" | "exam";
export type ClassroomRole = "teacher" | "student";
export type ClassroomParticipantStatus = "pending" | "accepted" | "rejected" | "removed";

export interface IClassroom extends Document {
  ownerId: mongoose.Types.ObjectId;
  name: string;
  topic?: string;
  language: string;
  joinCode: string;
  maxParticipants: number;
  joinPolicy: ClassroomJoinPolicy;
  isLocked: boolean;
  status: ClassroomStatus;
  mode: ClassroomMode;
  examPhase?: "preparing" | "started";
  examFinalized?: boolean;
  examStartedAt?: Date;
  examEndsAt?: Date;
  examDraft?: ExamDraft;
  allowStudentMessages: boolean;
  startedAt: Date;
  endedAt?: Date;
  expiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const classroomSchema = new Schema<IClassroom>({
  ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 100 },
  topic: { type: String, trim: true, maxlength: 160 },
  language: { type: String, required: true, trim: true, default: "JavaScript" },
  joinCode: { type: String, required: true, unique: true, uppercase: true, index: true },
  maxParticipants: { type: Number, required: true, min: 1 },
  joinPolicy: { type: String, enum: ["automatic", "approval"], required: true, default: "automatic" },
  isLocked: { type: Boolean, required: true, default: false },
  status: { type: String, enum: ["active", "ended"], required: true, default: "active", index: true },
  mode: { type: String, enum: ["teaching", "practice", "exam"], required: true, default: "teaching" },
  examPhase: { type: String, enum: ["preparing", "started"] },
  examFinalized: Boolean,
  examStartedAt: Date,
  examEndsAt: Date,
  examDraft: { type: Schema.Types.Mixed, select: false },
  allowStudentMessages: { type: Boolean, required: true, default: true },
  startedAt: { type: Date, required: true, default: Date.now },
  endedAt: { type: Date },
  expiresAt: {type:Date,index:true},
}, { timestamps: true });

classroomSchema.index({ ownerId: 1, updatedAt: -1 });
classroomSchema.index({ examPhase: 1, examFinalized: 1, status: 1, examEndsAt: 1 });

export const ClassroomModel: Model<IClassroom> = mongoose.models.Classroom || mongoose.model<IClassroom>("Classroom", classroomSchema);
export default ClassroomModel;

export function isClassroomInExam(classroom: Pick<IClassroom, "examPhase" | "mode">) {
  return classroom.examPhase === "started" || classroom.mode === "exam";
}
