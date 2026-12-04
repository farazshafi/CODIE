import { withProjectLock } from "../../services/projectLock";
import { Socket } from 'socket.io';
import { IEventHandler } from './EventHandler';
import { IEditorService } from '../services/interface/IEditorService';
import { JoinProjectData, CodeDeltaData, CursorUpdateData, ProjectJoinAck } from '../../types/socketType';
import redis from '../../config/redis';
import { logger } from '../../utils/logger';

const COLOR_PALETTE = [
    '#FF5733', '#33FF57', '#3357FF', '#FF33A8', '#FF8C33',
    '#33FFF7', '#8D33FF', '#FF3333', '#33FF8C', '#FFD433'
];

const MAX_DELTA_BYTES = 16 * 1024;
const DELTAS_PER_SECOND = 60;
const CURSORS_PER_SECOND = 20;

export class EditorEvents implements IEventHandler {
    constructor(
        private readonly editorService: IEditorService,
        private readonly lockProject = withProjectLock
    ) { }

    public register(socket: Socket): void {
        let transition = Promise.resolve();
        socket.on('join-project', (data: JoinProjectData, acknowledge?: (result: ProjectJoinAck) => void) => {
            transition = transition.then(() => this.runSafely(
                socket,
                () => this.handleJoinProject(data, socket, acknowledge),
                () => acknowledge?.({ ok: false, error: 'Could not join this project' }),
            ));
        });
        socket.on('leave-project', () => { transition = transition.then(() => this.runSafely(socket, () => this.handleLeaveProject(socket))); });
        socket.on('code-delta', (data: CodeDeltaData) => this.runSafely(socket, () => this.handleCodeDelta(data, socket)));
        socket.on('cursor-update', (data: CursorUpdateData) => this.runSafely(socket, () => this.handleCursorUpdate(data, socket)));
        socket.on('cursor-remove', () => {
            const projectId = socket.data.projectId as string | undefined;
            const userId = socket.data.userId as string | undefined;
            if (projectId && userId) socket.to(projectId).emit('cursor-remove', { userId });
        });
    }

    public onDisconnect(socket: Socket): void {
        if (socket.data.projectId) this.runSafely(socket, () => this.handleLeaveProject(socket));
    }

    private async handleJoinProject(data: JoinProjectData, socket: Socket, acknowledge?: (result: ProjectJoinAck) => void): Promise<void> {
        const projectId = data?.projectId;
        const userId = socket.data.userId as string | undefined;
        if (!userId || typeof projectId !== 'string' || !/^[a-f\d]{24}$/i.test(projectId)) {
            socket.emit('collaboration-error', { message: 'Invalid project or unauthenticated connection' });
            acknowledge?.({ ok: false, error: 'Invalid project or unauthenticated connection' });
            return;
        }

        await this.lockProject(projectId, async () => {
        const role = await this.editorService.getProjectRole(projectId, userId);
        if (!role) {
            socket.emit('collaboration-error', { message: 'You do not have access to this project' });
            acknowledge?.({ ok: false, error: 'You do not have access to this project' });
            return;
        }

        if (!socket.connected) return;
        if (socket.data.projectId === projectId && socket.rooms.has(projectId)) {
            acknowledge?.({ ok: true, role });
            return;
        }
        if (socket.data.projectId && socket.data.projectId !== projectId) {
            await this.handleLeaveProject(socket);
        }

        await this.editorService.cacheProjectRole(projectId, userId, role);
        const userName = (socket.data.userName as string) || 'User';
        const onlineUsers = await this.editorService.joinRoom(projectId, userId, socket.id);
        if (!socket.connected) { await this.editorService.leaveRoom(projectId, userId, socket.id); return; }
        await socket.join(projectId);
        socket.data.projectId = projectId;
        socket.data.projectRole = role;

        const metaKey = `userMeta:${userId}`;
        let userMeta = await redis.hgetall(metaKey);
        if (!userMeta.color) {
            const color = await this.getAvailableColor();
            await redis.hset(metaKey, { name: userName, color });
            userMeta = { name: userName, color };
        }
        await redis.expire(metaKey, 86400);

        socket.emit('user-info', { userId, userName, color: userMeta.color });
        socket.emit('online-users', onlineUsers);
        socket.to(projectId).emit('online-users', onlineUsers);
        socket.to(projectId).emit('user-joined', { message: `${userName} joined` });
        acknowledge?.({ ok: true, role });
        });
    }

    private async handleLeaveProject(socket: Socket): Promise<void> {
        const projectId = socket.data.projectId as string | undefined;
        const userId = socket.data.userId as string | undefined;
        if (!projectId || !userId) return;

        const userName = (socket.data.userName as string) || 'User';
        const onlineUsers = await this.editorService.leaveRoom(projectId, userId, socket.id);
        socket.leave(projectId);
        delete socket.data.projectId;
        delete socket.data.projectRole;

        socket.to(projectId).emit('online-users', onlineUsers);
        socket.to(projectId).emit('user-left', { message: `${userName} left the editor` });
        socket.to(projectId).emit('cursor-remove', { userId });
    }

    private async handleCodeDelta(data: CodeDeltaData, socket: Socket): Promise<void> {
        const projectId = socket.data.projectId as string | undefined;
        const userId = socket.data.userId as string | undefined;
        if (!projectId || !userId || data?.projectId !== projectId || !socket.rooms.has(projectId)) return;
        if (await this.editorService.isCollaborationEnabled(projectId)) {
            socket.emit('collaboration-error', { message: 'This project uses Yjs updates; legacy code deltas are disabled.' });
            return;
        }
        if (!this.consumeRateLimit(socket, 'codeDelta', DELTAS_PER_SECOND)) return;

        const { range, text } = data;
        if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > MAX_DELTA_BYTES || !this.isValidRange(range)) {
            socket.emit('collaboration-error', { message: 'Invalid or oversized edit update' });
            return;
        }

        const role = await this.editorService.getCachedProjectRole(projectId, userId);
        if (role !== 'owner' && role !== 'editor') {
            socket.emit('collaboration-error', { message: 'You do not have permission to edit this project' });
            return;
        }

        socket.to(projectId).emit('code-delta', { userId, range, text });
    }

    private async handleCursorUpdate(data: CursorUpdateData, socket: Socket): Promise<void> {
        const projectId = socket.data.projectId as string | undefined;
        const userId = socket.data.userId as string | undefined;
        if (!projectId || !userId || data?.projectId !== projectId) return;
        if (await this.editorService.isCollaborationEnabled(projectId)) return;
        if (!this.consumeRateLimit(socket, 'cursor', CURSORS_PER_SECOND)) return;

        const role = await this.editorService.getCachedProjectRole(projectId, userId);
        if (role !== 'owner' && role !== 'editor') {
            socket.to(projectId).emit('cursor-remove', { userId });
            return;
        }

        const position = data.position;
        if (!position || !Number.isInteger(position.lineNumber) || !Number.isInteger(position.column)
            || position.lineNumber < 1 || position.column < 1) return;

        const userMeta = await redis.hgetall(`userMeta:${userId}`);
        socket.to(projectId).emit('cursor-update', {
            userId,
            userName: userMeta.name || socket.data.userName || 'User',
            color: userMeta.color || '#000000',
            line: position.lineNumber,
            position,
        });
    }

    private isValidRange(range: CodeDeltaData['range']): boolean {
        if (!range) return false;
        const values = [range.startLineNumber, range.startColumn, range.endLineNumber, range.endColumn];
        return values.every(value => Number.isInteger(value) && value >= 1)
            && (range.endLineNumber > range.startLineNumber
                || (range.endLineNumber === range.startLineNumber && range.endColumn >= range.startColumn));
    }

    private consumeRateLimit(socket: Socket, bucket: string, limit: number): boolean {
        const now = Date.now();
        const limits = (socket.data.eventLimits || {}) as Record<string, { startedAt: number; count: number }>;
        let state = limits[bucket];
        if (!state || now - state.startedAt >= 1000) state = { startedAt: now, count: 0 };
        state.count += 1;
        limits[bucket] = state;
        socket.data.eventLimits = limits;
        return state.count <= limit;
    }

    private runSafely(socket: Socket, handler: () => Promise<void>, onFailure?: () => void): Promise<void> {
        return handler().catch(error => {
            logger.error({ err: error, socketId: socket.id }, 'Collaboration socket event failed');
            onFailure?.();
            socket.emit('collaboration-error', { message: 'Could not process the collaboration update' });
        });
    }

    private async getAvailableColor(): Promise<string> {
        return COLOR_PALETTE[Math.floor(Math.random() * COLOR_PALETTE.length)];
    }
}
