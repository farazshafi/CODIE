import mongoose, { Document, Model, Schema } from "mongoose";

export interface IClassroomExecutionResult {
  executionId: string;
  status: "running" | "completed" | "failed";
  stdout: string;
  stderr: string;
  exitCode: number | null;
  executedAt: Date;
  executedBy: mongoose.Types.ObjectId;
  durationMs?: number;
}

export interface IClassroomWorkspace extends Document {
  classroomId: mongoose.Types.ObjectId;
  type: string;
  ownerId?: mongoose.Types.ObjectId;
  language: string;
  documentId: string;
  latestExecution?: IClassroomExecutionResult;
  createdAt: Date;
  updatedAt: Date;
}

const executionSchema = new Schema<IClassroomExecutionResult>({
  executionId: { type: String, required: true },
  status: { type: String, enum: ["running", "completed", "failed"], required: true },
  stdout: { type: String, default: "" },
  stderr: { type: String, default: "" },
  exitCode: { type: Number, default: null },
  executedAt: { type: Date, required: true },
  executedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
  durationMs: { type: Number },
}, { _id: false });

const workspaceSchema = new Schema<IClassroomWorkspace>({
  classroomId: { type: Schema.Types.ObjectId, ref: "Classroom", required: true },
  type: { type: String, required: true, default: "teaching" },
  ownerId: { type: Schema.Types.ObjectId, ref: "User" },
  language: { type: String, required: true },
  documentId: { type: String, required: true, unique: true },
  latestExecution: { type: executionSchema },
}, { timestamps: true });

// Keep the existing unique classroom/type index compatible: each student's practice
// document uses a type key suffixed with their id, so legacy indexes still isolate them.
workspaceSchema.index({ classroomId: 1, type: 1 }, { unique: true });

export const ClassroomWorkspaceModel: Model<IClassroomWorkspace> = mongoose.models.ClassroomWorkspace || mongoose.model<IClassroomWorkspace>("ClassroomWorkspace", workspaceSchema);
export default ClassroomWorkspaceModel;
