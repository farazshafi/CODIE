import {startClassroomExpiry} from './services/classroomExpiry';
import { migrateSubscriptions } from './services/subscriptionMigration';
import { examWorkspaceService } from "./container";
import http from 'http';
import app from './app';
import { ENV } from './config/env';
import { validateAuthEnvironment } from './config/authEnv';
import connectDB from './db';
import { SocketManager } from './sockets/SocketManager';
import { logger } from './utils/logger';

const PORT = ENV.PORT;
const shouldRunBackgroundJobs = String(process.env.RUN_BACKGROUND_JOBS).toLowerCase() === "true";

const startServer = async () => {
    try {
        if(process.env.NODE_ENV==='production'&&!process.env.PISTON_API_KEY)throw new Error('Set PISTON_API_KEY on the backend and execution engine');
        validateAuthEnvironment();
        await connectDB();
        await migrateSubscriptions();


        if (shouldRunBackgroundJobs) {
            await examWorkspaceService.startWorker();
            await import("./bullmq/schedulers/subscriptionScheduler").then((module) => module.scheduleSubscriptionJobs());
            await import("./bullmq/workers/subscriptionWorker");
            logger.info("Embedded worker and scheduler enabled");
        } else {
            logger.info("Embedded worker and scheduler disabled (RUN_BACKGROUND_JOBS=false)");
            logger.info("Exam submissions will remain queued unless a standalone grading worker is running");
        }

        const stopExpiry=startClassroomExpiry();
        const server = http.createServer(app);

        const socketManager = new SocketManager(server);
        socketManager.initialize();

        let shuttingDown = false;
        const shutdown = async () => {
            if (shuttingDown) return; shuttingDown = true;
            stopExpiry();
            server.close();
            await examWorkspaceService.stopWorker();
            if (shouldRunBackgroundJobs) await import('./bullmq/workers/subscriptionWorker').then(module => module.default.close());
            process.exit(0);
        };
        process.once('SIGTERM', () => void shutdown());
        process.once('SIGINT', () => void shutdown());
        server.listen(PORT, () => {
            logger.info(`Server running on port ${PORT}`);
        });

    } catch (error) {
        logger.error({ err: error }, "Server startup failed:");
        process.exit(1);
    }
};

startServer();
