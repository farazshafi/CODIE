import { requireRoomAccess } from "../services/projectAccess";
import { projectText } from "../services/projectChatInput";
import { NextFunction, Request, Response } from "express";
import { IMessageService } from "../services/interface/IMessageService";
import { HttpStatusCode } from "../utils/httpStatusCodes";
import { ApiResponse } from "../utils/ApiResponse";

export class MessageController {
    constructor(
        private readonly _messageService: IMessageService
    ) { }

    createMessage = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { roomId, role } = await requireRoomAccess(req.body?.roomId, req.user.id);
            const message = await this._messageService.createMessage({ roomId, senderId: req.user.id, senderName: req.user.name, senderRole: role, content: projectText(req.body?.content), contentType: "text" });

            const response = new ApiResponse(HttpStatusCode.CREATED, message, "Message created successfully");
            res.status(response.statusCode).json(response);
        } catch (err) {
            next(err);
        }
    }

    getByRoomId = async (req: Request, res: Response, next: NextFunction) => {
        try {
            await requireRoomAccess(req.params.roomId, req.user.id);
            const messages = await this._messageService.getMessagesForRoom(req.params.roomId);

            const response = new ApiResponse(HttpStatusCode.OK, messages, "Fetched messages for room successfully");
            res.status(response.statusCode).json(response);
        } catch (err) {
            next(err);
        }
    }
}
