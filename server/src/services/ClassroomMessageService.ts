import { ClassroomRepository } from "../repositories/ClassroomRepository";
import { ClassroomMessageRepository } from "../repositories/ClassroomMessageRepository";
import { SocketEventPublisher } from "../sockets/SocketEventPublisher";
import { HttpError } from "../utils/HttpError";
import { isClassroomInExam } from "../models/ClassroomModel";
import { withClassroomLock } from "./classroomLock";

export class ClassroomMessageService {
  constructor(private readonly classrooms: ClassroomRepository, private readonly messages: ClassroomMessageRepository, private readonly publisher: SocketEventPublisher, private readonly lock = withClassroomLock) {}

  async list(classroomId: string, userId: string) {
    const { classroom } = await this.requireMember(classroomId, userId);
    if (isClassroomInExam(classroom)) throw new HttpError(409, "Classroom chat is closed for the exam");
    return this.messages.list(classroomId);
  }

  async send(classroomId: string, userId: string, content: string) {
    if (!this.classrooms.isValidObjectId(classroomId)) throw new HttpError(404, "Classroom not found");
    return this.lock(classroomId, () => this.sendMessage(classroomId, userId, content));
  }

  private async sendMessage(classroomId: string, userId: string, content: string) {
    const { classroom, role } = await this.requireMember(classroomId, userId);
    if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "This classroom has ended");
    if (isClassroomInExam(classroom)) throw new HttpError(409, "Classroom chat is closed for the exam");
    if (role === "student" && !classroom.allowStudentMessages) throw new HttpError(403, "Student messaging is disabled");
    const normalized = content.trim();
    if (!normalized || normalized.length > 4000) throw new HttpError(400, "Message must contain 1 to 4000 characters");
    const sender = await this.messages.sender(userId);
    if (!sender) throw new HttpError(404, "User not found");
    const message = await this.messages.create({ classroomId, userId, senderName: sender.name.slice(0, 100), senderAvatar: sender.avatarUrl, role, content: normalized });
    this.publisher.publishClassroomEvent(classroomId, "classroom:message:new", message.toObject());
    return message;
  }

  async canSend(classroomId: string, userId: string) {
    try {
      const { classroom, role } = await this.requireMember(classroomId, userId);
      return (classroom.status === "active" && !(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now())) && !isClassroomInExam(classroom) && (role === "teacher" || classroom.allowStudentMessages);
    } catch { return false; }
  }

  private async requireMember(classroomId: string, userId: string) {
    const classroom = await this.classrooms.findById(classroomId);
    if (!classroom) throw new HttpError(404, "Classroom not found");
    if (classroom.ownerId.toString() === userId) return { classroom, role: "teacher" as const };
    const participant = await this.classrooms.findParticipant(classroomId, userId);
    if (!participant || participant.status !== "accepted") throw new HttpError(403, "You do not have access to this classroom chat");
    return { classroom, role: "student" as const };
  }
}
