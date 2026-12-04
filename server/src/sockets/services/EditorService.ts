import { IRoom } from "../../models/RoomModel";
import { IProjectRepository } from "../../repositories/interface/IProjectRepository";
import { IRoomRepository } from "../../repositories/interface/IRoomRepository";
import { IOnlineUserRepository } from "../repositories/interface/IOnlineUserRepository";
import { IEditorService } from "./interface/IEditorService";
import redis from "../../config/redis";

export class EditorService implements IEditorService {
    constructor(
        private readonly _onlineUserRepo: IOnlineUserRepository,
        private readonly _roomRepository: IRoomRepository,
        private readonly _projectRepository: IProjectRepository
    ) { }

    async joinRoom(projectId: string, userId: string, socketId: string): Promise<string[]> {
        await this._onlineUserRepo.addUserToRoom(projectId, userId, socketId);
        return this._onlineUserRepo.getUsersInRoom(projectId);
    }

    async leaveRoom(projectId: string, userId: string, socketId: string): Promise<string[]> {
        await this._onlineUserRepo.removeUserFromRoom(projectId, userId, socketId);
        return this._onlineUserRepo.getUsersInRoom(projectId);
    }

    async getOnlineUsers(projectId: string): Promise<string[]> {
        return this._onlineUserRepo.getUsersInRoom(projectId);
    }

    async getRoomByProjectId(projectId: string): Promise<IRoom> {
        return await this._roomRepository.getRoomByProjectId(projectId)
    }

    async saveCode(projectId: string, code: string): Promise<void> {
        await this._projectRepository.updateCode(projectId, code)
    }

    async isUserOnline(projectId: string, userId: string): Promise<boolean> {
        return await this._onlineUserRepo.isUserOnline(projectId, userId)
    }

    async getSocketIdByUserId(userId: string, projectId: string): Promise<string | null> {
        return await this._onlineUserRepo.getSocketIdByUserId(projectId, userId)
    }

    async getProjectRole(projectId: string, userId: string): Promise<"owner" | "editor" | "viewer" | null> {
        const project = await this._projectRepository.findById(projectId);
        if (!project) return null;
        if (project.userId.toString() === userId) return "owner";

        if (project.collaborationPaused) return null;
        const room = await this._roomRepository.getRoomByProjectId(projectId);
        const collaborator = room?.collaborators?.find((item: any) => {
            const collaboratorId = item.user?._id?.toString?.() || item.user?.toString?.();
            return collaboratorId === userId;
        });
        return collaborator?.role || null;
    }

    async refreshProjectRole(projectId: string, userId: string): Promise<"owner" | "editor" | "viewer" | null> {
        const role = await this.getProjectRole(projectId, userId);
        const key = `project:${projectId}:roles`;
        if (role) {
            await redis.hset(key, userId, role);
            await redis.expire(key, 3600);
        } else {
            await redis.hdel(key, userId);
        }
        return role;
    }

    async cacheProjectRole(projectId: string, userId: string, role: "owner" | "editor" | "viewer"): Promise<void> {
        const key = `project:${projectId}:roles`;
        await redis.hset(key, userId, role);
        await redis.expire(key, 3600);
    }

    async getCachedProjectRole(projectId: string, userId: string): Promise<"owner" | "editor" | "viewer" | null> {
        const key = `project:${projectId}:roles`;
        const role = await redis.hget(key, userId);
        if (role === "owner" || role === "editor" || role === "viewer") {
            return role;
        }
        return this.refreshProjectRole(projectId, userId);
    }

    async isCollaborationEnabled(projectId: string): Promise<boolean> {
        const key = `project:${projectId}:collaboration-enabled`;
        const cached = await redis.get(key);
        if (cached === "true") return true;
        if (cached === "false") return false;
        const project = await this._projectRepository.findById(projectId);
        const enabled = Boolean(project?.collaborationEnabled);
        await redis.set(key, String(enabled), "EX", 30);
        return enabled;
    }

    async removeUserFromRoom(projectId: string, userId: string): Promise<void> {
        const key = `room:${projectId}:users`;
        const sockets = await redis.hgetall(key);
        const socketIds = Object.entries(sockets)
            .filter(([, storedUserId]) => storedUserId === userId)
            .map(([socketId]) => socketId);
        if (socketIds.length) {
            await redis.hdel(key, ...socketIds);
            await redis.hdel("huddle:" + projectId, ...socketIds);
        }
        await redis.hdel(`project:${projectId}:roles`, userId);
    }

}
