import { HttpError } from "../../utils/HttpError";
import { Socket } from "socket.io";
import { IEventHandler } from "./EventHandler";
import { IEditorService } from "../services/interface/IEditorService";
import { CollaborationDocumentManager } from "../CollaborationDocumentManager";
import { logger } from "../../utils/logger";

const MAX_UPDATE_BYTES = 512 * 1024;
const UPDATES_PER_SECOND = 60;

interface ProjectEvent {
    projectId: string;
}

interface YjsUpdateEvent extends ProjectEvent {
    update: Uint8Array;
}

export class YjsCollaborationEvents implements IEventHandler {
    private readonly labEnabled = String(process.env.YJS_COLLABORATION_LAB_ENABLED).toLowerCase() === "true";
    private readonly collaborationEnabled = String(process.env.YJS_COLLABORATION_ENABLED).toLowerCase() === "true";

    constructor(
        private readonly editorService: IEditorService,
        private readonly documents: CollaborationDocumentManager,
    ) { }

    register(socket: Socket): void {
        socket.on("collab:request-sync", (data: ProjectEvent) => {
            this.runSafely(socket, () => this.handleSyncRequest(data, socket));
        });
        socket.on("collab:update", (data: YjsUpdateEvent, acknowledge?: unknown) => {
            const ack = typeof acknowledge === "function" ? acknowledge : undefined;
            void this.handleUpdate(data, socket).then(ok => ack?.({ ok })).catch(error => {
                logger.warn({ err: error }, "Project update failed");
                const retryable = !(error instanceof HttpError) || error.statusCode >= 500;
                ack?.({ ok: false, retryable });
                if (!ack) socket.emit("collaboration-error", { message: "Could not save this edit" });
            });
        });
    }

    private async handleSyncRequest(data: ProjectEvent, socket: Socket): Promise<void> {
        const projectId = this.getJoinedProject(data, socket);
        if (!projectId) return;
        if (!await this.isEnabled(socket, projectId)) return;
        const userId = socket.data.userId as string | undefined;
        if (!userId || !await this.editorService.getCachedProjectRole(projectId, userId)) {
            socket.emit("collaboration-error", { message: "You do not have access to this project" });
            return;
        }

        const document = await this.documents.syncProject(projectId);
        if (!socket.rooms.has(projectId)) return;
        if (!await this.editorService.getProjectRole(projectId, userId)) return;
        socket.emit("collab:sync-state", {
            projectId,
            state: document.state,
            language: document.language,
        });
        socket.emit("collab:awareness-sync", {
            projectId,
            update: await this.documents.getAwarenessState(projectId),
        });
    }

    private async handleUpdate(data: YjsUpdateEvent, socket: Socket): Promise<boolean> {
        const projectId = this.getJoinedProject(data, socket);
        const userId = socket.data.userId as string | undefined;
        if (!projectId || !userId) return false;
        if (!await this.isEnabled(socket, projectId)) return false;
        if (!this.consumeUpdateLimit(socket)) return false;

        const update = this.asUint8Array(data.update);
        if (!update || update.byteLength === 0 || update.byteLength > MAX_UPDATE_BYTES) {
            socket.emit("collaboration-error", { message: "Invalid or oversized Yjs update" });
            return false;
        }

        const role = await this.editorService.getCachedProjectRole(projectId, userId);
        if (role !== "owner" && role !== "editor") {
            socket.emit("collaboration-error", { message: "You do not have permission to edit this project" });
            return false;
        }

        await this.documents.acceptUpdate(projectId, update, async () => {
            if (!socket.rooms.has(projectId)) return false;
            const currentRole = await this.editorService.getProjectRole(projectId, userId);
            return currentRole === "owner" || currentRole === "editor";
        }, this.labEnabled);
        return true;
    }

    private async isEnabled(socket: Socket, projectId: string): Promise<boolean> {
        const projectEnabled = await this.documents.isProjectEnabled(projectId);
        if (projectEnabled && this.collaborationEnabled) return true;
        if (this.labEnabled) return true;
        socket.emit("collaboration-error", {
            message: "Collaborative editing is disabled for this project.",
        });
        return false;
    }

    private getJoinedProject(data: ProjectEvent, socket: Socket): string | null {
        if (!data || typeof data.projectId !== "string" || data.projectId !== socket.data.projectId || !socket.rooms.has(data.projectId)) {
            socket.emit("collaboration-error", { message: "Join the project before syncing its document" });
            return null;
        }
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

    private consumeUpdateLimit(socket: Socket): boolean {
        const now = Date.now();
        const limits = (socket.data.eventLimits || {}) as Record<string, { startedAt: number; count: number }>;
        let state = limits.yjsUpdate;
        if (!state || now - state.startedAt >= 1000) state = { startedAt: now, count: 0 };
        state.count += 1;
        limits.yjsUpdate = state;
        socket.data.eventLimits = limits;
        return state.count <= UPDATES_PER_SECOND;
    }

    private runSafely(socket: Socket, handler: () => Promise<void>): void {
        void handler().catch(error => {
            logger.error({ err: error, socketId: socket.id }, "Yjs collaboration event failed");
            socket.emit("collaboration-error", { message: "Could not process the Yjs collaboration update" });
        });
    }
}
