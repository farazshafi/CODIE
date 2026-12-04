import { withProjectLock } from "../services/projectLock";
import { requireProjectAccess, requireRoomAccess } from "../services/projectAccess";
import { NextFunction, Request, Response } from "express";
import { IRoomService } from "../services/interface/IRoomService";
import { HttpStatusCode } from "../utils/httpStatusCodes";
import { ApiResponse } from "../utils/ApiResponse";
import { IEditorService } from "../sockets/services/interface/IEditorService";
import { SocketEventPublisher } from "../sockets/SocketEventPublisher";

export class RoomController {
    constructor(
        private readonly _roomService: IRoomService,
        private readonly _editorService: IEditorService,
        private readonly _socketEventPublisher: SocketEventPublisher,
    ) { }

    createRoom = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { projectId } = req.body;
            const ownerId = req?.user?.id;

            const room = await this._roomService.createRoom(projectId, ownerId);

            const response = new ApiResponse(
                HttpStatusCode.CREATED,
                { roomId: room.roomId },
                "Room created successfully"
            );
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

    getRoomByProjectId = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { projectId } = req.params;
            await requireProjectAccess(projectId, req.user.id);
            const room = await this._roomService.getRoomByProjectId(projectId);

            if (!room) {
                const response = new ApiResponse(HttpStatusCode.NOT_FOUND, null, "Room not found");
                res.status(response.statusCode).json(response);
                return;
            }

            const response = new ApiResponse(HttpStatusCode.OK, room, "Room fetched successfully");
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

    getContributers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { projectId } = req.params;
            await requireProjectAccess(projectId, req.user.id);
            const room = await this._roomService.getRoomByProjectId(projectId);

            if (!room) {
                const response = new ApiResponse(HttpStatusCode.NOT_FOUND, null, "Room not found");
                res.status(response.statusCode).json(response);
                return;
            }

            const response = new ApiResponse(HttpStatusCode.OK, room.collaborators, "Contributors fetched successfully");
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

    updateRole = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { roomId, userId, role } = req.body;

            const { projectId } = await requireRoomAccess(roomId, req.user.id, "owner");
            await withProjectLock(projectId, async () => {
                await this._roomService.updateCollabratorRole(roomId, userId, role, req.user.id);
                await this._editorService.refreshProjectRole(projectId, userId);
                this._socketEventPublisher.publishPermissionChange(projectId, userId, role);
            });

            const response = new ApiResponse(HttpStatusCode.OK, null, "Role updated successfully");
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

    checkPermission = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { roomId } = req.body;

            const isAllowed: boolean = await this._roomService.isEligibleToEdit(req.user.id, roomId);

            const response = new ApiResponse(HttpStatusCode.OK, { isAllowed }, "Permission check completed");
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

    removeUserFromContributers = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { userId, projectId } = req.body;

            await withProjectLock(projectId, async () => {
                await this._roomService.removeContributer(userId, projectId, req.user.id);
                this._socketEventPublisher.publishPermissionChange(projectId, userId, null);
                await this._editorService.removeUserFromRoom(projectId, userId);
            });

            const response = new ApiResponse(HttpStatusCode.OK, null, "User removed successfully");
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

    getAllContributorsForUser = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const userId = req.user.id;
            const contributors = await this._roomService.getAllContributorsForUser(userId);

            const response = new ApiResponse(HttpStatusCode.OK, contributors, "Contributors fetched successfully");
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

    getContributedProjectsGraph = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { userId } = req.params
            const contributorsGraphData = await this._roomService.getContributionGraph(userId);

            const response = new ApiResponse(HttpStatusCode.OK, contributorsGraphData, "Contributors graph fetched successfully");
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

    getRecentContributonProjects = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
        try {
            const { userId } = req.params
            const projects = await this._roomService.getRecentContributedProjects(userId)

            const response = new ApiResponse(HttpStatusCode.OK, projects, "Recent contributed projects fetched successfully");
            res.status(response.statusCode).json(response);
        } catch (error) {
            next(error);
        }
    };

}
