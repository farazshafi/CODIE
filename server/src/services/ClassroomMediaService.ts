import { isClassroomInExam } from "../models/ClassroomModel";
import { ClassroomRepository } from "../repositories/ClassroomRepository";
import { HttpError } from "../utils/HttpError";
import { withClassroomLock } from "./classroomLock";
import { LiveKitMediaService, MediaGrants } from "./LiveKitMediaService";
import { classroomMediaPermissions, ClassroomMediaPermissions } from "./classroomMediaPermissions";

export const classroomMediaRoom = (id: string) => "classroom-" + id.toLowerCase();
export function classroomMediaGrants(permissions: ClassroomMediaPermissions): MediaGrants {
  const sources: MediaGrants["canPublishSources"] = [];
  if (permissions.camera) sources.push("camera");
  if (permissions.microphone) sources.push("microphone");
  if (permissions.screenShare) sources.push("screen_share", "screen_share_audio");
  return { canPublish: sources.length > 0, canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false, canPublishSources: sources };
}

export class ClassroomMediaService {
  constructor(
    private readonly classrooms: ClassroomRepository,
    private readonly livekit: LiveKitMediaService,
    private readonly lock = withClassroomLock,
  ) {}

  async join(id: string, userId: string, name: string) {
    this.validateIds(id, userId);
    return this.lock(id, async () => {
      const grants = await this.activeGrants(id, userId);
      return this.livekit.createSession(classroomMediaRoom(id), userId, name, grants);
    });
  }

  async status(id: string, userId: string) {
    const classroom = await this.membership(id, userId);
    return classroom.closedReason ? [] : this.participants(classroomMediaRoom(id));
  }

  async activity(id: string, userId: string, sid: string, joined: boolean) {
    const classroom = await this.membership(id, userId);
    if (classroom.closedReason) return [];
    const room = classroomMediaRoom(id);
    let participants = await this.participants(room);
    // LiveKit room listings may lag the browser connection or graceful disconnect briefly.
    for (const delay of [200, 600, 1200]) {
      if (participants.some((member) => member.sid === sid && member.userId === userId) === joined) break;
      await new Promise((resolve) => setTimeout(resolve, delay));
      participants = await this.participants(room);
    }
    return participants;
  }

  async handleWebhook(token: string, body: Buffer) {
    const event = this.livekit.verifyWebhook(token, body);
    const room = event.room?.name;
    if (!room?.startsWith("classroom-")) return;
    const id = room.slice("classroom-".length);
    if (!this.classrooms.isValidObjectId(id) || classroomMediaRoom(id) !== room) return;
    const participant = event.participant;
    const userId = participant?.identity;
    if (event.event === "participant_joined" && userId && this.classrooms.isValidObjectId(userId)) {
      await this.lock(id, async () => {
        try {
          const current = await this.activeGrants(id, userId);
          // Reapply source permissions: an older token may still permit a blocked device.
          await this.livekit.setPermissions(room, userId, current);
        } catch (error) {
          if (!(error instanceof HttpError) || ![403, 410].includes(error.statusCode)) throw error;
          if (error.statusCode === 410) await this.livekit.close(room);
          else await this.livekit.remove(room, userId);
        }
      });
    }
    if (event.event === "participant_joined" || event.event === "participant_left") {
      return { classroomId: id, participants: await this.participants(room) };
    }
  }

  async setPublishing(id: string, userId: string, allowed: boolean) {
    if (!allowed) {
      // UpdateParticipant alone leaves a buffer in Cloud token revocation.
      await this.remove(id, userId);
      return;
    }
    await this.setPermissions(id, userId, classroomMediaPermissions());
  }

  async setPermissions(id: string, userId: string, permissions: ClassroomMediaPermissions) {
    await this.livekit.setPermissions(classroomMediaRoom(id), userId.toLowerCase(), classroomMediaGrants(permissions));
  }

  async remove(id: string, userId: string) { await this.livekit.remove(classroomMediaRoom(id), userId.toLowerCase(), true); }
  async close(id: string) { await this.livekit.close(classroomMediaRoom(id)); }

  private async participants(room: string) {
    const participants = await this.livekit.listParticipants(room);
    return participants.map(({ sid, identity, name }) => ({ sid, userId: identity, userName: name || "Participant" }));
  }

  private validateIds(id: string, userId: string) {
    if (!this.classrooms.isValidObjectId(id) || !this.classrooms.isValidObjectId(userId)) throw new HttpError(403, "Classroom media access denied");
  }

  private async membership(id: string, userId: string) {
    this.validateIds(id, userId);
    const classroom = await this.classrooms.findById(id);
    if (!classroom) throw new HttpError(403, "Classroom media access denied");
    const closedReason = (classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now())) ? "This classroom has ended" :
      isClassroomInExam(classroom) ? "Classroom media is closed for the exam" : undefined;
    if (classroom.ownerId.toString() === userId) return { closedReason, permissions: classroomMediaPermissions() };
    const participant = await this.classrooms.findParticipant(id, userId);
    if (participant?.status !== "accepted") throw new HttpError(403, "Classroom media access denied");
    return { closedReason, permissions: classroomMediaPermissions(participant) };
  }

  private async activeGrants(id: string, userId: string) {
    const membership = await this.membership(id, userId);
    if (membership.closedReason) throw new HttpError(410, membership.closedReason);
    return classroomMediaGrants(membership.permissions);
  }
}
