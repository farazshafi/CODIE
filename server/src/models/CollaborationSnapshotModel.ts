import mongoose, { Schema, Document } from "mongoose";

export interface ICollaborationSnapshot extends Document {
    projectId: string;
    state: Buffer;
    throughAt: Date;
    updatedAt: Date;
}

const CollaborationSnapshotSchema = new Schema<ICollaborationSnapshot>({
    projectId: { type: String, required: true, unique: true },
    state: { type: Buffer, required: true },
    throughAt: { type: Date, required: true, default: Date.now },
}, { timestamps: true });

export const CollaborationSnapshotModel: mongoose.Model<ICollaborationSnapshot> =
    (mongoose.models.CollaborationSnapshot as mongoose.Model<ICollaborationSnapshot> | undefined)
    || mongoose.model<ICollaborationSnapshot>("CollaborationSnapshot", CollaborationSnapshotSchema);
