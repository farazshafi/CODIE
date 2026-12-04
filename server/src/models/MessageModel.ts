import mongoose, { Schema, Document, Model } from "mongoose";

// interface
export interface IMessageBase {
    roomId: string;
    senderId: string;
    senderName: string;
    senderRole: 'owner' | 'editor' | 'viewer';
    content: string; // message text
    contentType: "text" | "audio"
}
export interface IMessage extends IMessageBase, Document { }

// schema
const messageSchema: Schema = new mongoose.Schema({
    roomId: { type: String, required: true },
    senderId: { type: String, required: true },
    senderName: { type: String },
    content: { type: String, required: true },
    contentType: { type: String, enum: ['text', 'audio'], default: "text", required: true },
    senderRole: { type: String, enum: ['owner', 'editor', 'viewer'], required: true },
}, { timestamps: true });

messageSchema.index({ roomId: 1, createdAt: -1, _id: -1 });

// model
export const MessageModel: Model<IMessage> = mongoose.models.Messages || mongoose.model<IMessage>("Messages", messageSchema)