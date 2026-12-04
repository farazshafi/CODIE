import { Server, Socket } from "socket.io";
import { IEventHandler } from "./EventHandler";
import { IMessageService } from "../../services/interface/IMessageService";
import { requireRoomAccess } from "../../services/projectAccess";
import { projectText, projectVoice } from "../../services/projectChatInput";
import { HttpError } from "../../utils/HttpError";
import cloudinary from "../../config/cloudinary";

export class MessageEvents implements IEventHandler {
    constructor(private readonly io: Server, private readonly messages: IMessageService) {}

    register(socket: Socket): void {
        for (const [event, kind] of [["send-message", "text"], ["send-voice-message", "audio"]] as const) {
            socket.on(event, (data: { roomId?: unknown; content?: unknown; base64?: unknown }) => {
                void this.save(socket, data, kind).catch(error => socket.emit("project:chat-error", {
                    message: error instanceof HttpError ? error.message : "Could not send message",
                }));
            });
        }
    }

    private async save(socket: Socket, data: { roomId?: unknown; content?: unknown; base64?: unknown }, kind: "text" | "audio") {
        const senderId = socket.data.userId as string;
        const { projectId, roomId, role } = await requireRoomAccess(data?.roomId, senderId);
        if (!socket.rooms.has(projectId)) throw new HttpError(403, "Join the project before sending messages");
        if (kind === "audio" && socket.data.uploadingProjectVoice) throw new HttpError(429, "A recording is already uploading");
        let uploadId: string | undefined;
        if (kind === "audio") socket.data.uploadingProjectVoice = true;
        try {
            let content: string;
            if (kind === "audio") {
                const upload = await cloudinary.uploader.upload(projectVoice(data.base64), { folder: "voice-messages", resource_type: "video", format: "webm" });
                uploadId = upload.public_id;
                content = upload.secure_url;
                if (!socket.rooms.has(projectId)) throw new HttpError(403, "Project access changed");
                await requireRoomAccess(roomId, senderId);
            } else {
                content = projectText(data.content);
            }
            const message = await this.messages.createMessage({ roomId, senderId, senderName: socket.data.userName, senderRole: role, content, contentType: kind });
            this.io.to(projectId).emit("recived-message", message.toObject());
        } catch (error) {
            if (uploadId) await cloudinary.uploader.destroy(uploadId, { resource_type: "video" }).catch(() => undefined);
            throw error;
        } finally {
            if (kind === "audio") delete socket.data.uploadingProjectVoice;
        }
    }
}
