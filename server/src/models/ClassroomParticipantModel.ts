import mongoose, { Document, Model, Schema } from "mongoose";
import { ClassroomParticipantStatus, ClassroomRole } from "./ClassroomModel";

export interface IClassroomParticipant extends Document {
  classroomId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  role: ClassroomRole;
  workspacePermission: "editor" | "viewer";
  canPublishMedia: boolean;
  status: ClassroomParticipantStatus;
  joinedAt?: Date;
  lastSeenAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const participantSchema = new Schema<IClassroomParticipant>({
  classroomId: { type: Schema.Types.ObjectId, ref: "Classroom", required: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  role: { type: String, enum: ["teacher", "student"], required: true },
  workspacePermission: { type: String, enum: ["editor", "viewer"], required: true, default: "viewer" },
  canPublishMedia: { type: Boolean, required: true, default: false },
  status: { type: String, enum: ["pending", "accepted", "rejected", "removed"], required: true },
  joinedAt: { type: Date },
  lastSeenAt: { type: Date },
}, { timestamps: true });

participantSchema.index({ classroomId: 1, userId: 1 }, { unique: true });
participantSchema.index({ classroomId: 1, status: 1 });
participantSchema.index({ userId: 1, status: 1, updatedAt: -1 });

export const ClassroomParticipantModel: Model<IClassroomParticipant> = mongoose.models.ClassroomParticipant || mongoose.model<IClassroomParticipant>("ClassroomParticipant", participantSchema);
export default ClassroomParticipantModel;
