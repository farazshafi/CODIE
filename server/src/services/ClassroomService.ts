import mongoose from 'mongoose';
import ClassroomModel from '../models/ClassroomModel';
import {EntitlementService} from './EntitlementService';
import crypto from "crypto";
import { ClassroomRepository } from "../repositories/ClassroomRepository";
import { SocketEventPublisher } from "../sockets/SocketEventPublisher";
import { HttpError } from "../utils/HttpError";
import { ENV } from "../config/env";
import { ClassroomPresenceRepository } from "../sockets/repositories/ClassroomPresenceRepository";
import { CreateClassroomInput, IClassroomService } from "./interface/IClassroomService";
import { withClassroomLock } from "./classroomLock";
import { ClassroomMediaService } from "./ClassroomMediaService";
import { isClassroomInExam } from "../models/ClassroomModel";

export class ClassroomService implements IClassroomService {
  constructor(
    private readonly repo: ClassroomRepository,
    private readonly publisher: SocketEventPublisher,
    private readonly presence: ClassroomPresenceRepository,
    private readonly workspaceInitializer: { initialize(classroomId: string): Promise<unknown> },
    private readonly media: ClassroomMediaService,
    private readonly onExamEnd?: (id: string) => Promise<void>,
    private readonly entitlement?: EntitlementService,
  ) { }

  async create(userId: string, input: CreateClassroomInput) {
    const plan=this.entitlement ? (await this.entitlement.current(userId)).plan : null;
    if(plan && input.maxParticipants>plan.studentsPerClassroom)throw new HttpError(403,`Your plan allows up to ${plan.studentsPerClassroom} students`);
    let classroom;
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        const joinCode = crypto.randomBytes(6).toString("hex").toUpperCase();
        const data = {
          ownerId: userId as never,
          name: input.name.trim(),
          topic: input.topic?.trim() || undefined,
          language: input.language || "JavaScript",
          joinCode,
          maxParticipants: input.maxParticipants,
          joinPolicy: input.joinPolicy,
          isLocked: false,
          status: "active" as const,
          startedAt: new Date(),
          ...(plan?{expiresAt:new Date(Date.now()+plan.classroomDurationMinutes*60000)}:{}),
        };
        if(this.entitlement){
          const session=await mongoose.startSession();
          try{await session.withTransaction(async()=>{await this.entitlement.consume(userId,'classrooms',session);classroom=(await ClassroomModel.create([data],{session}))[0];});}finally{await session.endSession();}
        }else classroom=await this.repo.createClassroom(data);
        break;
      } catch (error) {
        if ((error as { code?: number })?.code !== 11000 || attempt === 4) throw error;
      }
    }
    if (!classroom) throw new HttpError(500, "Could not create a unique classroom code");

    const now = new Date();
    await this.repo.createParticipant({ classroomId: classroom._id, userId: userId as never, role: "teacher", workspacePermission: "editor", canPublishMedia: true, status: "accepted", joinedAt: now, lastSeenAt: now });
    await this.workspaceInitializer.initialize(classroom.id);
    const invitationLink = `${(ENV.CLIENT_URL || "http://localhost:3000").replace(/\/$/, "")}/classrooms/join?code=${classroom.joinCode}`;
    return { classroom, invitationLink };
  }

  list(userId: string) { return this.repo.listForUser(userId); }

  async get(classroomId: string, userId: string) {
    const classroom = await this.requireClassroom(classroomId);
    const access = await this.canAccess(classroomId, userId);
    if (!access) throw new HttpError(403, "You do not have access to this classroom");
    const participants = await this.listParticipantsWithPresence(classroomId);
    return { classroom, participants };
  }

  async join(userId: string, joinCode: string) {
    const classroom = await this.repo.findByCode(joinCode.trim());
    if (!classroom) throw new HttpError(404, "Classroom code was not found");
    return withClassroomLock(classroom.id, async () => {
      const current = await this.requireClassroom(classroom.id);
      if (current.status === "ended" || Boolean(current.expiresAt && current.expiresAt.getTime()<=Date.now())) throw new HttpError(410, "This classroom has ended");
      if (current.ownerId.toString() === userId) throw new HttpError(409, "You are the teacher of this classroom");
      const existing = await this.repo.findParticipant(current.id, userId);
      if (existing?.status === "removed") throw new HttpError(403, "You were removed from this classroom");
      if (existing?.status === "accepted") return { status: "accepted", ...(await this.get(current.id, userId)) };
      if(this.entitlement && current.maxParticipants>(await this.entitlement.current(String(current.ownerId))).plan.studentsPerClassroom)throw new HttpError(403,"The teacher must reduce classroom capacity to match their plan");
      if (isClassroomInExam(current)) throw new HttpError(403, "Joining is closed for the classroom exam");
      if (existing?.status === "pending") return { status: "pending", classroom: current };
      if (current.isLocked) throw new HttpError(403, "The teacher has locked classroom joining");
      if (await this.repo.countAcceptedStudents(current.id) >= current.maxParticipants) throw new HttpError(409, "This classroom has reached its participant limit");

      const status = current.joinPolicy === "automatic" ? "accepted" : "pending";
      const now = new Date();
      const participant = await this.repo.upsertParticipant(current.id, userId, {
        role: "student", status, ...(status === "accepted" ? { joinedAt: now, lastSeenAt: now } : {}),
      });
      if (status === "pending") {
        this.publisher.publishClassroomEvent(current.id, "classroom:join-request", { classroomId: current.id, participant });
        this.publisher.publishUserEvent(current.ownerId.toString(), "classroom:join-request", { classroomId: current.id, participant });
        return { status, classroom: current, participant };
      }
      this.publisher.publishClassroomEvent(current.id, "classroom:participant-joined", { classroomId: current.id, participant });
      return { status, ...(await this.get(current.id, userId)) };
    });
  }

  async participants(classroomId: string, userId: string) {
    const classroom = await this.requireTeacher(classroomId, userId);
    return this.listParticipantsWithPresence(classroom.id);
  }

  async manageParticipant(classroomId: string, targetUserId: string, actorId: string, action: "approve" | "reject" | "remove") {
    if (!this.repo.isValidObjectId(targetUserId)) throw new HttpError(404, "Student not found in this classroom");
    await this.requireTeacher(classroomId, actorId);
    return withClassroomLock(classroomId, async () => {
      const classroom = await this.requireTeacher(classroomId, actorId);
      if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "Ended classrooms cannot be changed");
      if (targetUserId === actorId) throw new HttpError(400, "The teacher cannot manage their own membership");
      const participant = await this.repo.findParticipant(classroomId, targetUserId);
      if (!participant || participant.role !== "student") throw new HttpError(404, "Student not found in this classroom");
      if (action === "approve") {
        if (isClassroomInExam(classroom)) throw new HttpError(409, "Joining is closed for the classroom exam");
        if (participant.status !== "pending") throw new HttpError(409, "Only pending requests can be approved");
        if(this.entitlement && classroom.maxParticipants>(await this.entitlement.current(actorId)).plan.studentsPerClassroom)throw new HttpError(403,'Student capacity exceeds your plan');
        if (await this.repo.countAcceptedStudents(classroomId) >= classroom.maxParticipants) throw new HttpError(409, "This classroom has reached its participant limit");
      }
      if (action === "reject" && participant.status !== "pending") throw new HttpError(409, "Only pending requests can be rejected");
      if (action === "remove" && participant.status !== "accepted" && participant.status !== "pending") throw new HttpError(409, "This student is not an active participant");

      const status = action === "approve" ? "accepted" : action === "reject" ? "rejected" : "removed";
      if (action === "remove" && participant.status === "accepted" && !isClassroomInExam(classroom)) await this.media.remove(classroomId, targetUserId);
      const updated = await this.repo.updateParticipant(classroomId, targetUserId, status, status === "accepted" ? new Date() : undefined);
      const event = action === "approve" ? "classroom:join-approved" : action === "reject" ? "classroom:join-rejected" : "classroom:participant-removed";
      const payload = { classroomId, participant: updated };
      this.publisher.publishClassroomEvent(classroomId, event, payload);
      this.publisher.publishUserEvent(targetUserId, event, payload);
      if (action === "approve") this.publisher.publishClassroomEvent(classroomId, "classroom:participant-joined", payload);
      if (action === "remove") {
        this.publisher.removeUserFromClassroom(classroom.id, targetUserId.toLowerCase());
        await this.presence.removeUser(classroom.id, targetUserId.toLowerCase());
      }
      return updated;
    });
  }

  async updateSettings(classroomId: string, userId: string, settings: { maxParticipants?: number; joinPolicy?: "automatic" | "approval"; isLocked?: boolean; allowStudentMessages?: boolean }) {
    await this.requireTeacher(classroomId, userId);
    return withClassroomLock(classroomId, async () => {
      const classroom = await this.requireTeacher(classroomId, userId);
      if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "Ended classrooms cannot be changed");
      if (isClassroomInExam(classroom)) throw new HttpError(409, "Classroom settings are locked for the exam");
      if(this.entitlement && settings.maxParticipants!==undefined && settings.maxParticipants>(await this.entitlement.current(userId)).plan.studentsPerClassroom)throw new HttpError(403,'Student capacity exceeds your plan');
      if (settings.maxParticipants !== undefined && settings.maxParticipants < await this.repo.countAcceptedStudents(classroomId)) {
        throw new HttpError(409, "Maximum participants cannot be lower than the current accepted student count");
      }
      const updated = await this.repo.updateSettings(classroomId, settings);
      this.publisher.publishClassroomEvent(classroomId, "classroom:settings-updated", { classroom: updated });
      return updated;
    });
  }

  async leave(classroomId: string, userId: string) {
    const participant = await this.repo.findParticipant(classroomId, userId);
    if (!participant || participant.status !== "accepted") throw new HttpError(403, "You are not an accepted participant");
    await this.repo.markSeen(classroomId, userId);
  }

  async end(classroomId: string, userId: string) {
    await this.requireTeacher(classroomId, userId);
    const classroom = await withClassroomLock(classroomId, async () => {
      const current = await this.requireClassroom(classroomId);
      if (current.status !== "active") throw new HttpError(409, "Classroom has already ended");
      if (!isClassroomInExam(current)) await this.media.close(classroomId);
      const classroom = await this.repo.endClassroom(classroomId, new Date());
      if (!classroom) throw new HttpError(409, "Classroom has already ended");
      this.publisher.publishClassroomEvent(classroomId, "classroom:ended", { classroom });
      this.publisher.closeClassroomCommunication(classroomId);
      return classroom;
    });
    if (isClassroomInExam(classroom)) await this.onExamEnd?.(classroomId);
    return classroom;
  }

  async canAccess(classroomId: string, userId: string) {
    if (!this.repo.isValidObjectId(classroomId) || !this.repo.isValidObjectId(userId)) return false;
    const classroom = await this.repo.findById(classroomId);
    if (!classroom) return false;
    if (classroom.ownerId.toString() === userId) return true;
    const participant = await this.repo.findParticipant(classroomId, userId);
    return participant?.status === "accepted";
  }

  private async requireClassroom(id: string) {
    if (!this.repo.isValidObjectId(id)) throw new HttpError(404, "Classroom not found");
    const classroom = await this.repo.findById(id);
    if (!classroom) throw new HttpError(404, "Classroom not found");
    return classroom;
  }

  private async listParticipantsWithPresence(classroomId: string) {
    const [participants, onlineUserIds] = await Promise.all([
      this.repo.listParticipants(classroomId),
      this.presence.onlineUserIds(classroomId),
    ]);
    const online = new Set(onlineUserIds);
    return participants.map((participant) => ({ ...participant.toObject(), isOnline: online.has(String((participant.userId as { _id?: unknown })?._id || participant.userId)) }));
  }

  private async requireTeacher(id: string, userId: string) {
    const classroom = await this.requireClassroom(id);
    if (classroom.ownerId.toString() !== userId) throw new HttpError(403, "Only the teacher can manage this classroom");
    return classroom;
  }
}
