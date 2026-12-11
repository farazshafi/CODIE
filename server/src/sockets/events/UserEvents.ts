
import { Server, Socket } from 'socket.io';
import { IEventHandler } from './EventHandler';

export class UserEvents implements IEventHandler {
    private io: Server;
    constructor(io: Server) {
        this.io = io;
    }

    public register(socket: Socket): void {
        socket.on("block-user", (data: { userId: string }) => this._handleBlockUser(data.userId));
    }

    private async _handleBlockUser(userId: string): Promise<void> {
        this.io.to(`user:${userId}`).emit("user-blocked", { message: "You are Blocked!" });
    }
}
