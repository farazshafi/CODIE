import ClassroomMessageModel from "../models/ClassroomMessageModel";
import UserModel, { IUser } from "../models/UserModel";
import { Model } from "mongoose";

type SenderProfile = { _id: unknown; name: string; avatarUrl?: string };

export class ClassroomMessageRepository {
  sender(userId: string) {
    return (UserModel as Model<IUser>).findById(userId).select("name avatarUrl").lean<SenderProfile>();
  }
  async list(classroomId: string, limit = 100) {
    const rows = await ClassroomMessageModel.find({ classroomId }).sort({ createdAt: -1, _id: -1 }).limit(limit)
      .populate<{ userId: SenderProfile | null }>("userId", "name avatarUrl").lean();
    return rows.reverse().map((message) => ({
      ...message,
      userId: message.userId?._id || null,
      senderName: message.userId?.name || message.senderName,
      senderAvatar: message.userId?.avatarUrl || message.senderAvatar,
    }));
  }
  create(message: { classroomId: string; userId: string; senderName: string; senderAvatar?: string; role: "teacher" | "student"; content: string }) {
    return ClassroomMessageModel.create(message);
  }
}
