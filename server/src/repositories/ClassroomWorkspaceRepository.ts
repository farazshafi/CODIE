import ClassroomWorkspaceModel, { IClassroomExecutionResult, IClassroomWorkspace } from "../models/ClassroomWorkspaceModel";
import ClassroomParticipantModel from "../models/ClassroomParticipantModel";
import ClassroomModel from "../models/ClassroomModel";
import type { ClassroomMediaPermissions } from "../services/classroomMediaPermissions";

export class ClassroomWorkspaceRepository {
  private practiceType(ownerId: string) { return `practice:${ownerId}`; }
  getByClassroom(classroomId: string) { return ClassroomWorkspaceModel.findOne({ classroomId, type: "teaching" }); }
  getByDocumentId(documentId: string) { return ClassroomWorkspaceModel.findOne({ documentId }); }
  getPractice(classroomId: string, ownerId: string) { return ClassroomWorkspaceModel.findOne({ classroomId, type: this.practiceType(ownerId), ownerId }); }
  ensurePractice(classroomId: string, ownerId: string, language: string, documentId: string) {
    return ClassroomWorkspaceModel.findOneAndUpdate(
      { classroomId, type: this.practiceType(ownerId), ownerId },
      { $setOnInsert: { classroomId, type: this.practiceType(ownerId), ownerId, language, documentId } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }
  ensure(classroomId: string, language: string, documentId: string) {
    return ClassroomWorkspaceModel.findOneAndUpdate(
      { classroomId, type: "teaching" },
      { $setOnInsert: { classroomId, type: "teaching", language, documentId } },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    );
  }
  updateExecution(workspaceId: string, latestExecution: IClassroomExecutionResult) {
    return ClassroomWorkspaceModel.findByIdAndUpdate(workspaceId, { $set: { latestExecution } }, { new: true });
  }
  updateExecutionIfCurrent(workspaceId: string, executionId: string, latestExecution: IClassroomExecutionResult) {
    return ClassroomWorkspaceModel.findOneAndUpdate({ _id: workspaceId, "latestExecution.executionId": executionId }, { $set: { latestExecution } }, { new: true });
  }
  updateLanguage(workspaceId: string, language: string) { return ClassroomWorkspaceModel.findByIdAndUpdate(workspaceId, { $set: { language } }, { new: true }); }
  async setParticipantPermission(classroomId: string, userId: string, workspacePermission: "editor" | "viewer") {
    return ClassroomParticipantModel.findOneAndUpdate({ classroomId, userId, role: "student", status: "accepted" }, { $set: { workspacePermission } }, { new: true }).populate("userId", "name avatarUrl email");
  }
  async setManyParticipantPermissions(classroomId: string, userIds: string[], workspacePermission: "editor" | "viewer") {
    return ClassroomParticipantModel.updateMany({ classroomId, userId: { $in: userIds }, role: "student", status: "accepted" }, { $set: { workspacePermission } });
  }
  async resetPermissions(classroomId: string) {
    return ClassroomParticipantModel.updateMany({ classroomId, role: "student", status: "accepted" }, { $set: { workspacePermission: "viewer" } });
  }
  async setMediaPermission(classroomId: string, userId: string, mediaPermissions: ClassroomMediaPermissions) {
    return ClassroomParticipantModel.findOneAndUpdate({ classroomId, userId, role: "student", status: "accepted" }, { $set: { mediaPermissions, canPublishMedia: Object.values(mediaPermissions).some(Boolean) } }, { new: true }).populate("userId", "name avatarUrl");
  }
  async getParticipant(classroomId: string, userId: string) {
    return ClassroomParticipantModel.findOne({ classroomId, userId, status: "accepted" });
  }
  async listAcceptedParticipants(classroomId: string) {
    return ClassroomParticipantModel.find({ classroomId, status: "accepted" });
  }
  async getClassroom(classroomId: string) {
    return ClassroomModel.findById(classroomId);
  }
}
