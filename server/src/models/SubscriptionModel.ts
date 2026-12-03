import mongoose, { Document, Model, Schema } from "mongoose";

export interface ISubscriptionBase {
    name: string;
    pricePerMonth: number;
    maxProjects: number;
    maxCollaborators: number;
    studentsPerClassroom: number;
    classroomsPerMonth: number;
    classroomDurationMinutes: number;
    aiGenerationsPerMonth: number;
    chatSupport: {
        text: boolean;
        voice: boolean;
    };
    aiFeature: {

        codeExplanation: boolean;
    },
    limits: {
        codeExecutionsPerDay: number
    },
    isVisible: boolean;
}

export interface ISubscription extends ISubscriptionBase, Document { }

const SubscriptionSchema: Schema = new Schema({
    name: {
        type: String,
        required: true,
        unique: true,
        enum: ['Free', 'Pro', 'Team', 'Enterprise']
    },
    pricePerMonth: {
        type: Number,
        required: true,
        min: 0
    },
    studentsPerClassroom: { type: Number, required: true, min: 1 },
    classroomsPerMonth: { type: Number, required: true, min: 1 },
    classroomDurationMinutes: { type: Number, required: true, min: 1 },
    aiGenerationsPerMonth: { type: Number, required: true, min: 0 },
    maxProjects: {
        type: Number,
        required: true
    },
    maxCollaborators: {
        type: Number,
        required: true
    },
    chatSupport: {
        text: {
            type: Boolean,
            default: true
        },
        voice: {
            type: Boolean,
            default: true
        }
    },
    aiFeature: {
        codeExplanation: {
            type: Boolean,
            default: false
        }
    },
    limits: {
        codeExecutionsPerDay: {
            type: Number,
            required: true
        }
    },
    isVisible: {
        type: Boolean,
        default: true
    }
});


export const SubscriptionModel: Model<ISubscription> = mongoose.models.Subscription || mongoose.model<ISubscription>("Subscription", SubscriptionSchema)
export default SubscriptionModel

