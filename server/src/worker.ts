import {migrateSubscriptions} from './services/subscriptionMigration';
import { examWorkspaceService, socketEventPublisher } from './container';
import connectDB from './db';
import redis from './config/redis';
import mongoose from 'mongoose';
import { logger } from './utils/logger';
async function main() {
  if (String(process.env.RUN_BACKGROUND_JOBS).toLowerCase() !== 'true') {
    logger.info('Background workers disabled (RUN_BACKGROUND_JOBS=false)'); redis.disconnect(); return;
  }
  if(process.env.NODE_ENV==='production'&&!process.env.PISTON_API_KEY)throw new Error('Set PISTON_API_KEY on the backend and execution engine');
        await connectDB();
  await migrateSubscriptions();
  await socketEventPublisher.startRedis();
  await examWorkspaceService.startWorker();
  const subscription = (await import('./bullmq/workers/subscriptionWorker')).default;
  let stopping = false;
  const shutdown = async () => {
    if(stopping)return; stopping=true;
    await examWorkspaceService.stopWorker(); await subscription.close();
    await socketEventPublisher.stopRedis(); await mongoose.disconnect(); await redis.quit();
  };
  process.once('SIGTERM',()=>void shutdown()); process.once('SIGINT',()=>void shutdown());
  logger.info('Standalone worker started with Redis Socket.IO publishing');
}
void main().catch(error=>{logger.error({error:error.message},'Worker startup failed');process.exitCode=1;});
