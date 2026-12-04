import { Socket } from "socket.io";
import * as decoding from "lib0/decoding";
import { IEventHandler } from "./EventHandler";
import { IEditorService } from "../services/interface/IEditorService";
import { CollaborationDocumentManager } from "../CollaborationDocumentManager";
import redis from "../../config/redis";
import { logger } from "../../utils/logger";

const MAX_AWARENESS_BYTES = 16 * 1024;
const AWARENESS_PER_SECOND = 20;

interface AwarenessEvent {
    projectId: string;
    clientId: number;
    update: Uint8Array | ArrayBuffer | number[];
}

interface SocketAwarenessIdentity { projectId: string; clientId: number; }

export class YjsAwarenessEvents implements IEventHandler {
    private readonly labEnabled = String(process.env.YJS_COLLABORATION_LAB_ENABLED).toLowerCase() === "true";
    private readonly collaborationEnabled = String(process.env.YJS_COLLABORATION_ENABLED).toLowerCase() === "true";
    private readonly socketQueues = new WeakMap<Socket, Promise<void>>();

    constructor(
        private readonly editorService: IEditorService,
        private readonly documents: CollaborationDocumentManager,
    ) { }

    register(socket: Socket): void {
        socket.on("collab:awareness-update", data =>
            this.runSafely(socket, () => this.handleUpdate(data, socket)));
        socket.on("collab:awareness-remove", data =>
            this.runSafely(socket, () => this.handleRemove(data, socket)));
        socket.on("leave-project", () => this.enqueue(socket, () => this.removeSocketPresence(socket)));
        socket.on("join-project", data => {
            const identity = socket.data.collabAwareness as SocketAwarenessIdentity | undefined;
            if (identity && identity.projectId !== data?.projectId) {
                this.enqueue(socket, () => this.removeSocketPresence(socket));
            }
        });
    }

    onDisconnect(socket: Socket): void {
        this.enqueue(socket, () => this.removeSocketPresence(socket));
    }

    private async handleUpdate(data: AwarenessEvent, socket: Socket): Promise<void> {
        const projectId = this.getJoinedProject(data, socket);
        if (!projectId || !await this.isEnabled(projectId)) return;
        const userId = socket.data.userId as string | undefined;
        if (!userId) return;
        const role = await this.editorService.getCachedProjectRole(projectId, userId);
        if (role !== "owner" && role !== "editor") return;

        const update = this.asUint8Array(data.update);
        if (!update || update.byteLength === 0 || update.byteLength > MAX_AWARENESS_BYTES
            || !this.consumeRateLimit(socket)) return;
        const updateClientId = this.getSingleClientId(update);
        if (updateClientId === null || updateClientId !== data.clientId) return;

        const existingIdentity = socket.data.collabAwareness as SocketAwarenessIdentity | undefined;
        if (existingIdentity && (existingIdentity.projectId !== projectId || existingIdentity.clientId !== data.clientId)) return;
        if (!await this.documents.claimAwarenessClient(projectId, data.clientId, socket.id)) {
            socket.emit("collaboration-error", { message: "This cursor session is already connected elsewhere" });
            return;
        }

        const meta = await redis.hgetall(`userMeta:${userId}`);
        socket.data.collabAwareness = { projectId, clientId: data.clientId } satisfies SocketAwarenessIdentity;
        await this.documents.acceptAwareness(projectId, data.clientId, socket.id, update, {
            id: userId,
            name: (socket.data.userName as string) || meta.name || "User",
            color: meta.color || "#4f8cff",
        });
    }

    private async handleRemove(data: Pick<AwarenessEvent, "projectId" | "clientId">, socket: Socket): Promise<void> {
        const identity = socket.data.collabAwareness as SocketAwarenessIdentity | undefined;
        if (!identity || data?.projectId !== identity.projectId || data.clientId !== identity.clientId) return;
        await this.documents.removeAwarenessClient(identity.projectId, identity.clientId, socket.id);
        delete socket.data.collabAwareness;
    }

    private async removeSocketPresence(socket: Socket): Promise<void> {
        const identity = socket.data.collabAwareness as SocketAwarenessIdentity | undefined;
        if (!identity) return;
        try {
            await this.documents.removeAwarenessClient(identity.projectId, identity.clientId, socket.id);
        } catch (error) {
            logger.warn({ err: error, socketId: socket.id }, "Could not remove disconnected cursor presence");
        } finally {
            delete socket.data.collabAwareness;
        }
    }

    private async isEnabled(projectId: string): Promise<boolean> {
        if (this.labEnabled) return true;
        return this.collaborationEnabled && await this.documents.isProjectEnabled(projectId);
    }

    private getJoinedProject(data: AwarenessEvent, socket: Socket): string | null {
        if (!data || typeof data.projectId !== "string" || data.projectId !== socket.data.projectId || !socket.rooms.has(data.projectId)) return null;
        return data.projectId;
    }

    private asUint8Array(update: unknown): Uint8Array | null {
        if (update instanceof Uint8Array) return update;
        if (update instanceof ArrayBuffer) return new Uint8Array(update);
        if (Array.isArray(update) && update.every(value => Number.isInteger(value) && value >= 0 && value <= 255)) {
            return Uint8Array.from(update);
        }
        return null;
    }

    private getSingleClientId(update: Uint8Array): number | null {
        try {
            const decoder = decoding.createDecoder(update);
            if (decoding.readVarUint(decoder) !== 1) return null;
            const clientId = decoding.readVarUint(decoder);
            decoding.readVarUint(decoder); // awareness clock
            const state = JSON.parse(decoding.readVarString(decoder)) as Record<string, unknown> | null;
            if (!state || typeof state !== "object" || Array.isArray(state)) return null;
            if (state.selection && typeof state.selection === "object") {
                const selection = state.selection as Record<string, unknown>;
                if (!selection.anchor || typeof selection.anchor !== "object"
                    || !selection.head || typeof selection.head !== "object") return null;
            }
            return clientId;
        } catch { return null; }
    }

    private consumeRateLimit(socket: Socket): boolean {
        const now = Date.now();
        const limits = (socket.data.eventLimits || {}) as Record<string, { startedAt: number; count: number }>;
        let state = limits.yjsAwareness;
        if (!state || now - state.startedAt >= 1000) state = { startedAt: now, count: 0 };
        state.count += 1;
        limits.yjsAwareness = state;
        socket.data.eventLimits = limits;
        return state.count <= AWARENESS_PER_SECOND;
    }

    private runSafely(socket: Socket, handler: () => Promise<void>): void {
        this.enqueue(socket, handler);
    }

    private enqueue(socket: Socket, handler: () => Promise<void>): void {
        const previous = this.socketQueues.get(socket) || Promise.resolve();
        const current = previous.then(handler).catch(error => {
            logger.error({ err: error, socketId: socket.id }, "Yjs awareness event failed");
            if (socket.connected) socket.emit("collaboration-error", { message: "Could not process the cursor update" });
        });
        this.socketQueues.set(socket, current);
        void current.then(() => {
            if (this.socketQueues.get(socket) === current) this.socketQueues.delete(socket);
        });
    }
}
