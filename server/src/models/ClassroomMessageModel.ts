import mongoose, { Document, Model, Schema } from "mongoose";

export interface IClassroomMessage extends Document {
  classroomId: mongoose.Types.ObjectId;
  userId: mongoose.Types.ObjectId;
  senderName: string;
  senderAvatar?: string;
  role: "teacher" | "student";
  content: string;
  createdAt: Date;
}

const classroomMessageSchema = new Schema<IClassroomMessage>({
  classroomId: { type: Schema.Types.ObjectId, ref: "Classroom", required: true, index: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  senderName: { type: String, required: true, maxlength: 100 },
  senderAvatar: { type: String },
  role: { type: String, enum: ["teacher", "student"], required: true },
  content: { type: String, required: true, trim: true, maxlength: 4000 },
}, { timestamps: { createdAt: true, updatedAt: false } });

classroomMessageSchema.index({ classroomId: 1, createdAt: -1 });
export const ClassroomMessageModel: Model<IClassroomMessage> = mongoose.models.ClassroomMessage || mongoose.model<IClassroomMessage>("ClassroomMessage", classroomMessageSchema);
export default ClassroomMessageModel;
