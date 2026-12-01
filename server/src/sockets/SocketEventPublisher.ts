import { Server } from "socket.io";

export class SocketEventPublisher {
    private io: Server | null = null;

    attach(io: Server): void {
        this.io = io;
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
        if (!role) this.io?.in(`user:${userId}`).socketsLeave(projectId);
        if (role === "viewer") this.io?.to(projectId).emit("cursor-remove", { userId });
    }
}
