import { ExamMonitorEvents } from "./events/ExamMonitorEvents";
import { examWorkspaceService } from "../container";

import { Server, Socket } from 'socket.io';
import http from 'http';
import { createAdapter } from '@socket.io/redis-adapter';
import { OnlineUserRepository } from './repositories/OnlineUserRepository';
import { EditorEvents } from './events/EditorEvents';
import { YjsCollaborationEvents } from './events/YjsCollaborationEvents';
import { YjsAwarenessEvents } from './events/YjsAwarenessEvents';
import { InvitationEvents } from './events/InvitationEvents';
import { MessageEvents } from './events/MessageEvents';
import { RequestEvents } from './events/RequestEvents';
import { UserEvents } from './events/UserEvents';
import { WebRTCEvents } from './events/WebRTCEvents';
import { editorService, roomSocketService, messageService, onlineUserRepository, socketEventPublisher, collaborationDocumentManager, classroomWorkspaceService, classroomMessageService } from '../container';
import { IEventHandler } from './events/EventHandler';
import redis from '../config/redis';
import { logger } from '../utils/logger';
import { isOriginAllowed } from '../config/origins';
import { authenticateSession } from '../services/UserSessions';
import { ClassroomEvents } from './events/ClassroomEvents';
import { classroomRepository, classroomService, classroomPresenceRepository, classroomMediaService } from '../container';
import { ClassroomWorkspaceEvents } from './events/ClassroomWorkspaceEvents';
import { ClassroomMediaEvents } from './events/ClassroomMediaEvents';


export class SocketManager {
    private io: Server;
    private _onlineUserRepository: OnlineUserRepository;
    private _eventHandlers: IEventHandler[];

    constructor(server: http.Server) {
        this.io = new Server(server, {
            cors: {
                origin: (origin, callback) => {
                    if (!origin || isOriginAllowed(origin)) {
                        callback(null, true);
                    } else {
                        callback(new Error("Not allowed by CORS"));
                    }
                },
                methods: ["GET", "POST"],
                credentials: true
            }
        });
        socketEventPublisher.attach(this.io);

        try {
            const pubClient = redis.duplicate();
            const subClient = redis.duplicate();

            pubClient.on("error", (err) => logger.warn({ err: err.message }, "Redis PubClient error in SocketManager"));
            subClient.on("error", (err) => logger.warn({ err: err.message }, "Redis SubClient error in SocketManager"));

            this.io.adapter(createAdapter(pubClient, subClient, { key: process.env.SOCKET_REDIS_KEY || "socket.io" }));
            logger.info("✅ Socket.IO Redis adapter attached");
        } catch (err: any) {
            logger.error({ err: err?.message || err }, "❌ Failed to attach Redis adapter to Socket.IO, using default adapter");
        }

        this._onlineUserRepository = onlineUserRepository;

        collaborationDocumentManager.start(this.io);
        this._eventHandlers = [
            new EditorEvents(editorService),
            new YjsCollaborationEvents(editorService, collaborationDocumentManager),
            new YjsAwarenessEvents(editorService, collaborationDocumentManager),
            new InvitationEvents(this.io, roomSocketService),
            new MessageEvents(this.io, messageService),
            new RequestEvents(this.io, roomSocketService),
            new UserEvents(this.io),
            new WebRTCEvents(this.io),
            new ClassroomEvents(classroomService, classroomRepository, socketEventPublisher, classroomPresenceRepository),
            new ClassroomWorkspaceEvents(classroomWorkspaceService, collaborationDocumentManager),
            new ClassroomMediaEvents(classroomMediaService, socketEventPublisher),
            new ExamMonitorEvents(examWorkspaceService),
        ];
        // middleware
        this.io.use(async (socket, next) => {
            try {
                const token = socket.handshake.auth?.token;
                if (typeof token !== 'string' || !token) {
                    return next(new Error('Authentication required'));
                }

                const payload = await authenticateSession(token);
                socket.data.userId = payload.id;
                socket.data.userName = payload.name;
                socket.data.sessionId = payload.sid;
                socket.data.expiresAt = payload.exp * 1000;
                next();
            } catch {
                next(new Error('Invalid or expired access token'));
            }
        });
    }

    // make their socket ready to receive events; when they leave, clean up.
    public initialize() {
        this.io.on('connection', async (socket: Socket) => {
            logger.info({ socketId: socket.id }, "New client connected");

            if (socket.data.sessionId) socket.join("auth:session:" + socket.data.sessionId);
            const expiry = setTimeout(() => {
                socket.emit("auth:expired");
                socket.disconnect();
            }, Math.max(0, socket.data.expiresAt - Date.now()));
            socket.once("disconnect", () => clearTimeout(expiry));

            this._eventHandlers.forEach(handler => handler.register(socket));
            const userId = socket.data.userId;
            socket.on('disconnect', async () => {
                if (userId) {
                    // Notify other services about the disconnection
                    this._eventHandlers.forEach(handler => {
                        if (handler.onDisconnect) {
                            void Promise.resolve(handler.onDisconnect(socket)).catch(error => logger.warn({ err: error }, "Socket cleanup failed"));
                        }
                    });
                    logger.info({ userId, socketId: socket.id }, "User disconnected");
                }
            });
            if (userId) await socket.join("user:" + userId);
        });
    }
}
