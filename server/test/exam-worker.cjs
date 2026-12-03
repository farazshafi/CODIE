require('../node_modules/tsx/dist/cjs/index.cjs');
const mongoose=require('../node_modules/mongoose');
const redis=require('../src/config/redis').default;
const {ExamWorkspaceService}=require('../src/services/ExamWorkspaceService');
const {PistonExecutionService}=require('../src/services/PistonExecutionService');
const {SocketEventPublisher}=require('../src/sockets/SocketEventPublisher');
const publisher=new SocketEventPublisher();
const service=new ExamWorkspaceService({close:async()=>{},listParticipants:async()=>[]},new PistonExecutionService(),undefined,publisher);
let stopping=false;
async function stop(){if(stopping)return;stopping=true;await service.stopWorker();await publisher.stopRedis();await mongoose.disconnect();await redis.quit();process.send?.({stopped:true});process.exit(0);}
process.on('message',message=>{if(message==='stop')void stop();});
process.once('SIGTERM',()=>void stop());
(async()=>{await mongoose.connect(process.env.TEST_DATABASE_URL);await publisher.startRedis();await service.startWorker();process.send?.({ready:true});})().catch(error=>{console.error(error);process.exit(1);});
