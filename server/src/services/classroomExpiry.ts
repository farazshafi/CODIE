import Classroom from '../models/ClassroomModel';
import { classroomService } from '../container';
import { logger } from '../utils/logger';
export async function expireClassrooms() {
    const rows = await Classroom.find({ status: 'active', expiresAt: { $lte: new Date() } }).limit(100);
    for (const row of rows)
        try {
            await classroomService.end(row.id, String(row.ownerId));
        }
        catch (error) {
            logger.warn({ classroomId: row.id, error: error instanceof Error ? error.message : String(error) }, 'Classroom expiry will retry');
        }
}
export function startClassroomExpiry() { let running = false; const tick = async () => { if (running)
    return; running = true; try {
    await expireClassrooms();
}
catch (error) {
    logger.error({ error }, 'Classroom expiry failed');
}
finally {
    running = false;
} }; void tick(); const timer = setInterval(() => void tick(), 5000); timer.unref(); return () => clearInterval(timer); }
