import { Socket } from "socket.io";
import { ClassroomMediaService } from "../../services/ClassroomMediaService";
import { HttpError } from "../../utils/HttpError";
import { SocketEventPublisher } from "../SocketEventPublisher";
import { IEventHandler } from "./EventHandler";

type CallConnection = { classroomId: string; sid: string };

export class ClassroomMediaEvents implements IEventHandler {
  private readonly activeCalls = new WeakMap<Socket, CallConnection>();
  constructor(private readonly media: ClassroomMediaService, private readonly publisher: SocketEventPublisher) {}

  register(socket: Socket) {
    const userId = socket.data.userId as string;
    const on = (event: string, action: (id: string) => Promise<object>) => {
      socket.on(event, async (data: { classroomId?: string }, ack?: (result: object) => void) => {
        if (typeof ack !== "function") return;
        try {
          if (typeof data?.classroomId !== "string") throw new HttpError(400, "Classroom ID is required");
          ack({ ok: true, ...await action(data.classroomId) });
        } catch (error) {
          ack({ ok: false, error: error instanceof HttpError ? error.message : "Classroom media is unavailable" });
        }
      });
    };
    type Activity = CallConnection & { joined: boolean };
    let refreshing = false;
    let pending: Activity | undefined;
    socket.on("classroom:media:changed", async (event: Partial<Activity> | undefined) => {
      if (typeof event?.classroomId !== "string" || typeof event.sid !== "string" || !/^PA_[a-zA-Z0-9]+$/.test(event.sid) ||
        event.sid.length > 64 || typeof event.joined !== "boolean") return;
      pending = { classroomId: event.classroomId, sid: event.sid, joined: event.joined };
      if (refreshing) return;
      refreshing = true;
      try {
        while (pending) {
          const current = pending;
          pending = undefined;
          const classroomId = current.classroomId.toLowerCase();
          try {
            const participants = await this.media.activity(classroomId, userId, current.sid, current.joined);
            const connection = this.activeCalls.get(socket);
            const active = participants.some((member) => member.userId === userId && member.sid === current.sid);
            if (current.joined && active) this.activeCalls.set(socket, { classroomId, sid: current.sid });
            else if (!current.joined && connection?.sid === current.sid) this.activeCalls.delete(socket);
            this.publisher.publishClassroomEvent(classroomId, "classroom:media:activity", { classroomId, participants });
          } catch {
            // Signed webhooks and the status snapshot can still reconcile the room.
          }
        }
      } finally {
        refreshing = false;
      }
    });
    on("classroom:media:join", (id) => this.media.join(id, userId, socket.data.userName || "Participant"));
    on("classroom:media:status", async (id) => {
      const participants = await this.media.status(id, userId);
      return { participants, count: participants.length };
    });
  }

  async onDisconnect(socket: Socket) {
    const connection = this.activeCalls.get(socket);
    this.activeCalls.delete(socket);
    if (!connection) return;
    const { classroomId, sid } = connection;
    try {
      const participants = await this.media.activity(classroomId, socket.data.userId, sid, false);
      this.publisher.publishClassroomEvent(classroomId, "classroom:media:activity", { classroomId, participants });
    } catch {
      // The LiveKit webhook can still reconcile a dropped connection.
    }
  }
}
