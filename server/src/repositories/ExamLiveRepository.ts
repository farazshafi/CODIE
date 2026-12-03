import redis from "../config/redis";
export interface ExamLiveUpdate {
    index: number;
    code: string;
    updatedAt: string;
    execution?: "Running public tests" | "Completed" | "Execution failed";
}
export class ExamLiveRepository {
    private key(id: string, user: string) { return `exam:${id}:live:${user}`; }
    async update(id: string, user: string, update: ExamLiveUpdate) {
        const key = this.key(id, user);
        await redis.hset(key, "current", JSON.stringify(update), `code:${update.index}`, update.code);
        if (update.execution)
            await redis.hset(key, "execution", update.execution);
        await redis.expire(key, 86400);
    }
    async get(id: string, user: string) {
        const fields = await redis.hgetall(this.key(id, user));
        const current = fields.current ? JSON.parse(fields.current) as ExamLiveUpdate : null;
        const codes = Object.fromEntries(Object.entries(fields).filter(([key]) => key.startsWith("code:")).map(([key, code]) => [key.slice(5), code]));
        if (current && fields.execution)
            current.execution = fields.execution as ExamLiveUpdate["execution"];
        return { current, codes };
    }
}
