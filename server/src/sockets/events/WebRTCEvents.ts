import { Server, Socket } from "socket.io";
import { IEventHandler } from "./EventHandler";
import redis from "../../config/redis";
import { requireProjectAccess } from "../../services/projectAccess";
import { logger } from "../../utils/logger";
import { LiveKitMediaService } from "../../services/LiveKitMediaService";
import { HttpError } from "../../utils/HttpError";

type Signal = { projectId: string; targetUserId?: string; isSpeaking?: boolean; isVideoOn?: boolean };
type Participant = { socketId: string; userId: string; userName: string };
const key = (id: string) => "huddle:" + id;

export class WebRTCEvents implements IEventHandler {
    constructor(private readonly io: Server, private readonly media = LiveKitMediaService.fromEnv()) {}

    register(socket: Socket) {
        socket.on("project:media:join", async (data: { projectId?: string } | undefined, ack?: (result: object) => void) => {
            if (typeof ack !== "function") return;
            try {
                const projectId = data?.projectId;
                if (!projectId || socket.data.projectId !== projectId || !socket.rooms.has(projectId)) throw new HttpError(403, "Join the project first");
                await requireProjectAccess(projectId, socket.data.userId);
                const grants = { canPublish: true, canSubscribe: true, canPublishSources: ["camera", "microphone"] as ("camera" | "microphone")[], canPublishData: false as const, canUpdateOwnMetadata: false as const };
                const session = await this.media.createSession("project-" + projectId.toLowerCase(), socket.data.userId, socket.data.userName || "Developer", grants);
                ack({ ok: true, ...session });
            } catch (error) {
                ack({ ok: false, error: error instanceof HttpError ? error.message : "Project media is unavailable" });
            }
        });
        const bind = (event: string, handler: (data: Signal) => Promise<void>) => {
            socket.on("webrtc:" + event, (data: Signal) => {
                if (typeof data?.projectId !== "string" || !socket.rooms.has(data.projectId)) return;
                void handler(data).catch(error => logger.warn({ err: error, event }, "Project huddle event rejected"));
            });
        };
        bind("join-huddle", async ({ projectId }) => {
            const userId = socket.data.userId as string;
            await requireProjectAccess(projectId, userId);
            if (!socket.rooms.has(projectId)) return;
            if (socket.data.huddleProjectId && socket.data.huddleProjectId !== projectId) await this.onDisconnect(socket);
            const participant = { socketId: socket.id, userId, userName: socket.data.userName || "Developer" };
            socket.data.huddleProjectId = projectId;
            await redis.multi().hset(key(projectId), socket.id, JSON.stringify(participant)).expire(key(projectId), 86400).exec();
            if (!socket.rooms.has(projectId)) { await this.onDisconnect(socket); return; }
            socket.to(projectId).emit("webrtc:user-joined-huddle", participant);
            const members = await this.members(projectId);
            socket.emit("webrtc:huddle-participants", members);
        });
        bind("leave-huddle", async ({ projectId }) => {
            if (socket.data.huddleProjectId === projectId) await this.onDisconnect(socket);
        });

        for (const [request, event] of [["speaking-state", "speaking-state"], ["video-state", "video-state"], ["raise-hand", "hand-raised"], ["lower-hand", "hand-lowered"]] as const) {
            bind(request, async data => {
                if (socket.data.huddleProjectId !== data.projectId) return;
                socket.to(data.projectId).emit("webrtc:" + event, {
                    projectId: data.projectId, userId: socket.data.userId, userName: socket.data.userName,
                    isSpeaking: data.isSpeaking === true, isVideoOn: data.isVideoOn === true,
                });
            });
        }
        bind("mute-peer", async ({ projectId, targetUserId }) => {
            await requireProjectAccess(projectId, socket.data.userId, "owner");
            const peers = await this.members(projectId);
            for (const peer of peers.filter(p => p.userId === targetUserId)) {
                this.io.to(peer.socketId).emit("webrtc:force-muted", { projectId, targetUserId });
            }
        });
        bind("mute-all", async ({ projectId }) => {
            await requireProjectAccess(projectId, socket.data.userId, "owner");
            socket.to(projectId).emit("webrtc:force-muted-all", { projectId });
        });
        socket.on("leave-project", () => {
            void this.onDisconnect(socket).catch(error => logger.warn({ err: error }, "Could not clear project huddle"));
        });
    }

    private async members(projectId: string): Promise<Participant[]> {
        const records = await redis.hgetall(key(projectId));
        const joined = await this.io.in(projectId).allSockets();
        return Object.entries(records).filter(([socketId]) => joined.has(socketId)).map(([, raw]) => JSON.parse(raw) as Participant);
    }

    async onDisconnect(socket: Socket) {
        const projectId = socket.data.huddleProjectId as string | undefined;
        if (!projectId) return;
        delete socket.data.huddleProjectId;
        if (await redis.hdel(key(projectId), socket.id)) {
            socket.to(projectId).emit("webrtc:user-left-huddle", {
                userId: socket.data.userId, userName: socket.data.userName, socketId: socket.id,
            });
        }
    }
}
