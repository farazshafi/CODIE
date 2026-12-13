import mongoose from "mongoose";
import { ProjectModel } from "../models/ProjectModel";
import { RoomModel } from "../models/RoomModel";
import { HttpError } from "../utils/HttpError";

export function validateProjectId(id: string) {
    if (typeof id !== "string" || !mongoose.isObjectIdOrHexString(id)) throw new HttpError(400, "Invalid project ID");
}

export async function requireProjectAccess(projectId: string, userId: string, minimum: "viewer" | "editor" | "owner" = "viewer") {
    validateProjectId(projectId);
    const project = await ProjectModel.findById(projectId).select("userId collaborationEnabled").lean();
    if (!project) throw new HttpError(404, "Project not found");
    if (String(project.userId) === userId) return "owner" as const;
    if (!project.collaborationEnabled) throw new HttpError(403, "Project collaboration is disabled");
    if (minimum === "owner") throw new HttpError(403, "Only the project owner can do this");
    
    const room = await RoomModel.findOne({ projectId, "collaborators.user": userId }).select("collaborators").lean();
    const role = room?.collaborators.find(member => String(member.user) === userId)?.role;
    if ((role !== "editor" && role !== "viewer") || (minimum === "editor" && role !== "editor")) {
        throw new HttpError(403, "You do not have permission for this project");
    }
    return role;
}

export async function requireOpenProjectRoom(projectId: string) {
    const project = await ProjectModel.findById(projectId).select("collaborationEnabled").lean();
    if (!project || !project.collaborationEnabled) throw new HttpError(409, "Project collaboration is unavailable");
}

export async function requireRoomAccess(code: unknown, userId: string, minimum: "viewer" | "owner" = "viewer") {
    if (typeof code !== "string" || !/^[a-f0-9]{8}$/i.test(code)) throw new HttpError(400, "Invalid room code");
    const room = await RoomModel.findOne({ roomId: code }).select("projectId roomId").lean();
    if (!room) throw new HttpError(404, "Room not found");
    const projectId = String(room.projectId);
    const role = await requireProjectAccess(projectId, userId, minimum);
    return { projectId, roomId: room.roomId, role };
}
