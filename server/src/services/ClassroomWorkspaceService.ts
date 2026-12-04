import { ClassroomRepository } from "../repositories/ClassroomRepository";
import { ClassroomWorkspaceRepository } from "../repositories/ClassroomWorkspaceRepository";
import { CollaborationDocumentManager } from "../sockets/CollaborationDocumentManager";
import { SocketEventPublisher } from "../sockets/SocketEventPublisher";
import { ClassroomMediaService } from "./ClassroomMediaService";
import { withClassroomLock } from "./classroomLock";
import { HttpError } from "../utils/HttpError";
import { isClassroomInExam } from "../models/ClassroomModel";
import { classroomMediaPermissions, ClassroomMediaSource } from "./classroomMediaPermissions";

export const classroomInitialCode: Record<string, string> = {
  javascript: 'console.log("Hello, World!");\n',
  typescript: 'console.log("Hello, World!");\n',
  python: 'print("Hello, World!")\n',
  java: 'public class Main {\n    public static void main(String[] args) {\n        System.out.println("Hello, World!");\n    }\n}\n',
  go: 'package main\n\nimport "fmt"\n\nfunc main() {\n    fmt.Println("Hello, World!")\n}\n',
  rust: 'fn main() {\n    println!("Hello, World!");\n}\n',
  cpp: '#include <iostream>\n\nint main() {\n    std::cout << "Hello, World!" << std::endl;\n    return 0;\n}\n',
  csharp: 'using System;\n\nclass Program {\n    static void Main() {\n        Console.WriteLine("Hello, World!");\n    }\n}\n',
  ruby: 'puts "Hello, World!"\n',
  swift: 'print("Hello, World!")\n',
};

const normalizeLanguage = (language: string) => {
  const normalized = language.trim().toLowerCase().replace(/\s+/g, "");
  return normalized === "c++" ? "cpp" : normalized === "c#" ? "csharp" : normalized;
};
export const classroomDocumentId = (classroomId: string) => `classroom-workspace:${classroomId}:teaching`;
export const classroomPracticeDocumentId = (classroomId: string, userId: string) => `classroom-workspace:${classroomId}:practice:${userId}`;

export class ClassroomWorkspaceService {
  constructor(
    private readonly classrooms: ClassroomRepository,
    private readonly workspaces: ClassroomWorkspaceRepository,
    private readonly documents: CollaborationDocumentManager,
    private readonly publisher: SocketEventPublisher,
    private readonly media?: ClassroomMediaService,
    private readonly lock = withClassroomLock,
  ) { }

  async initialize(classroomId: string) {
    const classroom = await this.classrooms.findById(classroomId);
    if (!classroom) throw new HttpError(404, "Classroom not found");
    const language = normalizeLanguage(classroom.language);
    const documentId = classroomDocumentId(classroomId);
    const workspace = await this.workspaces.ensure(classroomId, classroom.language, documentId);
    await this.documents.initializeClassroomTeachingDocument(documentId, language, classroomInitialCode[language] || "");
    return workspace;
  }

  async get(classroomId: string, userId: string) {
    const classroom = await this.classrooms.findById(classroomId);
    if (!classroom) throw new HttpError(404, "Classroom not found");
    const participant = await this.workspaces.getParticipant(classroomId, userId);
    const isTeacher = classroom.ownerId.toString() === userId;
    if (!isTeacher && !participant) throw new HttpError(403, "You do not have access to this classroom workspace");
    if (isClassroomInExam(classroom)) throw new HttpError(409, "The teaching workspace is closed for the exam");
    const workspace = await this.workspaces.getByClassroom(classroomId) || await this.initialize(classroomId);
    return {
      workspace,
      permission: isTeacher ? "teacher" : participant?.workspacePermission || "viewer",
      classroomStatus: classroom.status,
      mediaPermissions: classroomMediaPermissions(isTeacher ? null : participant),
      canPublishMedia: isTeacher || Object.values(classroomMediaPermissions(participant)).some(Boolean),
      allowStudentMessages: classroom.allowStudentMessages,
    };
  }

  async canAccess(classroomId: string, userId: string) {
    if (!this.classrooms.isValidObjectId(classroomId) || !this.classrooms.isValidObjectId(userId)) return false;
    const classroom = await this.classrooms.findById(classroomId);
    if (!classroom || isClassroomInExam(classroom)) return false;
    if (classroom.ownerId.toString() === userId) return true;
    return Boolean(await this.workspaces.getParticipant(classroomId, userId));
  }

  async canEdit(classroomId: string, userId: string) {
    const classroom = await this.classrooms.findById(classroomId);
    if (!classroom || (classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now())) || isClassroomInExam(classroom)) return false;
    if (classroom.ownerId.toString() === userId) return true;
    const participant = await this.workspaces.getParticipant(classroomId, userId);
    return participant?.workspacePermission === "editor";
  }

  async getPractice(classroomId: string, userId: string) {
    const { classroom, participant } = await this.requirePracticeOwner(classroomId, userId);
    const language = normalizeLanguage(classroom.language);
    const documentId = classroomPracticeDocumentId(classroomId, userId);
    let workspace = await this.workspaces.getPractice(classroomId, userId);
    if (!workspace) workspace = await this.workspaces.ensurePractice(classroomId, userId, classroom.language, documentId);
    await this.documents.initializeClassroomTeachingDocument(documentId, language, classroomInitialCode[language] || "");
    const document = await this.documents.getClassroomTeachingDocument(documentId, language);
    return { workspace, code: document.doc.getText("code").toString(), classroomStatus: classroom.status, latestExecution: workspace.latestExecution || null };
  }

  async savePractice(classroomId: string, userId: string, code: string) {
    if (Buffer.byteLength(code, "utf8") > 48 * 1024) throw new HttpError(413, "Practice code is too large to save");
    return this.lock(classroomId, async () => {
      const { classroom } = await this.requirePracticeOwner(classroomId, userId);
      if (classroom.status !== "active" || (classroom.expiresAt && classroom.expiresAt.getTime() <= Date.now())) {
        throw new HttpError(409, "Ended classrooms have read-only practice workspaces");
      }
      const { workspace } = await this.getPractice(classroomId, userId);
      await this.documents.syncClassroomDocument(workspace.documentId, normalizeLanguage(workspace.language));
      await this.documents.replaceClassroomCode(workspace.documentId, code);
      return { saved: true };
    });
  }

  async getPracticeDocument(classroomId: string, userId: string) {
    const state = await this.getPractice(classroomId, userId);
    return { ...state, document: await this.documents.getClassroomTeachingDocument(state.workspace.documentId, normalizeLanguage(state.workspace.language)) };
  }

  private async requirePracticeOwner(classroomId: string, userId: string) {
    if (!this.classrooms.isValidObjectId(classroomId) || !this.classrooms.isValidObjectId(userId)) throw new HttpError(404, "Classroom not found");
    const classroom = await this.classrooms.findById(classroomId);
    if (!classroom) throw new HttpError(404, "Classroom not found");
    if (classroom.ownerId.toString() === userId) throw new HttpError(403, "Practice workspaces are private to students");
    const participant = await this.workspaces.getParticipant(classroomId, userId);
    if (!participant) throw new HttpError(403, "You do not have access to this classroom practice workspace");
    if (isClassroomInExam(classroom)) throw new HttpError(409, "Practice is closed for the exam");
    return { classroom, participant };
  }

  async setPermission(classroomId: string, actorId: string, userId: string, permission: "editor" | "viewer") {
    return this.lock(classroomId, async () => {
      const classroom = await this.requireTeacher(classroomId, actorId);
      if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "Ended classrooms cannot change workspace permissions");
      const participant = await this.workspaces.setParticipantPermission(classroomId, userId, permission);
      if (!participant) throw new HttpError(404, "Accepted student not found in this classroom");
      const payload = { classroomId, userId, permission };
      this.publisher.publishClassroomEvent(classroomId, "classroom:permission:updated", payload);
      this.publisher.publishUserEvent(userId, "classroom:permission:updated", payload);
      return participant;
    });
  }

  async setManyPermissions(classroomId: string, actorId: string, userIds: string[], permission: "editor" | "viewer") {
    return this.lock(classroomId, async () => {
      const classroom = await this.requireTeacher(classroomId, actorId);
      if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "Ended classrooms cannot change workspace permissions");
      const ids = [...new Set(userIds)];
      if (!ids.length) throw new HttpError(400, "Select at least one student");
      const participants = await this.workspaces.listAcceptedParticipants(classroomId);
      const acceptedIds = new Set(participants.filter((participant) => participant.role === "student").map((participant) => participant.userId.toString()));
      if (ids.some((id) => !acceptedIds.has(id))) throw new HttpError(404, "Every selected user must be an accepted student in this classroom");
      await this.workspaces.setManyParticipantPermissions(classroomId, ids, permission);
      ids.forEach((userId) => this.publisher.publishUserEvent(userId, "classroom:permission:updated", { classroomId, userId, permission }));
      this.publisher.publishClassroomEvent(classroomId, "classroom:permission:updated", { classroomId, userIds: ids, permission });
      return { userIds: ids, permission };
    });
  }

  async resetPermissions(classroomId: string, actorId: string) {
    return this.lock(classroomId, async () => {
      const classroom = await this.requireTeacher(classroomId, actorId);
      if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "Ended classrooms cannot change workspace permissions");
      await this.workspaces.resetPermissions(classroomId);
      this.publisher.publishClassroomEvent(classroomId, "classroom:permission:updated", { classroomId, permission: "viewer", reset: true });
      const students = await this.workspaces.listAcceptedParticipants(classroomId);
      students.filter((student) => student.role === "student").forEach((student) => {
        this.publisher.publishUserEvent(student.userId.toString(), "classroom:permission:updated", { classroomId, userId: student.userId.toString(), permission: "viewer" });
      });
      return { permission: "viewer" };
    });
  }

  async canManage(classroomId: string, userId: string) {
    if (!this.classrooms.isValidObjectId(classroomId)) return false;
    const classroom = await this.classrooms.findById(classroomId);
    return Boolean(classroom && classroom.ownerId.toString() === userId);
  }

  async setMediaPermission(classroomId: string, actorId: string, userId: string, source: ClassroomMediaSource, allowed: boolean) {
    await this.requireTeacher(classroomId, actorId);
    return this.lock(classroomId, async () => {
      const classroom = await this.requireTeacher(classroomId, actorId);
      if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "Ended classrooms cannot change media permissions");
      const existing = await this.workspaces.getParticipant(classroomId, userId);
      if (existing?.role !== "student") throw new HttpError(404, "Accepted student not found in this classroom");
      const permissions = { ...classroomMediaPermissions(existing), [source]: allowed };
      // Apply a block before persisting it; provider failures must not report success.
      if (!allowed) await this.media?.setPermissions(classroomId, userId, permissions);
      const participant = await this.workspaces.setMediaPermission(classroomId, userId, permissions);
      if (!participant) throw new HttpError(404, "Accepted student not found in this classroom");
      const payload = { classroomId, userId, mediaPermissions: permissions, canPublishMedia: Object.values(permissions).some(Boolean) };
      this.publisher.publishClassroomEvent(classroomId, "classroom:media-permission:updated", payload);
      this.publisher.publishUserEvent(userId, "classroom:media-permission:updated", payload);
      if (allowed) await this.media?.setPermissions(classroomId, userId, permissions);
      return participant;
    });
  }

  async getDocument(classroomId: string) {
    const workspace = await this.workspaces.getByClassroom(classroomId);
    if (!workspace) throw new HttpError(404, "Classroom workspace was not initialized");
    return this.documents.syncClassroomDocument(workspace.documentId, normalizeLanguage(workspace.language));
  }

  private async requireTeacher(classroomId: string, actorId: string) {
    const classroom = await this.classrooms.findById(classroomId);
    if (!classroom) throw new HttpError(404, "Classroom not found");
    if (classroom.ownerId.toString() !== actorId) throw new HttpError(403, "Only the teacher can manage workspace permissions");
    if (isClassroomInExam(classroom)) throw new HttpError(409, "Workspace permissions are locked for the exam");
    return classroom;
  }
}
