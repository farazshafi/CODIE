import { Socket } from "socket.io";
import { z } from "zod";
import { ExamWorkspaceService } from "../../services/ExamWorkspaceService";
import { IEventHandler } from "./EventHandler";
const id = z.string().regex(/^[a-f\d]{24}$/i).transform(value => value.toLowerCase());
const selection = z.object({ classroomId: id, userId: id });
const update = z.object({ classroomId: id, index: z.number().int().nonnegative(), code: z.string().max(48000) });
export const examMonitorRoom = (classroomId: string, userId: string) => `exam:monitor:${classroomId}:${userId}`;
export class ExamMonitorEvents implements IEventHandler {
    constructor(private readonly service: ExamWorkspaceService) { }
    register(socket: Socket) {
        let queue = Promise.resolve();
        const enqueue = (action: () => Promise<void>, ack?: (result: unknown) => void) => {
            queue = queue.then(action).catch(error => ack?.({ ok: false, error: error instanceof Error ? error.message : "Monitoring unavailable" }));
        };
        socket.on("exam:monitor:select", (payload, ack) => enqueue(async () => {
            const selected = selection.parse(payload);
            const state = await this.service.monitorStudent(selected.classroomId, socket.data.userId, selected.userId);
            if (socket.data.examMonitorRoom)
                await socket.leave(socket.data.examMonitorRoom);
            const room = examMonitorRoom(selected.classroomId, selected.userId);
            await socket.join(room);
            socket.data.examMonitorRoom = room;
            // A second snapshot closes the read/subscribe race.
            const latest = await this.service.monitorStudent(selected.classroomId, socket.data.userId, selected.userId);
            ack?.({ ok: true, state: latest || state });
        }, ack));
        socket.on("exam:monitor:leave", () => enqueue(async () => {
            if (socket.data.examMonitorRoom)
                await socket.leave(socket.data.examMonitorRoom);
            delete socket.data.examMonitorRoom;
        }));
        socket.on("exam:live", (payload, ack) => {
            const now = Date.now();
            if (now - (socket.data.examLiveAt || 0) < 150) {
                ack?.({ ok: false, error: "Live updates are arriving too quickly" });
                return;
            }
            socket.data.examLiveAt = now;
            enqueue(async () => {
                const value = update.parse(payload);
                const live = await this.service.publishLive(value.classroomId, socket.data.userId, value.index, value.code);
                socket.to(examMonitorRoom(value.classroomId, socket.data.userId)).emit("exam:live", {
                    classroomId: value.classroomId, userId: socket.data.userId, ...live,
                });
                ack?.({ ok: true });
            }, ack);
        });
    }
}
