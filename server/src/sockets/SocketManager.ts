import { ExamMonitorEvents } from "./events/ExamMonitorEvents";
import { examWorkspaceService } from "../container";

import { Server, Socket } from 'socket.io';
import http from 'http';
import { createAdapter } from '@socket.io/redis-adapter';
import { UserSocketRepository } from './repositories/UserSocketRepository';
import { OnlineUserRepository } from './repositories/OnlineUserRepository';
import { EditorEvents } from './events/EditorEvents';
import { YjsCollaborationEvents } from './events/YjsCollaborationEvents';
import { YjsAwarenessEvents } from './events/YjsAwarenessEvents';
import { CollaborationDocumentManager } from './CollaborationDocumentManager';
import { InvitationEvents } from './events/InvitationEvents';
import { MessageEvents } from './events/MessageEvents';
import { RequestEvents } from './events/RequestEvents';
import { UserEvents } from './events/UserEvents';
import { WebRTCEvents } from './events/WebRTCEvents';
import { editorService, roomSocketService, messageService, userSocketService, userSocketRepository, onlineUserRepository, socketEventPublisher, userService, collaborationDocumentManager, classroomWorkspaceService, classroomMessageService } from '../container';
import { IEventHandler } from './events/EventHandler';
import redis from '../config/redis';
import { logger } from '../utils/logger';
import { getAllowedOrigins, isOriginAllowed } from '../config/origins';
import jwt from 'jsonwebtoken';
import { ENV } from '../config/env';
import { ClassroomEvents } from './events/ClassroomEvents';
import { classroomRepository, classroomService, classroomPresenceRepository, classroomMediaService } from '../container';
import { ClassroomWorkspaceEvents } from './events/ClassroomWorkspaceEvents';
import { ClassroomMediaEvents } from './events/ClassroomMediaEvents';

type AccessTokenPayload = jwt.JwtPayload & { id?: string };

export class SocketManager {
    private io: Server;
    private _userSocketRepository: UserSocketRepository;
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

        this._userSocketRepository = userSocketRepository;
        this._onlineUserRepository = onlineUserRepository;

        collaborationDocumentManager.start(this.io);
        this._eventHandlers = [
            new EditorEvents(editorService),
            new YjsCollaborationEvents(editorService, collaborationDocumentManager),
            new YjsAwarenessEvents(editorService, collaborationDocumentManager),
            new InvitationEvents(this.io, roomSocketService, this._userSocketRepository),
            new MessageEvents(this.io, messageService),
            new RequestEvents(this.io, roomSocketService, this._userSocketRepository),
            new UserEvents(this.io, userSocketService, this._userSocketRepository),
            new WebRTCEvents(this.io),
            new ClassroomEvents(classroomService, classroomRepository, socketEventPublisher, classroomPresenceRepository),
            new ClassroomWorkspaceEvents(classroomWorkspaceService, collaborationDocumentManager),
            new ClassroomMediaEvents(classroomMediaService, socketEventPublisher),
            new ExamMonitorEvents(examWorkspaceService),
        ];
        this.io.use(async (socket, next) => {
            try {
                const token = socket.handshake.auth?.token;
                if (typeof token !== 'string' || !token) {
                    return next(new Error('Authentication required'));
                }

                const payload = jwt.verify(token, ENV.ACCESS_TOKEN_SECRET) as AccessTokenPayload;
                if (!payload.id) return next(new Error('Invalid access token'));

                const blacklisted = await redis.get(`blacklist:${token}`);
                if (blacklisted) return next(new Error('Access token revoked'));

                const user = await userService.findUserById(payload.id);
                if (!user || user.isBlocked) return next(new Error('User is not allowed to connect'));

                socket.data.userId = payload.id.toString();
                socket.data.userName = user.name;
                next();
            } catch {
                next(new Error('Invalid or expired access token'));
            }
        });
    }

    public initialize() {
        this.io.on('connection', async (socket: Socket) => {
            logger.info({ socketId: socket.id }, "New client connected");

            // Clients may emit joins before asynchronous Redis registration completes.
            this._eventHandlers.forEach(handler => handler.register(socket));
            const initialUserId = socket.data.userId;
            if (initialUserId) {
                socket.join(`user:${initialUserId}`);
                await this._userSocketRepository.add(initialUserId, socket.id);
                logger.info({ userId: initialUserId, socketId: socket.id }, "User auto-registered and joined user room via auth handshake");
            }

            socket.on('disconnect', async () => {
                const userId = socket.data.userId || await this._userSocketRepository.getUserId(socket.id);
                if (userId) {
                    // Notify other services about the disconnection
                    this._eventHandlers.forEach(handler => {
                        if (handler.onDisconnect) {
                            handler.onDisconnect(socket);
                        }
                    });
                    await this._userSocketRepository.remove(socket.id);
                    logger.info({ userId, socketId: socket.id }, "User disconnected");
                }
            });
        });
    }
}
