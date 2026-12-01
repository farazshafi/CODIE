import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, modifyAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import { randomUUID } from "node:crypto";
import { IProjectRepository } from "../repositories/interface/IProjectRepository";
import { CollaborationUpdateModel } from "../models/CollaborationUpdateModel";
import { CollaborationSnapshotModel } from "../models/CollaborationSnapshotModel";
import redis from "../config/redis";
import { logger } from "../utils/logger";

export interface CollaborationDocument { doc: Y.Doc; awareness: Awareness; language: string; }
type PendingUpdate = { updates: Uint8Array[]; bytes: number };
const FLUSH_INTERVAL_MS = 1000;
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const SNAPSHOT_UPDATE_LIMIT = 1000;
const SNAPSHOT_LOG_BYTES = 4 * 1024 * 1024;
const remoteOrigin = "redis-yjs-update";
const remoteAwarenessOrigin = "redis-yjs-awareness";

/** Process-local hot documents; MongoDB is durable state and Redis is cross-process transport. */
export class CollaborationDocumentManager {
    private readonly documents = new Map<string, Promise<CollaborationDocument>>();
    private readonly pending = new Map<string, PendingUpdate>();
    private io?: { local: { to(room: string): { emit(event: string, data: unknown): void } } };
    private readonly snapshotTimes = new Map<string, number>();
    private readonly updateCounts = new Map<string, number>();
    private readonly updateBytes = new Map<string, number>();
    private timer?: NodeJS.Timeout;
    private subscriber?: ReturnType<typeof redis.duplicate>;

    constructor(private readonly projectRepository: IProjectRepository) { }

    start(io: { local: { to(room: string): { emit(event: string, data: unknown): void } } }): void {
        this.io = io;
        this.subscriber = redis.duplicate();
        void this.subscriber.psubscribe("collab:updates:*", "collab:awareness:*").catch(error =>
            logger.error({ err: error }, "Could not subscribe to collaboration updates"));
        this.subscriber.on("pmessage", (_pattern, channel, payload) => {
            const awarenessMessage = channel.startsWith("collab:awareness:");
            const prefix = awarenessMessage ? "collab:awareness:" : "collab:updates:";
            const projectId = channel.slice(prefix.length);
            try {
                if (awarenessMessage) {
                    const message = JSON.parse(payload) as AwarenessRelay;
                    void this.applyRelayedAwareness(projectId, message);
                    return;
                }
                const update = Uint8Array.from(Buffer.from(payload, "base64"));
                void this.applyRelayedUpdate(projectId, update);
            } catch { /* Ignore malformed messages; sender validates updates before publishing. */ }
        });
        this.timer = setInterval(() => {
            void this.flushAll().catch(error => logger.error({ err: error }, "Could not flush collaboration updates"));
        }, FLUSH_INTERVAL_MS);
        this.timer.unref();
    }

    async get(projectId: string): Promise<CollaborationDocument> {
        const existing = this.documents.get(projectId);
        if (existing) return existing;
        const loading = this.load(projectId);
        this.documents.set(projectId, loading);
        try { return await loading; }
        catch (error) {
            if (this.documents.get(projectId) === loading) this.documents.delete(projectId);
            throw error;
        }
    }

    async isProjectEnabled(projectId: string): Promise<boolean> {
        const key = `project:${projectId}:collaboration-enabled`;
        const cached = await redis.get(key);
        if (cached === "true") return true;
        if (cached === "false") return false;
        const project = await this.projectRepository.findById(projectId);
        const enabled = Boolean(project?.collaborationEnabled);
        await redis.set(key, String(enabled), "EX", 30);
        return enabled;
    }

    async acceptUpdate(projectId: string, update: Uint8Array): Promise<void> {
        const { doc } = await this.get(projectId);
        Y.applyUpdate(doc, update, "socket-client-update");
        this.queue(projectId, update);
        await redis.publish(`collab:updates:${projectId}`, Buffer.from(update).toString("base64"));
        // Socket.IO Redis adapter broadcasts this room event to all server instances.
        // Redis subscriber relays the accepted update to local Socket.IO clients.
    }

    async claimAwarenessClient(projectId: string, clientId: number, socketId: string): Promise<boolean> {
        const { awareness } = await this.get(projectId);
        if (clientId === awareness.clientID) return false;
        const key = this.awarenessOwnerKey(projectId, clientId);
        const created = await redis.set(key, socketId, "EX", 60, "NX");
        if (created === "OK") return true;
        const owner = await redis.get(key);
        if (owner !== socketId) return false;
        await redis.expire(key, 60);
        return true;
    }

    async acceptAwareness(
        projectId: string,
        clientId: number,
        socketId: string,
        update: Uint8Array,
        user: { id: string; name: string; color: string },
    ): Promise<void> {
        const document = await this.get(projectId);
        const trustedUpdate = modifyAwarenessUpdate(update, state =>
            state === null ? null : { ...state, user },
        );
        applyAwarenessUpdate(document.awareness, trustedUpdate, "socket-awareness-update");
        await redis.expire(this.awarenessOwnerKey(projectId, clientId), 60);
        const message: AwarenessRelay = {
            clientId,
            update: Buffer.from(trustedUpdate).toString("base64"),
            user,
        };
        await redis.publish(`collab:awareness:${projectId}`, JSON.stringify(message));
    }

    async getAwarenessState(projectId: string): Promise<Uint8Array> {
        const { awareness } = await this.get(projectId);
        const clients = [...awareness.getStates().keys()].filter(clientId =>
            clientId !== awareness.clientID && Boolean(awareness.getStates().get(clientId)?.selection),
        );
        return encodeAwarenessUpdate(awareness, clients);
    }

    async removeAwarenessClient(projectId: string, clientId: number, socketId: string): Promise<void> {
        const ownerKey = this.awarenessOwnerKey(projectId, clientId);
        const owner = await redis.get(ownerKey);
        if (owner !== socketId) return;
        const { awareness } = await this.get(projectId);
        removeAwarenessStates(awareness, [clientId], "socket-awareness-remove");
        const update = encodeAwarenessUpdate(awareness, [clientId]);
        const message: AwarenessRelay = {
            clientId,
            update: Buffer.from(update).toString("base64"),
            user: { id: "", name: "", color: "" },
        };
        await redis.publish(`collab:awareness:${projectId}`, JSON.stringify(message));
        await redis.eval(
            "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
            1, ownerKey, socketId,
        );
    }

    async publishSnapshot(projectId: string): Promise<void> {
        const lockKey = `collab:snapshot-lock:${projectId}`;
        const lockToken = randomUUID();
        if (await redis.set(lockKey, lockToken, "PX", 120000, "NX") !== "OK") return;
        try {
            await this.get(projectId);
            await this.flush(projectId);
            const throughAt = new Date();
            const snapshotDoc = new Y.Doc();
            const previous = await CollaborationSnapshotModel.findOne({ projectId }).lean();
            if (previous?.state) Y.applyUpdate(snapshotDoc, new Uint8Array(previous.state));
            const covered = await CollaborationUpdateModel.find({ projectId, createdAt: { $lte: throughAt } }).sort({ createdAt: 1, _id: 1 }).lean();
            for (const row of covered) Y.applyUpdate(snapshotDoc, new Uint8Array(row.update));
            const snapshot = Y.encodeStateAsUpdate(snapshotDoc);
            await CollaborationSnapshotModel.findOneAndUpdate(
                { projectId }, { projectId, state: Buffer.from(snapshot), throughAt }, { upsert: true, new: true },
            );
            await CollaborationUpdateModel.deleteMany({ projectId, createdAt: { $lte: throughAt } });
            await this.projectRepository.updateCode(projectId, snapshotDoc.getText("code").toString());
            snapshotDoc.destroy();
            this.snapshotTimes.set(projectId, Date.now());
            this.updateCounts.set(projectId, 0);
            this.updateBytes.set(projectId, 0);
        } finally {
            await redis.eval(
                "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
                1, lockKey, lockToken,
            );
        }
    }

    async dispose(): Promise<void> {
        if (this.timer) clearInterval(this.timer);
        await this.flushAll();
        await this.subscriber?.quit();
        for (const loading of this.documents.values()) {
            try {
                const { doc, awareness } = await loading;
                awareness.destroy();
                doc.destroy();
            } catch { /* failed load */ }
        }
        this.documents.clear();
    }

    private async load(projectId: string): Promise<CollaborationDocument> {
        const project = await this.projectRepository.findById(projectId);
        if (!project) throw new Error("Project not found");
        const doc = new Y.Doc();
        const awareness = new Awareness(doc);
        const snapshot = await CollaborationSnapshotModel.findOne({ projectId }).lean();
        this.snapshotTimes.set(projectId, snapshot?.updatedAt?.getTime?.() || Date.now());
        if (snapshot?.state) Y.applyUpdate(doc, new Uint8Array(snapshot.state));
        const query = snapshot?.throughAt ? { projectId, createdAt: { $gt: snapshot.throughAt } } : { projectId };
        const updates = await CollaborationUpdateModel.find(query).sort({ createdAt: 1, _id: 1 }).lean();
        for (const row of updates) Y.applyUpdate(doc, new Uint8Array(row.update));
        if (!snapshot && updates.length === 0 && project.projectCode) doc.getText("code").insert(0, project.projectCode);
        return { doc, awareness, language: project.projectLanguage || "javascript" };
    }

    private async applyRelayedUpdate(projectId: string, update: Uint8Array): Promise<void> {
        try {
            const { doc } = await this.get(projectId);
            Y.applyUpdate(doc, update, remoteOrigin);
            // The originating node persists the update; this node only fans it out locally.
            this.io?.local.to(projectId).emit("collab:update", { projectId, update });
        } catch { /* A relay can arrive for a project deleted during delivery. */ }
    }

    private async applyRelayedAwareness(projectId: string, message: AwarenessRelay): Promise<void> {
        try {
            const { awareness } = await this.get(projectId);
            const update = Uint8Array.from(Buffer.from(message.update, "base64"));
            applyAwarenessUpdate(awareness, update, remoteAwarenessOrigin);
            this.io?.local.to(projectId).emit("collab:awareness-update", {
                projectId,
                clientId: message.clientId,
                update,
            });
        } catch { /* Ignore presence for projects removed during delivery. */ }
    }

    private awarenessOwnerKey(projectId: string, clientId: number): string {
        return `collab:awareness-owner:${projectId}:${clientId}`;
    }

    private queue(projectId: string, update: Uint8Array): void {
        const state = this.pending.get(projectId) || { updates: [], bytes: 0 };
        state.updates.push(update);
        state.bytes += update.byteLength;
        this.pending.set(projectId, state);
        this.updateCounts.set(projectId, (this.updateCounts.get(projectId) || 0) + 1);
        this.updateBytes.set(projectId, (this.updateBytes.get(projectId) || 0) + update.byteLength);
    }

    private async flushAll(): Promise<void> {
        await Promise.all([...this.pending.keys()].map(id => this.flush(id)));
        const now = Date.now();
        for (const [projectId, loaded] of this.documents) {
            await loaded;
            if (now - (this.snapshotTimes.get(projectId) || 0) > SNAPSHOT_INTERVAL_MS
                || (this.updateCounts.get(projectId) || 0) >= SNAPSHOT_UPDATE_LIMIT
                || (this.updateBytes.get(projectId) || 0) >= SNAPSHOT_LOG_BYTES) {
                try { await this.publishSnapshot(projectId); } catch { /* Retry on the next flush tick. */ }
            }
        }
    }

    private async flush(projectId: string): Promise<void> {
        const batch = this.pending.get(projectId);
        if (!batch?.updates.length) return;
        const update = Y.mergeUpdates(batch.updates);
        const updateId = randomUUID();
        await CollaborationUpdateModel.create({ projectId, updateId, update: Buffer.from(update) });
        if (this.pending.get(projectId) === batch) this.pending.delete(projectId);
    }
}

interface AwarenessRelay {
    clientId: number;
    update: string;
    user: { id: string; name: string; color: string };
}
