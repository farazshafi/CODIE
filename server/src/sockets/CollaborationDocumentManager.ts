import { withProjectLock } from "../services/projectLock";
import { loadProjectDocument, persistedYjsBytes } from "../services/projectDocument";
import { HttpError } from "../utils/HttpError";
export { persistedYjsBytes } from "../services/projectDocument";
import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, modifyAwarenessUpdate, removeAwarenessStates } from "y-protocols/awareness";
import { createHash, randomUUID } from "node:crypto";
import { IProjectRepository } from "../repositories/interface/IProjectRepository";
import { CollaborationUpdateModel } from "../models/CollaborationUpdateModel";
import { CollaborationSnapshotModel } from "../models/CollaborationSnapshotModel";
import redis from "../config/redis";
import { logger } from "../utils/logger";
import ClassroomWorkspaceModel from "../models/ClassroomWorkspaceModel";

export interface CollaborationDocument { doc: Y.Doc; awareness: Awareness; language: string; }
const FLUSH_INTERVAL_MS = 1000;
const SNAPSHOT_INTERVAL_MS = 5 * 60 * 1000;
const SNAPSHOT_UPDATE_LIMIT = 1000;
const SNAPSHOT_LOG_BYTES = 4 * 1024 * 1024;
const remoteOrigin = "redis-yjs-update";
const remoteAwarenessOrigin = "redis-yjs-awareness";

/** Process-local hot documents; MongoDB is durable state and Redis is cross-process transport. */
export class CollaborationDocumentManager {
    private readonly documents = new Map<string, Promise<CollaborationDocument>>();
    private readonly projectActivity = new Map<string, number>();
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
        void this.subscriber.psubscribe("collab:updates:*", "collab:awareness:*", "collab:project-reset:*").catch(error =>
            logger.error({ err: error }, "Could not subscribe to collaboration updates"));
        this.subscriber.on("pmessage", (_pattern, channel, payload) => {
            if (channel.startsWith("collab:project-reset:")) {
                void this.evictProject(channel.slice("collab:project-reset:".length)).catch(error => logger.warn({ err: error }, "Project document eviction failed"));
                return;
            }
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
        this.projectActivity.set(projectId, Date.now());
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

    /** Classroom teaching documents share the durable snapshot/update collections but use a
     * namespaced document id, so they never share state with personal project documents. */
    async initializeClassroomTeachingDocument(documentId: string, language: string, initialCode: string): Promise<CollaborationDocument> {
        const key = `collab:classroom-init:${documentId}`;
        const token = randomUUID();
        let acquired = false;
        for (let attempt = 0; attempt < 80; attempt++) {
            if (await redis.set(key, token, "PX", 15000, "NX") === "OK") { acquired = true; break; }
            await new Promise(resolve => setTimeout(resolve, 25));
        }
        if (!acquired) throw new Error("Classroom workspace is initializing. Please retry.");
        try {
            const document = await this.getClassroomTeachingDocument(documentId, language, initialCode);
            const snapshot = await CollaborationSnapshotModel.findOne({ projectId: documentId }).lean();
            const hasUpdates = await CollaborationUpdateModel.exists({ projectId: documentId });
            if (!snapshot && !hasUpdates) {
                const throughAt = new Date();
                await CollaborationSnapshotModel.findOneAndUpdate(
                    { projectId: documentId },
                    { $set: { state: Buffer.from(Y.encodeStateAsUpdate(document.doc)), throughAt } },
                    { upsert: true, new: true },
                );
            }
            return document;
        } finally {
            await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, key, token);
        }
    }

    async getClassroomTeachingDocument(documentId: string, language?: string, initialCode = ""): Promise<CollaborationDocument> {
        const existing = this.documents.get(documentId);
        if (existing) return existing;
        const metadata = language
            ? { language }
            : await ClassroomWorkspaceModel.findOne({ documentId }).select("language").lean();
        if (!metadata?.language) throw new Error("Classroom workspace not found");
        const loading = this.loadClassroomDocument(documentId, metadata.language, initialCode);
        this.documents.set(documentId, loading);
        try { return await loading; }
        catch (error) {
            if (this.documents.get(documentId) === loading) this.documents.delete(documentId);
            throw error;
        }
    }

    async getClassroomCode(documentId: string): Promise<string> {
        const { doc } = await this.getClassroomTeachingDocument(documentId);
        return doc.getText("code").toString();
    }

    async replaceClassroomCode(documentId: string, code: string): Promise<void> {
        const { doc } = await this.getClassroomTeachingDocument(documentId);
        const draft = new Y.Doc();
        try {
            Y.applyUpdate(draft, Y.encodeStateAsUpdate(doc));
            const before = Y.encodeStateVector(draft);
            const text = draft.getText("code");
            if (text.toString() === code) return;
            draft.transact(() => {
                if (text.length) text.delete(0, text.length);
                if (code) text.insert(0, code);
            });
            await this.acceptClassroomUpdate(documentId, Y.encodeStateAsUpdate(draft, before));
        } finally { draft.destroy(); }
    }

    async syncClassroomDocument(documentId: string, language: string): Promise<CollaborationDocument> {
        const persisted = await this.loadClassroomDocument(documentId, language, "");
        try {
            const cached = await this.getClassroomTeachingDocument(documentId, language);
            Y.applyUpdate(cached.doc, Y.encodeStateAsUpdate(persisted.doc));
            return cached;
        } finally {
            persisted.awareness.destroy();
            persisted.doc.destroy();
        }
    }

    async acceptClassroomUpdate(documentId: string, update: Uint8Array): Promise<void> {
        const { doc } = await this.getClassroomTeachingDocument(documentId);
        const updateId = createHash("sha256").update(update).digest("hex");
        // A lost acknowledgement can resend the same bytes safely.
        await CollaborationUpdateModel.updateOne(
            { projectId: documentId, updateId },
            { $setOnInsert: { update: Buffer.from(update) } },
            { upsert: true },
        );
        Y.applyUpdate(doc, update, "classroom-socket-client-update");
        this.updateCounts.set(documentId, (this.updateCounts.get(documentId) || 0) + 1);
        this.updateBytes.set(documentId, (this.updateBytes.get(documentId) || 0) + update.byteLength);
        await redis.publish(`collab:updates:${documentId}`, Buffer.from(update).toString("base64"));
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

    async syncProject(projectId: string) {
        return withProjectLock(projectId, async () => {
            const project = await this.projectRepository.findById(projectId);
            if (!project) throw new HttpError(404, "Project not found");
            const { doc, snapshot } = await loadProjectDocument(projectId, project.projectCode);
            try {
                const state = Y.encodeStateAsUpdate(doc);
                if (!snapshot) {
                    await CollaborationSnapshotModel.updateOne({ projectId }, { state: Buffer.from(state) }, { upsert: true });
                }
                const hot = await this.get(projectId);
                Y.applyUpdate(hot.doc, state);
                return { state, language: project.projectLanguage };
            } finally { doc.destroy(); }
        });
    }

    async acceptUpdate(projectId: string, update: Uint8Array, authorize?: () => Promise<boolean>): Promise<void> {
        await withProjectLock(projectId, async () => {
            const project = await this.projectRepository.findById(projectId);
            if (!project || (authorize && !await authorize())) {
                throw new HttpError(403, "Project editing is unavailable");
            }
            const { doc } = await this.get(projectId);
            // Decode before writing; broadcast only after MongoDB accepts the update.
            Y.decodeUpdate(update);
            await CollaborationUpdateModel.create({ projectId, updateId: randomUUID(), update: Buffer.from(update) });
            Y.applyUpdate(doc, update, "socket-client-update");
            this.updateCounts.set(projectId, (this.updateCounts.get(projectId) || 0) + 1);
            this.updateBytes.set(projectId, (this.updateBytes.get(projectId) || 0) + update.byteLength);
            await redis.publish("collab:updates:" + projectId, Buffer.from(update).toString("base64"));
        });
    }

    private async evictProject(projectId: string): Promise<void> {
        const loaded = this.documents.get(projectId);
        this.documents.delete(projectId);
        this.projectActivity.delete(projectId);
        this.snapshotTimes.delete(projectId);
        this.updateCounts.delete(projectId);
        this.updateBytes.delete(projectId);
        if (loaded) {
            const { awareness, doc } = await loaded;
            awareness.destroy();
            doc.destroy();
        }
    }

    async claimAwarenessClient(projectId: string, clientId: number, socketId: string): Promise<boolean> {
        const { awareness } = await this.getByDocumentKey(projectId);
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
        const document = await this.getByDocumentKey(projectId);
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
        const { awareness } = await this.getByDocumentKey(projectId);
        const clients = [...awareness.getStates().keys()].filter(clientId =>
            clientId !== awareness.clientID && Boolean(awareness.getStates().get(clientId)?.selection),
        );
        return encodeAwarenessUpdate(awareness, clients);
    }

    async removeAwarenessClient(projectId: string, clientId: number, socketId: string): Promise<void> {
        const ownerKey = this.awarenessOwnerKey(projectId, clientId);
        const owner = await redis.get(ownerKey);
        if (owner !== socketId) return;
        const { awareness } = await this.getByDocumentKey(projectId);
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
        if (!this.isClassroomDocument(projectId)) {
            await withProjectLock(projectId, async () => {
                const project = await this.projectRepository.findById(projectId);
                if (!project) { await this.evictProject(projectId); return; }
                const { doc, updates } = await loadProjectDocument(projectId, project.projectCode);
                try {
                    if (updates.length) {
                        await CollaborationSnapshotModel.updateOne({ projectId }, { state: Buffer.from(Y.encodeStateAsUpdate(doc)) }, { upsert: true });
                        await CollaborationUpdateModel.deleteMany({ _id: { $in: updates.map(row => row._id) } });
                        await this.projectRepository.updateCode(projectId, doc.getText("code").toString());
                    }
                } finally { doc.destroy(); }
            });
            this.snapshotTimes.set(projectId, Date.now());
            this.updateCounts.delete(projectId);
            this.updateBytes.delete(projectId);
            return;
        }
        const lockKey = `collab:snapshot-lock:${projectId}`;
        const lockToken = randomUUID();
        if (await redis.set(lockKey, lockToken, "PX", 120000, "NX") !== "OK") return;
        try {
            const covered = await CollaborationUpdateModel.find({ projectId }).sort({ createdAt: 1, _id: 1 }).lean();
            if (covered.length) {
                const snapshotDoc = new Y.Doc();
                try {
                    const previous = await CollaborationSnapshotModel.findOne({ projectId }).lean();
                    if (previous?.state) Y.applyUpdate(snapshotDoc, persistedYjsBytes(previous.state));
                    for (const row of covered) Y.applyUpdate(snapshotDoc, persistedYjsBytes(row.update));
                    await CollaborationSnapshotModel.updateOne(
                        { projectId }, { $set: { state: Buffer.from(Y.encodeStateAsUpdate(snapshotDoc)), throughAt: new Date() } },
                        { upsert: true },
                    );
                    // Only remove rows actually represented by this snapshot.
                    await CollaborationUpdateModel.deleteMany({ projectId, _id: { $in: covered.map(row => row._id) } });
                } finally { snapshotDoc.destroy(); }
            }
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
        const { doc, snapshot } = await loadProjectDocument(projectId, project.projectCode);
        this.snapshotTimes.set(projectId, snapshot?.updatedAt?.getTime?.() || Date.now());
        return { doc, awareness: new Awareness(doc), language: project.projectLanguage || "javascript" };
    }

    private async loadClassroomDocument(documentId: string, language: string, initialCode: string): Promise<CollaborationDocument> {
        const doc = new Y.Doc();
        const awareness = new Awareness(doc);
        // Read log rows first so compaction cannot move them out from between these reads.
        const updates = await CollaborationUpdateModel.find({ projectId: documentId }).sort({ createdAt: 1, _id: 1 }).lean();
        const snapshot = await CollaborationSnapshotModel.findOne({ projectId: documentId }).lean();
        this.snapshotTimes.set(documentId, snapshot?.updatedAt?.getTime?.() || Date.now());
        if (snapshot?.state) Y.applyUpdate(doc, persistedYjsBytes(snapshot.state));
        for (const row of updates) Y.applyUpdate(doc, persistedYjsBytes(row.update));
        if (!snapshot && updates.length === 0 && initialCode) doc.getText("code").insert(0, initialCode);
        return { doc, awareness, language };
    }

    private async getByDocumentKey(documentId: string): Promise<CollaborationDocument> {
        if (this.isClassroomDocument(documentId)) return this.getClassroomTeachingDocument(documentId);
        return this.get(documentId);
    }

    private isClassroomDocument(documentId: string): boolean {
        return documentId.startsWith("classroom-workspace:");
    }

    private isTeachingDocument(documentId: string): boolean {
        return documentId.endsWith(":teaching");
    }

    private async applyRelayedUpdate(projectId: string, update: Uint8Array): Promise<void> {
        try {
            const { doc } = await this.getByDocumentKey(projectId);
            Y.applyUpdate(doc, update, remoteOrigin);
            // The originating node persists the update; this node only fans it out locally.
            if (this.isTeachingDocument(projectId)) {
                const classroomId = projectId.slice("classroom-workspace:".length, -":teaching".length);
                this.io?.local.to(`classroom:workspace:${classroomId}`).emit("classroom:yjs:update", { documentId: projectId, update: Buffer.from(update).toString("base64") });
            } else if (!this.isClassroomDocument(projectId)) this.io?.local.to(projectId).emit("collab:update", { projectId, update });
        } catch { /* A relay can arrive for a project deleted during delivery. */ }
    }

    private async applyRelayedAwareness(projectId: string, message: AwarenessRelay): Promise<void> {
        try {
            const { awareness } = await this.getByDocumentKey(projectId);
            const update = Uint8Array.from(Buffer.from(message.update, "base64"));
            applyAwarenessUpdate(awareness, update, remoteAwarenessOrigin);
            if (this.isTeachingDocument(projectId)) {
                const classroomId = projectId.slice("classroom-workspace:".length, -":teaching".length);
                this.io?.local.to(`classroom:workspace:${classroomId}`).emit("classroom:yjs:awareness", { documentId: projectId, clientId: message.clientId, update: Buffer.from(update).toString("base64") });
            } else if (!this.isClassroomDocument(projectId)) this.io?.local.to(projectId).emit("collab:awareness-update", { projectId, clientId: message.clientId, update });
        } catch { /* Ignore presence for projects removed during delivery. */ }
    }

    private awarenessOwnerKey(projectId: string, clientId: number): string {
        return `collab:awareness-owner:${projectId}:${clientId}`;
    }

    private async flushAll(): Promise<void> {
        if (this.flushing) return this.flushing;
        this.flushing = this.flushPending().finally(() => { this.flushing = undefined; });
        return this.flushing;
    }

    private flushing?: Promise<void>;

    private async flushPending(): Promise<void> {
        const now = Date.now();
        for (const [projectId, loaded] of this.documents) {
            await loaded;
            const lastActivity = this.projectActivity.get(projectId);
            if (lastActivity !== undefined && now - lastActivity > 15 * 60 * 1000) {
                await this.evictProject(projectId);
                continue;
            }
            if (now - (this.snapshotTimes.get(projectId) || 0) > SNAPSHOT_INTERVAL_MS
                || (this.updateCounts.get(projectId) || 0) >= SNAPSHOT_UPDATE_LIMIT
                || (this.updateBytes.get(projectId) || 0) >= SNAPSHOT_LOG_BYTES) {
                try { await this.publishSnapshot(projectId); } catch { /* Retry on the next flush tick. */ }
            }
        }
    }


}

interface AwarenessRelay {
    clientId: number;
    update: string;
    user: { id: string; name: string; color: string };
}
