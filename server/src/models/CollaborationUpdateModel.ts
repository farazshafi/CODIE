import mongoose, { Schema, Document } from "mongoose";

export interface ICollaborationUpdate extends Document {
    projectId: string;
    updateId: string;
    update: Buffer;
    createdAt: Date;
}

const CollaborationUpdateSchema = new Schema<ICollaborationUpdate>({
    projectId: { type: String, required: true, index: true },
    updateId: { type: String, required: true },
    update: { type: Buffer, required: true },
}, { timestamps: { createdAt: true, updatedAt: false } });

CollaborationUpdateSchema.index({ projectId: 1, updateId: 1 }, { unique: true });

export const CollaborationUpdateModel: mongoose.Model<ICollaborationUpdate> =
    (mongoose.models.CollaborationUpdate as mongoose.Model<ICollaborationUpdate> | undefined)
    || mongoose.model<ICollaborationUpdate>("CollaborationUpdate", CollaborationUpdateSchema);
