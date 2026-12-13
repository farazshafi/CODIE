import { Server } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import redis from "../config/redis";

export class SocketEventPublisher {
    private io: Server | null = null;
    private redisClients: typeof redis[] = [];

    async startRedis() {
        if (this.io) return;
        const pub = redis.duplicate(), sub = redis.duplicate();
        this.redisClients = [pub, sub];
        this.redisClients.forEach(client => client.on("error", () => undefined));
        try {
            await Promise.all(this.redisClients.map(client => client.status === "ready" ? Promise.resolve() : new Promise<void>((resolve, reject) => {
                const ready = () => { clearTimeout(timeout); client.off("ready", ready); resolve(); };
                const timeout = setTimeout(() => { client.off("ready", ready); reject(new Error("Redis publisher connection timed out")); }, 5000);
                client.once("ready", ready);
            })));
            // A headless Socket.IO server uses the existing Redis adapter protocol.
            // It has no HTTP listener and broadcasts into the API servers' rooms.
            this.io = new Server({ serveClient: false });
            this.io.adapter(createAdapter(pub, sub, { key: process.env.SOCKET_REDIS_KEY || "socket.io" }));
        } catch (error) { this.redisClients.forEach(client => client.disconnect()); this.redisClients = []; throw error; }
    }

    async stopRedis() {
        if (!this.redisClients.length) return;
        await this.io?.of("/").adapter.close(); this.io?.removeAllListeners(); this.io = null;
        await Promise.all(this.redisClients.map(client => client.quit().catch(() => client.disconnect())));
        this.redisClients = [];
    }

    private disconnectAuthRoom(room: string) {
        this.io?.to(room).emit("auth:expired");
        this.io?.in(room).disconnectSockets(true);
    }

    disconnectAuthSession(id: string) { this.disconnectAuthRoom("auth:session:" + id); }

    disconnectAuthUser(id: string) { this.disconnectAuthRoom("user:" + id); }

    attach(io: Server): void {
        this.io = io;
    }

    enableProjectSharing(projectId: string): void {
        this.io?.to(projectId).emit("project:collaboration-enabled", { projectId });
    }

    resetProjectRoom(projectId: string, event: "project:deleted"): void {
        this.io?.to(projectId).emit(event, { projectId });
        this.io?.in(projectId).socketsLeave(projectId);
    }

    publishPermissionChange(projectId: string, userId: string, role: "owner" | "editor" | "viewer" | null): void {
        this.io?.to(`user:${userId}`).emit("collaboration-permission-changed", {
            projectId,
            role,
            message: role ? `Your project permission changed to ${role}` : "Your project access was removed",
        });
        this.io?.to(`user:${userId}`).emit("updated-role", {
            message: role ? `Your permission changed to ${role}` : "Your project access was removed",
        });
        this.io?.to(`user:${userId}`).emit("refetch-permission");
        this.io?.to(projectId).emit("refetch-permission");
        if (!role) {
            this.io?.in(`user:${userId}`).socketsLeave(projectId);
            this.io?.to(projectId).emit("webrtc:user-left-huddle", { projectId, userId });
        }
        if (role === "viewer") this.io?.to(projectId).emit("cursor-remove", { userId });
    }

    publishExamMonitorEvent(classroomId: string, userId: string, payload: unknown): void {
        this.io?.to(`exam:monitor:${classroomId}:${userId}`).emit("exam:live", { classroomId, userId, ...payload as object });
    }

    publishClassroomEvent(classroomId: string, event: string, payload: unknown): void {
        this.io?.to(`classroom:${classroomId}`).emit(event, payload);
    }

    publishUserEvent(userId: string, event: string, payload: unknown): void {
        this.io?.to(`user:${userId}`).emit(event, payload);
    }

    removeUserFromClassroom(classroomId: string, userId: string): void {
        this.io?.in(`user:${userId}`).socketsLeave(`classroom:${classroomId}`);
        this.io?.in(`user:${userId}`).socketsLeave(`classroom:workspace:${classroomId}`);
    }

    closeClassroomCommunication(classroomId: string): void {
        this.io?.in(`classroom:${classroomId}`).socketsLeave(`classroom:${classroomId}`);
        this.closeClassroomWorkspace(classroomId);
    }

    closeClassroomWorkspace(classroomId: string): void {
        this.io?.in(`classroom:workspace:${classroomId}`).socketsLeave(`classroom:workspace:${classroomId}`);
    }
}
