import { withClassroomLock } from "../../services/classroomLock";
import { HttpError } from "../../utils/HttpError";
import { Socket } from "socket.io";
import * as Y from "yjs";
import * as decoding from "lib0/decoding";
import { ClassroomWorkspaceService, classroomDocumentId } from "../../services/ClassroomWorkspaceService";
import { CollaborationDocumentManager } from "../CollaborationDocumentManager";
import { IEventHandler } from "./EventHandler";

const MAX_UPDATE_BYTES = 512 * 1024;
const MAX_UPDATES_PER_SECOND = 60;

export class ClassroomWorkspaceEvents implements IEventHandler {
  constructor(private readonly workspace: ClassroomWorkspaceService, private readonly documents: CollaborationDocumentManager, private readonly lock = withClassroomLock) {}

  private readonly queues = new WeakMap<Socket, Promise<void>>();

  private enqueue(socket: Socket, action: () => Promise<void>, ack?: (result: unknown) => void) {
    const next = (this.queues.get(socket) || Promise.resolve()).then(action).catch((error) => {
      ack?.({ ok: false, retryable: !(error instanceof HttpError) || error.statusCode >= 500, error: error instanceof HttpError ? error.message : "Workspace operation could not finish. Please retry." });
    });
    this.queues.set(socket, next);
  }

  register(socket: Socket): void {
    socket.on("classroom:workspace:join", (payload: { classroomId?: string }, ack?: (result: unknown) => void) => this.enqueue(socket, () => this.join(socket, typeof payload?.classroomId === "string" ? payload.classroomId.toLowerCase() : undefined, ack), ack));
    socket.on("classroom:workspace:leave", () => this.enqueue(socket, () => this.leave(socket)));
    socket.on("classroom:yjs:update", (payload: { classroomId?: string; update?: string }, ack?: (result: unknown) => void) => this.enqueue(socket, () => this.update(socket, payload, ack), ack));
    socket.on("classroom:yjs:awareness", (payload: { classroomId?: string; update?: string }) => this.enqueue(socket, () => this.awareness(socket, payload)));
  }

  async onDisconnect(socket: Socket) { this.enqueue(socket, () => this.leave(socket)); await this.queues.get(socket); }

  private async join(socket: Socket, classroomId?: string, ack?: (result: unknown) => void) {
    const userId = socket.data.userId as string | undefined;
    if (!userId || !classroomId || !(await this.workspace.canAccess(classroomId, userId))) {
      ack?.({ ok: false, error: "You do not have access to this classroom workspace" }); return;
    }
    const current = socket.data.classroomWorkspaceId as string | undefined;
    if (current && current !== classroomId) await this.leave(socket);
    const room = `classroom:workspace:${classroomId}`;
    try {
      await this.lock(classroomId, async () => {
        if (!socket.connected) throw new HttpError(403, "Workspace connection closed");
        const state = await this.workspace.get(classroomId, userId);
        await socket.join(room);
        if (!socket.connected || !(await this.workspace.canAccess(classroomId, userId))) {
          throw new HttpError(403, "The classroom workspace is unavailable");
        }
        const document = await this.documents.syncClassroomDocument(classroomDocumentId(classroomId), state.workspace.language);
        const awareness = await this.documents.getAwarenessState(classroomDocumentId(classroomId));
        socket.data.classroomWorkspaceId = classroomId;
        socket.data.classroomWorkspaceClientIds ??= [];
        socket.emit("classroom:yjs:sync", {
          classroomId,
          state: Buffer.from(Y.encodeStateAsUpdate(document.doc)).toString("base64"),
          awareness: Buffer.from(awareness).toString("base64"),
          language: state.workspace.language,
          permission: state.permission,
          classroomStatus: state.classroomStatus,
          latestExecution: state.workspace.latestExecution || null,
          allowStudentMessages: state.allowStudentMessages,
        });
      });
      ack?.({ ok: true });
    } catch (error) {
      await socket.leave(room);
      throw error;
    }
  }

  private async update(socket: Socket, payload: { classroomId?: string; update?: string }, ack?: (result: unknown) => void) {
    const classroomId = payload?.classroomId;
    const userId = socket.data.userId as string | undefined;
    if (!userId || !classroomId || socket.data.classroomWorkspaceId !== classroomId || !socket.rooms.has(`classroom:workspace:${classroomId}`) || typeof payload.update !== "string") { ack?.({ ok: false, error: "Workspace is not joined" }); return; }
    if (!(await this.workspace.canEdit(classroomId, userId))) { ack?.({ ok: false, error: "You do not have editing permission" }); return; }
    const rate = socket.data.classroomWorkspaceUpdateTimes as number[] || [];
    const now = Date.now();
    const recent = rate.filter((time) => now - time < 1000);
    if (recent.length >= MAX_UPDATES_PER_SECOND) { ack?.({ ok: false, retryable: true, error: "Too many workspace updates" }); return; }
    let update: Uint8Array;
    try {
      update = Buffer.from(payload.update, "base64");
      if (!update.length || update.length > MAX_UPDATE_BYTES) throw new Error();
      // Reject malformed Yjs updates before they are relayed or persisted.
      const probe = new Y.Doc();
      try { Y.applyUpdate(probe, update); } finally { probe.destroy(); }
    } catch { ack?.({ ok: false, error: "Invalid workspace update" }); return; }
    socket.data.classroomWorkspaceUpdateTimes = [...recent, now];
    await this.lock(classroomId, async () => {
      if (!socket.rooms.has(`classroom:workspace:${classroomId}`) || !(await this.workspace.canEdit(classroomId, userId))) {
        throw new HttpError(403, "You do not have editing permission");
      }
      await this.documents.acceptClassroomUpdate(classroomDocumentId(classroomId), update);
    });
    ack?.({ ok: true });
  }

  private async awareness(socket: Socket, payload: { classroomId?: string; update?: string }) {
    const classroomId = payload?.classroomId;
    const userId = socket.data.userId as string | undefined;
    if (!userId || !classroomId || socket.data.classroomWorkspaceId !== classroomId || !payload.update || !(await this.workspace.canAccess(classroomId, userId))) return;
    const documentId = classroomDocumentId(classroomId);
    try {
      const update = Buffer.from(payload.update, "base64");
      if (!update.length || update.length > 32 * 1024) return;
      const decoder = decoding.createDecoder(update);
      const count = decoding.readVarUint(decoder);
      if (count !== 1) return;
      const clientId = decoding.readVarUint(decoder);
      decoding.readVarUint(decoder); // awareness clock
      decoding.readVarString(decoder); // state payload
      if (!(await this.documents.claimAwarenessClient(documentId, clientId, socket.id))) return;
      socket.data.classroomWorkspaceClientIds = [...new Set([...(socket.data.classroomWorkspaceClientIds as number[] || []), clientId])];
      const user = { id: userId, name: String(socket.data.userName || "Participant"), color: `#${userId.slice(-6)}` };
      await this.documents.acceptAwareness(documentId, clientId, socket.id, update, user);
    } catch { /* Ignore malformed or spoofed awareness updates. */ }
  }

  private async leave(socket: Socket) {
    const classroomId = socket.data.classroomWorkspaceId as string | undefined;
    if (!classroomId) return;
    const documentId = classroomDocumentId(classroomId);
    const clientIds = socket.data.classroomWorkspaceClientIds as number[] || [];
    await Promise.all(clientIds.map((clientId) => this.documents.removeAwarenessClient(documentId, clientId, socket.id)));
    await socket.leave(`classroom:workspace:${classroomId}`);
    delete socket.data.classroomWorkspaceId;
    delete socket.data.classroomWorkspaceClientIds;
  }
}
