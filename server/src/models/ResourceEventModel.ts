import { Schema, model } from 'mongoose';
const schema = new Schema({ metric: { type: String, required: true }, userId: String }, { timestamps: true });
schema.index({ metric: 1, createdAt: 1 });
export const ResourceEvent = model('ResourceEvent', schema);
const media = new Schema({ sid: { type: String, required: true, unique: true }, userId: String, room: String, joinedAt: Date, leftAt: Date });
export const MediaSession = model('MediaUsageSession', media);
export async function recordMediaEvent(event: any) { if (!['participant_joined', 'participant_left'].includes(event.event) || !event.participant?.sid)
    return; const at = new Date(Number(event.createdAt || Math.floor(Date.now() / 1000)) * 1000); if (!Number.isFinite(at.getTime()))
    return; const field = event.event === 'participant_joined' ? 'joinedAt' : 'leftAt'; await MediaSession.updateOne({ sid: event.participant.sid }, { $setOnInsert: { sid: event.participant.sid, userId: event.participant.identity, room: event.room?.name }, [field === 'joinedAt' ? '$min' : '$max']: { [field]: at } }, { upsert: true }); }
