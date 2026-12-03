import {ClassroomHistoryPreference} from '../models/ClassroomHistoryPreferenceModel';
import mongoose from "mongoose";
import ClassroomModel, { IClassroom } from "../models/ClassroomModel";
import ClassroomParticipantModel, { IClassroomParticipant } from "../models/ClassroomParticipantModel";
import type { ExamDraft } from "../validation/classroomExamValidation";

export class ClassroomRepository {
  createClassroom(data: Partial<IClassroom>) { return ClassroomModel.create(data); }
  createParticipant(data: Partial<IClassroomParticipant>) { return ClassroomParticipantModel.create(data); }
  findById(id: string) { return ClassroomModel.findById(id); }
  findWithExam(id: string) { return ClassroomModel.findById(id).select("+examDraft"); }
  prepareExam(id: string, draft: ExamDraft) {
    return ClassroomModel.updateOne({ _id: id, status: "active", mode: { $ne: "exam" }, examPhase: { $exists: false } },
      { $set: { examPhase: "preparing", examDraft: draft } });
  }
  saveExam(id: string, revision: string, draft: ExamDraft, startedAt?: Date) {
    const examEndsAt = startedAt && draft.durationMinutes ? new Date(startedAt.getTime() + draft.durationMinutes * 60_000) : undefined;
    return ClassroomModel.updateOne({ _id: id, status: "active", examPhase: "preparing", "examDraft.revision": revision },
      { $set: { examDraft: draft, ...(startedAt && { mode: "exam", examPhase: "started", examStartedAt: startedAt, examEndsAt }) } });
  }
  discardExam(id: string, revision: string) {
    return ClassroomModel.updateOne({ _id: id, status: "active", examPhase: "preparing", "examDraft.revision": revision },
      { $unset: { examPhase: 1, examDraft: 1 } });
  }
  findByCode(joinCode: string) { return ClassroomModel.findOne({ joinCode: joinCode.toUpperCase() }); }
  findParticipant(classroomId: string, userId: string) { return ClassroomParticipantModel.findOne({ classroomId, userId }); }
  upsertParticipant(classroomId: string, userId: string, data: Partial<IClassroomParticipant>) {
    return ClassroomParticipantModel.findOneAndUpdate({ classroomId, userId }, { $set: data, $setOnInsert: { classroomId, userId } }, { upsert: true, new: true, runValidators: true });
  }
  listParticipants(classroomId: string) {
    return ClassroomParticipantModel.find({ classroomId }).populate("userId", "name avatarUrl email").sort({ role: 1, joinedAt: 1 });
  }
  async listForUser(userId: string) {
    const memberships = await ClassroomParticipantModel.find({ userId, status: { $in: ["accepted", "pending"] } }).distinct("classroomId");
    const hidden=await ClassroomHistoryPreference.find({userId}).distinct("classroomId");
    return ClassroomModel.find({ _id:{$nin:hidden}, $or: [{ ownerId: userId }, { _id: { $in: memberships } }] }).sort({ updatedAt: -1 });
  }
  countAcceptedStudents(classroomId: string) {
    return ClassroomParticipantModel.countDocuments({ classroomId, role: "student", status: "accepted" });
  }
  updateParticipant(classroomId: string, userId: string, status: IClassroomParticipant["status"], joinedAt?: Date) {
    const update: Record<string, unknown> = { status };
    if (joinedAt) update.joinedAt = joinedAt;
    return ClassroomParticipantModel.findOneAndUpdate({ classroomId, userId }, { $set: update }, { new: true, runValidators: true }).populate("userId", "name avatarUrl email");
  }
  updateSettings(classroomId: string, settings: Partial<Pick<IClassroom, "maxParticipants" | "joinPolicy" | "isLocked" | "allowStudentMessages">>) {
    return ClassroomModel.findByIdAndUpdate(classroomId, { $set: settings }, { new: true, runValidators: true });
  }
  endClassroom(classroomId: string, endedAt: Date) {
    return ClassroomModel.findOneAndUpdate({ _id: classroomId, status: "active" }, { $set: { status: "ended", endedAt } }, { new: true });
  }
  markSeen(classroomId: string, userId: string, when = new Date()) {
    return ClassroomParticipantModel.updateOne({ classroomId, userId, status: "accepted" }, { $set: { lastSeenAt: when } });
  }
  isValidObjectId(id: string) { return mongoose.isValidObjectId(id); }
}
