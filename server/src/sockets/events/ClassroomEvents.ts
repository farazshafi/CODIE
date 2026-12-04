import { withClassroomLock } from "../../services/classroomLock";
import { HttpError } from "../../utils/HttpError";
import { Socket } from "socket.io";
import { IEventHandler } from "./EventHandler";
import { ClassroomRepository } from "../../repositories/ClassroomRepository";
import { IClassroomService } from "../../services/interface/IClassroomService";
import { SocketEventPublisher } from "../SocketEventPublisher";
import { ClassroomPresenceRepository } from "../repositories/ClassroomPresenceRepository";
import { isClassroomInExam } from "../../models/ClassroomModel";

type ClassroomSocketData = { classroomId?: string };

export class ClassroomEvents implements IEventHandler {
  constructor(
    private readonly service: IClassroomService,
    private readonly repo: ClassroomRepository,
    private readonly publisher: SocketEventPublisher,
    private readonly presence: ClassroomPresenceRepository,
    private readonly lock = withClassroomLock,
  ) { }

  register(socket: Socket): void {
    socket.on("classroom:chat:typing", (data: { classroomId?: string; typing?: boolean }) => {
      void (async () => {
        const id = data?.classroomId;
        const userId = socket.data.userId as string;
        if (!id || !userId || !(await this.service.canAccess(id, userId))) return;
        const classroom = await this.repo.findById(id);
        if (!classroom || (classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now())) || isClassroomInExam(classroom) || (classroom.ownerId.toString() !== userId && classroom.allowStudentMessages === false)) return;
        const now = Date.now();
        if (data.typing && now - (socket.data.lastClassroomTypingAt || 0) < 1000) return;
        socket.data.lastClassroomTypingAt = now;
        socket.to(`classroom:${id}`).emit("classroom:chat:typing", { classroomId: id, userId, userName: socket.data.userName || "Participant", typing: Boolean(data.typing) });
      })().catch(() => undefined);
    });
    socket.on("classroom:subscribe", (data: { classroomId?: string }, ack?: (result: unknown) => void) => {
      const id = typeof data?.classroomId === "string" ? data.classroomId.toLowerCase() : undefined;
      void this.subscribe(socket, id, ack).catch(error => {
        ack?.({ ok: false, error: error instanceof HttpError ? error.message : "Could not subscribe to the classroom" });
      });
    });
    socket.on("classroom:unsubscribe", (data: { classroomId?: string }) => {
      const id = typeof data?.classroomId === "string" ? data.classroomId.toLowerCase() : undefined;
      void this.unsubscribe(socket, id).catch(() => undefined);
    });
  }

  async onDisconnect(socket: Socket): Promise<void> {
    const rooms = (socket.data.classroomRooms || []) as string[];
    await Promise.all(rooms.map((classroomId) => this.removeSocket(classroomId, socket)));
  }

  private async subscribe(socket: Socket, classroomId: string | undefined, ack?: (result: unknown) => void) {
    const userId = socket.data.userId as string | undefined;
    if (!userId || !classroomId || !/^[a-f0-9]{24}$/.test(classroomId)) {
      ack?.({ ok: false, error: "You do not have access to this classroom" });
      return;
    }

    await this.lock(classroomId, async () => {
      if (!socket.connected || !(await this.service.canAccess(classroomId, userId))) {
        throw new HttpError(403, "You do not have access to this classroom");
      }
      const priorRoom = (socket.data as ClassroomSocketData).classroomId;
      if (priorRoom && priorRoom !== classroomId) await this.unsubscribe(socket, priorRoom);

      try {
        const wasOnline = await this.presence.isOnline(classroomId, userId);
        await this.presence.add(classroomId, socket.id, userId);
        await socket.join(`classroom:${classroomId}`);
        const state = await this.service.get(classroomId, userId);
        if (!socket.connected) throw new Error("Socket disconnected while subscribing");
        if (!wasOnline) await this.repo.markSeen(classroomId, userId);
        (socket.data as ClassroomSocketData).classroomId = classroomId;
        socket.data.classroomRooms = [...new Set([...(socket.data.classroomRooms as string[] || []), classroomId])];
        if (!wasOnline) this.publisher.publishClassroomEvent(classroomId, "classroom:participant-joined", { classroomId, userId });
        socket.emit("classroom:state", state);
      } catch (error) {
        await Promise.allSettled([this.unsubscribe(socket, classroomId), this.presence.remove(classroomId, socket.id)]);
        throw error;
      }
    });
    ack?.({ ok: true });
  }

  private async unsubscribe(socket: Socket, classroomId: string | undefined) {
    if (!classroomId) return;
    await socket.leave(`classroom:${classroomId}`);
    await this.removeSocket(classroomId, socket);
  }

  private async removeSocket(classroomId: string, socket: Socket) {
    const userId = socket.data.userId as string | undefined;
    const removed = await this.presence.remove(classroomId, socket.id);
    const stillPresent = userId && await this.presence.isOnline(classroomId, userId);
    if (removed > 0 && userId && !stillPresent) {
      this.publisher.publishClassroomEvent(classroomId, "classroom:participant-left", { classroomId, userId });
      await this.repo.markSeen(classroomId, userId);
    }
    socket.data.classroomRooms = ((socket.data.classroomRooms as string[] || []).filter((id) => id !== classroomId));
    if ((socket.data as ClassroomSocketData).classroomId === classroomId) delete (socket.data as ClassroomSocketData).classroomId;
  }
}
