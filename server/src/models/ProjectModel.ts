import mongoose, { Schema, Document, Model } from 'mongoose';

export interface IProjectBase {
    projectName: string;
    projectLanguage: string;
    projectCode: string;
    userId: mongoose.Types.ObjectId;
    collaborationEnabled: boolean;
    collaborationPaused?: boolean;
}

export interface IProject extends IProjectBase, Document {}

const ProjectSchema: Schema = new Schema(
    {
        projectName: { type: String, required: true },
        projectLanguage: { type: String, required: true },
        projectCode: { type: String, required: true },
        userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
        collaborationPaused: { type: Boolean, default: false },
        collaborationEnabled: { type: Boolean, default: false },
    },
    {
        timestamps: true,
    }
);

export const ProjectModel: Model<IProject> = mongoose.models.Project || mongoose.model<IProject>('Project', ProjectSchema);
export default ProjectModel;
