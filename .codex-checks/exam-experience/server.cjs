// Integration harness: real MongoDB, production router/services, Monaco and local Piston.
// LiveKit media transport, the Redis run semaphore, and queue delivery are test doubles.
// The real evaluation worker method executes asynchronously against the real database.
const path = require('path'), fs = require('fs'), { createRequire } = require('module');
const { randomBytes, randomUUID } = require('crypto');
process.env.REDIS_URL = ''; process.env.REDIS_HOST = '127.0.0.1'; process.env.REDIS_PORT = '6399';
process.env.EXAM_PISTON_URL = 'http://127.0.0.1:5021';
require('../../server/node_modules/tsx/dist/cjs/index.cjs');
const mongoose = require('../../server/node_modules/mongoose');
const express = require('../../server/node_modules/express');
const jwt = require('../../server/node_modules/jsonwebtoken');
const { Server } = require('../../server/node_modules/socket.io');
const {ClassroomExamService}=require('../../server/src/services/ClassroomExamService');
const {ClassroomExamController}=require('../../server/src/controllers/ClassroomExamController');
const {ClassroomRepository}=require('../../server/src/repositories/ClassroomRepository');
const { ExamWorkspaceService } = require('../../server/src/services/ExamWorkspaceService');
const { PistonExecutionService } = require('../../server/src/services/PistonExecutionService');
const { LiveKitMediaService } = require('../../server/src/services/LiveKitMediaService');
const { SocketEventPublisher } = require('../../server/src/sockets/SocketEventPublisher');
const { ExamMonitorEvents } = require('../../server/src/sockets/events/ExamMonitorEvents');
const Classroom = require('../../server/src/models/ClassroomModel').default;
const Participant = require('../../server/src/models/ClassroomParticipantModel').default;
const { ExamAttempt } = require('../../server/src/models/ExamAttempt');
require('../../server/src/models/UserModel');
const redis = require('../../server/src/config/redis').default; redis.disconnect();
const semaphore = new Map();
redis.set = async key => { if (semaphore.has(key)) return null; semaphore.set(key, true); return 'OK'; };
redis.del = async key => { semaphore.delete(key); return 1; };
const secret = randomBytes(32).toString('hex'), tracks = new Map(), online = new Set(), cache = new Map();
const publisher = new SocketEventPublisher();
const media = new LiveKitMediaService({apiUrl:'https://fixture.invalid',publicUrl:'wss://fixture.invalid',key:'fixture',secret,maxParticipants:8}, async (url, options) => {
  const body = JSON.parse(options.body), target = body.room?.split('-').at(-1);
  if (String(url).endsWith('ListParticipants')) {
    const current = tracks.get(target);
    return Response.json({participants:current ? [{identity:target,state:'ACTIVE',tracks:[{source:'CAMERA',muted:!current.camera},{source:'SCREEN_SHARE',muted:!current.screen}]}] : []});
  }
  return Response.json({});
});
const live = { update:async (_id,user,update) => { const previous=cache.get(user); cache.set(user,{current:{...previous?.current,...update},codes:{...previous?.codes,[update.index]:update.code}}); }, get:async (_id,user) => cache.get(user) || {current:null,codes:{}} };
const locks = new Map();
const lock = async (id, fn) => { const previous=locks.get(id)||Promise.resolve(); let release;const next=new Promise(r=>release=r); locks.set(id,next); await previous; try{return await fn();}finally{release();if(locks.get(id)===next)locks.delete(id);} };
const service = new ExamWorkspaceService(media,new PistonExecutionService('http://127.0.0.1:5021'),lock,publisher,live,{onlineUserIds:async()=>[...online]});
let work = Promise.resolve(), automatic = true;
const realEnqueue = service.enqueue.bind(service);
service.enqueue = async (id,user) => {
  if (!automatic) return realEnqueue(id,user);
  const attempt=await ExamAttempt.findOne({classroomId:id,userId:user});
  work=work.then(()=>new Promise(r=>setTimeout(r,350))).then(()=>service.evaluateAttempt(attempt.id)).catch(e=>console.error('Worker:',e.message));
};
const app=express();app.use(express.json());const server=require('http').createServer(app),io=new Server(server);publisher.attach(io);
const events=new ExamMonitorEvents(service);
io.use((socket,next)=>{try{socket.data.userId=jwt.verify(socket.handshake.auth.token,secret).id;next();}catch{next(new Error('Unauthorized'));}});
io.on('connection',socket=>{online.add(socket.data.userId);socket.join('user:'+socket.data.userId);events.register(socket);socket.on('classroom:subscribe',({classroomId},ack)=>{socket.join('classroom:'+classroomId);ack?.({ok:true});});socket.on('classroom:unsubscribe',()=>{});socket.on('disconnect',()=>online.delete(socket.data.userId));});
(async()=>{
  await mongoose.connect('mongodb://127.0.0.1:27017/codie_exam_experience_e2e_'+Date.now(),{serverSelectionTimeoutMS:10000});
  const ids=Array.from({length:4},()=>new mongoose.Types.ObjectId());
  const [teacher,student,second,third]=ids.map(String);
  const names=['Test Teacher','Aisha Rahman','Omar Hassan','Zara Ali'];
  await mongoose.connection.collection('users').insertMany(ids.map((_id,i)=>({_id,name:names[i],email:names[i].split(' ')[0].toLowerCase()+'@example.test'})));
  const question={instructions:'Read two integers and print their sum.',constraints:'-1000 <= a, b <= 1000',language:'JavaScript',starterCode:'// Write your solution',examples:[{input:'1 2',expectedOutput:'3',explanation:'Add both numbers.'}],publicTests:[{input:'2 5',expectedOutput:'7'},{input:'-1 1',expectedOutput:'0'}],hiddenTests:[{input:'481 519',expectedOutput:'1000'}],evaluation:'test-cases'};
  const draft={revision:randomUUID(),title:'JavaScript fundamentals',description:'Live classroom assessment',durationMinutes:45,questions:[question,{...question,instructions:'Echo the input.',examples:[],publicTests:[{input:'hello',expectedOutput:'hello'}],hiddenTests:[],evaluation:'combined'},{...question,instructions:'Explain your approach in a comment.',examples:[],publicTests:[],hiddenTests:[],evaluation:'manual'},{...question,instructions:'Optional unattempted problem.'}]};
  let classroom=await Classroom.create({ownerId:teacher,name:'Exam experience E2E',language:'JavaScript',joinCode:randomBytes(6).toString('hex'),maxParticipants:10,examPhase:'started',mode:'exam',examDraft:draft,examStartedAt:new Date(Date.now()-60000),examEndsAt:new Date(Date.now()+45*60000)});
  const id=classroom.id;
  for(const userId of [student,second,third])await Participant.create({classroomId:id,userId,role:'student',status:'accepted'});
  await ExamAttempt.create({classroomId:id,userId:student,answers:{},evaluations:{},monitoring:{camera:true,screen:true}});
  for(const [userId,failed] of [[second,false],[third,true]])await ExamAttempt.create({classroomId:id,userId,answers:{0:'console.log(7)'},submittedAt:new Date(),mediaClosed:true,graded:true,evaluations:Object.fromEntries(draft.questions.map((q,i)=>[i,{code:'// submitted solution',outcome:failed&&i===0?'Failed':failed&&i===2?'Pending manual review':'Passed',submittedAt:new Date(),processing:'Completed',tests:i===0?[{input:'2 5',expectedOutput:'7',actualOutput:failed?'8':'7',durationMs:5,passed:!failed}]:[]}]))});
  tracks.set(student,{camera:true,screen:true});online.add(student);
  const tokens=Object.fromEntries([teacher,student,second,third].map(user=>[user,jwt.sign({id:user},secret)]));
  const snapshot=async(lifecycle=false,studentView=false)=>{const current=await Classroom.findById(lifecycle?lifecycleId:id).select('+examDraft');const exam=current.examDraft;return {phase:current.status==='ended'||current.examEndsAt<=new Date()?'ended':current.examPhase||'preparing',startedAt:current.examStartedAt?.toISOString(),endsAt:current.examEndsAt?.toISOString(),serverTime:new Date().toISOString(),exam:studentView&&exam?{title:exam.title,description:exam.description,durationMinutes:exam.durationMinutes,questions:[]}:exam};};
  let lifecycleId;
  const createLifecycle=async()=>{const c=await Classroom.create({ownerId:teacher,name:'Lifecycle E2E',language:'JavaScript',joinCode:randomBytes(6).toString('hex'),maxParticipants:10});lifecycleId=c.id;await Participant.create({classroomId:lifecycleId,userId:student,role:'student',status:'accepted'});return lifecycleId;};
  await createLifecycle();
  const fixture={get lifecycleId(){return lifecycleId;},id,studentId:student,secondId:second,thirdId:third,tokens,teacherId:teacher};
  app.get('/test/fixture',(_req,res)=>res.json(fixture));
  app.get('/test/snapshot',async(req,res)=>res.json(await snapshot(Boolean(req.query.lifecycle),Boolean(req.query.student))));
  app.post('/test/lifecycle',async(_req,res)=>res.json({id:await createLifecycle()}));
  app.post('/test/media',(req,res)=>{tracks.set(student,req.body);res.json({ok:true});});
  app.post('/test/reconnect',(req,res)=>{for(const socket of io.sockets.sockets.values())if(socket.data.userId===student)socket.conn.close();res.json({ok:true});});
  app.post('/test/expire',async(req,res)=>{await Classroom.updateOne({_id:req.body.lifecycle?lifecycleId:id},{$set:{examEndsAt:new Date(Date.now()+1200)}});res.json({ok:true});});
  app.post('/test/queue',async(req,res)=>{automatic=req.body.available;res.json({ok:true});});
  // Use the real workspace router including request validation and permission checks.
  const containerPath=require.resolve('../../server/src/container');require.cache[containerPath]={id:containerPath,filename:containerPath,loaded:true,exports:{examWorkspaceService:service}};
  const router=require('../../server/src/routes/examWorkspaceRouter').default;
  app.use('/api',(req,res,next)=>{try{req.user={id:jwt.verify(req.headers.authorization?.replace('Bearer ',''),secret).id};next();}catch{res.status(401).json({message:'Unauthorized'});}});
  app.use('/api/classrooms/:id/exam/workspace',router);
  app.get('/api/classrooms/:id',async(req,res)=>{
    const current=await Classroom.findById(req.params.id).lean();
    const participants=await Participant.find({classroomId:req.params.id}).populate('userId','name email avatarUrl').lean();
    res.json({data:{classroom:current,participants:participants.map(p=>({...p,isOnline:online.has(String(p.userId._id))}))}});
  });
  const examService=new ClassroomExamService(new ClassroomRepository(),{close:async()=>{}},publisher,lock);
  const controller=new ClassroomExamController(examService);
  app.get('/api/classrooms/:id/exam',controller.get);app.post('/api/classrooms/:id/exam/prepare',controller.prepare);app.put('/api/classrooms/:id/exam',controller.save);app.post('/api/classrooms/:id/exam/start',controller.start);app.post('/api/classrooms/:id/exam/discard',controller.discard);
  app.use((error,_req,res,_next)=>res.status(error.statusCode||(error.name==='ZodError'?400:500)).json({message:error.message}));
  const root=path.resolve('.codex-checks/exam-experience');
  const buildRequire=createRequire(require.resolve('../../server/node_modules/tsx/package.json'));
  await buildRequire('esbuild').build({entryPoints:[path.join(root,'entry.tsx')],outfile:path.join(root,'bundle.js'),bundle:true,platform:'browser',format:'iife',jsx:'automatic',tsconfig:path.resolve('client/tsconfig.json'),nodePaths:[path.resolve('client/node_modules')],alias:{'livekit-client':path.join(root,'livekit-fixture.ts'),'next/navigation':path.join(root,'navigation-fixture.ts'),'next/link':path.join(root,'link-fixture.tsx')},define:{'process.env.NODE_ENV':'"development"','process.env.NEXT_PUBLIC_SOCKET_URL':'"http://localhost:5020"','process.env.NEXT_PUBLIC_API_BASE_URL':'"/api"','process.env.NEXT_PUBLIC_API_URL':'""'}});
  const postcss=require('../../client/node_modules/postcss'),tailwind=createRequire(path.resolve('client/package.json'))('@tailwindcss/postcss');
  const css=await postcss([tailwind({base:path.resolve('client')})]).process(fs.readFileSync('client/src/app/globals.css','utf8'),{from:path.resolve('client/src/app/globals.css')});fs.writeFileSync(path.join(root,'style.css'),css.css);
  app.use('/monaco',express.static(path.resolve('client/node_modules/monaco-editor/min')));
  app.get('/',async(req,res)=>{const userId=req.query.student?student:teacher;res.send('<!doctype html><html style="--font-poppins:Arial,sans-serif"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/style.css"></head><body><div id="root"></div><script>window.__fixture='+JSON.stringify({id:req.query.lifecycle?lifecycleId:id,lifecycle:Boolean(req.query.lifecycle),shell:Boolean(req.query.shell),user:{id:userId,name:req.query.student?names[1]:names[0],token:tokens[userId]},student:Boolean(req.query.student),snapshot:await snapshot(Boolean(req.query.lifecycle),Boolean(req.query.student))})+'</script><script src="/bundle.js"></script></body></html>');});
  app.use(express.static(root));
  app.post('/test/stop',async(_req,res)=>{await work;res.json({ok:true});await mongoose.connection.dropDatabase();await mongoose.disconnect();io.close();server.close();process.exit(0);});
  server.listen(5020,'127.0.0.1',()=>console.log('Exam experience fixture ready on 5020'));
})().catch(error=>{console.error(error);process.exit(1);});
