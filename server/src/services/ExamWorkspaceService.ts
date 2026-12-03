import { randomUUID } from 'node:crypto';
import { Queue, Worker, Job, UnrecoverableError } from 'bullmq';
import redis from '../config/redis';
import ClassroomModel from '../models/ClassroomModel';
import Participant from '../models/ClassroomParticipantModel';
import { ExamAttempt, ExamAttemptData, ExamEvaluation, ExamRun } from '../models/ExamAttempt';
import { ExamSubmission, ExamSubmissionData } from '../models/ExamSubmission';
import { ExamLiveRepository } from '../repositories/ExamLiveRepository';
import { ClassroomPresenceRepository } from '../sockets/repositories/ClassroomPresenceRepository';
import { SocketEventPublisher } from '../sockets/SocketEventPublisher';
import { LiveKitMediaService, MediaGrants } from './LiveKitMediaService';
import { PistonExecutionService } from './PistonExecutionService';
import { ExamFunctionExecutionService, ExecutionInfrastructureError, examRateLimit } from './ExamFunctionExecutionService';
import { FunctionSignature, attempted, codeHash } from './examFunction';
import { withClassroomLock } from './classroomLock';
import { HttpError } from '../utils/HttpError';
import { logger } from '../utils/logger';
import { ExamDraft } from '../validation/classroomExamValidation';
import { countSolutionSubmissions } from './examSubmissionCounts';
const room=(id:string,user:string)=>`exam-${id}-${user}`;
export const examGrants=(teacher:boolean):MediaGrants=>({canSubscribe:teacher,canPublish:!teacher,canPublishSources:teacher?[]:['camera','screen_share'],canPublishData:false,canUpdateOwnMetadata:false});
export class ExamWorkspaceService {
  private queue?: Queue;
  private queueConnection?: typeof redis;
  private worker?: Worker;
  private recoveryTimer?: ReturnType<typeof setInterval>;
  private recoveryRunning?: Promise<void>;
  private stopping=false;
  private submissionCountCache = new Map<string, Promise<Map<number, number>>>();
  private mediaCache=new Map<string,{at:number;value:Promise<{camera:boolean;screen:boolean}>}>();
  private executor: ExamFunctionExecutionService;
  constructor(private media:LiveKitMediaService, piston:PistonExecutionService, private lock=withClassroomLock, private publisher?:SocketEventPublisher, private live=new ExamLiveRepository(), private presence=new ClassroomPresenceRepository()) {this.executor=new ExamFunctionExecutionService(piston);}
  async access(id:string,actor:string,teacher=false) {
    const classroom=await ClassroomModel.findById(id).select('+examDraft');
    if(!classroom?.examDraft || classroom.examPhase!=='started')throw new HttpError(409,'Exam has not started');
    const owner=String(classroom.ownerId)===actor;
    if(teacher?!owner:owner||!await Participant.exists({classroomId:id,userId:actor,role:'student',status:'accepted'}))throw new HttpError(403,'Exam access denied');
    return classroom;
  }
  private active(classroom:{status:string;examEndsAt?:Date;expiresAt?:Date}) {if(classroom.status!=='active'||classroom.expiresAt&&classroom.expiresAt.getTime()<=Date.now()||classroom.examEndsAt&&classroom.examEndsAt.getTime()<=Date.now())throw new HttpError(409,'Exam has ended');}
  private async attempt(classroomId:string,userId:string) {
    return await ExamAttempt.findOne({classroomId,userId}) || ExamAttempt.findOneAndUpdate({classroomId,userId},{$setOnInsert:{classroomId,userId}},{upsert:true,new:true});
  }
  async tracks(id:string,user:string) {
    const key=room(id,user),cached=this.mediaCache.get(key);
    if(cached&&Date.now()-cached.at<1000)return cached.value;
    const value=this.media.listParticipants(key).then(members=>{
      const sources=members.find(p=>p.identity===user)?.tracks?.filter(t=>!t.muted).map(t=>t.source)||[];
      return {camera:sources.includes('CAMERA')||sources.includes(1),screen:sources.includes('SCREEN_SHARE')||sources.includes(3)};
    });
    this.mediaCache.set(key,{at:Date.now(),value});
    if(this.mediaCache.size>1000)this.mediaCache.delete(this.mediaCache.keys().next().value!);
    try{return await value;}catch(error){this.mediaCache.delete(key);throw error;}
  }
  private async recordMedia(id: string, userId: string, teacherId: string, attempt: ExamAttemptData & { id?: string }, media: { camera: boolean; screen: boolean }) {
    const previous = attempt.monitoring;
    if (!attempt.id || attempt.submittedAt || previous?.camera === media.camera && previous?.screen === media.screen) return attempt.mediaEvents || [];
    const updated = await ExamAttempt.findOneAndUpdate({
      _id: attempt.id, submittedAt: null,
      ...(previous ? { "monitoring.camera": previous.camera, "monitoring.screen": previous.screen } : { monitoring: { $exists: false } }),
    }, {
      $set: { monitoring: media },
      ...(previous && { $push: { mediaEvents: { $each: [{ at: new Date(), ...media }], $slice: -100 } } }),
    }, { new: true });
    if (updated && previous && (!media.camera || !media.screen)) this.publisher?.publishUserEvent(teacherId, "exam:interruption", { classroomId: id, userId, media });
    return updated?.mediaEvents || attempt.mediaEvents || [];
  }
  async token(id: string, actor: string, target?: string) {
    return this.lock(id, async () => {
      this.active(await this.access(id, actor, Boolean(target)));
      if (target) await this.access(id, target);
      const attempt = await this.attempt(id, target || actor);
      if (attempt.submittedAt) throw new HttpError(409, "Already submitted");
      return this.media.createSession(room(id, target || actor), actor, actor, examGrants(Boolean(target)));
    });
  }

  private async initialize(attempt:Awaited<ReturnType<ExamWorkspaceService['attempt']>>,paper:ExamDraft) {
    if(attempt.initialized||attempt.submittedAt)return attempt;
    const fields:Record<string,unknown>={initialized:true};
    paper.questions.forEach((q,i)=>{if(!attempt.answers.has(String(i))){fields['answers.'+i]=q.starterCode;fields['answerRevisions.'+i]=0;}});
    await ExamAttempt.updateOne({_id:attempt.id,submittedAt:null,initialized:{$ne:true}},{$set:fields});
    return (await ExamAttempt.findById(attempt.id))!;
  }
  private async submissionCounts(attempt?: (ExamAttemptData & {id?: string}) | null) {
    const revisions = [...(attempt?.submissionRevisions || [])];
    const submitted = [...(attempt?.evaluations || [])].filter(([, result]) => result.submissionId).map(([index, result]) => [index, result.submissionId]);
    if (!attempt?.id || !revisions.length && !submitted.length) return new Map<number, number>();
    const key = JSON.stringify([attempt.id, revisions, submitted]);
    let counts = this.submissionCountCache.get(key);
    if (!counts) {
      counts = ExamSubmission.find({attemptId: attempt.id}).select('index revision codeHash isRetry').lean().then(countSolutionSubmissions);
      this.submissionCountCache.set(key, counts);
      if (this.submissionCountCache.size > 1000) this.submissionCountCache.delete(this.submissionCountCache.keys().next().value!);
      void counts.catch(() => this.submissionCountCache.delete(key));
    }
    return counts;
  }
  private results(attempt:ExamAttemptData|null,paper:ExamDraft,counts=new Map<number, number>()) {
    return paper.questions.map((question,index)=>{
      const saved=attempt?.evaluations?.get(String(index)),draft=attempt?.answers?.get(String(index))??question.starterCode;
      const stored=(saved as unknown as {toObject?:()=>ExamEvaluation})?.toObject?.()||saved;
      const result:ExamEvaluation={...stored,outcome:saved?.outcome||(attempt?.submittedAt&&attempted(draft,question.starterCode)?'Pending evaluation':'Not attempted'),code:saved?.code??(attempt?.submittedAt?draft:undefined),tests:saved?.tests||[]};
      if(!saved&&attempt?.submittedAt&&attempted(draft,question.starterCode))result.processing='Queued';
      return {...result,submissionCount:counts.get(index) ?? (result.outcome === 'Not attempted' ? 0 : undefined),evaluation:question.evaluation,stale:Boolean(result.codeHash&&result.codeHash!==codeHash(draft)),legacy:result.legacy||Boolean(question.evaluation!=='manual'&&question.evaluationVersion!=='function-v1')};
    });
  }
  async state(id:string,actor:string) {
    let classroom=await this.access(id,actor);
    if(!classroom.examFinalized&&(classroom.status!=='active'||classroom.examEndsAt&&classroom.examEndsAt.getTime()<=Date.now())){await this.reconcile(id);classroom=await this.access(id,actor);}
    let attempt=await this.attempt(id,actor);
    const counts = await this.submissionCounts(attempt);
    for(const [index,run] of attempt.runs||[])if(run.state==='running'&&Date.now()-+new Date(run.updatedAt)>180000){
      run.state='infrastructure-error';run.error='The previous run was interrupted. Run your code again.';
      await ExamAttempt.updateOne({_id:attempt.id,['runs.'+index+'.id']:run.id},{$set:{['runs.'+index]:run}});
    }
    const timing={startedAt:classroom.examStartedAt,endsAt:classroom.examEndsAt||null,serverTime:new Date(),submittedAt:attempt.submittedAt,timeTakenMs:attempt.submittedAt&&classroom.examStartedAt?Math.max(0,+attempt.submittedAt-+classroom.examStartedAt):undefined};
    const questions=classroom.examDraft!.questions.map(({instructions,language,starterCode,examples,publicTests,evaluation,functionSignature,evaluationVersion})=>({instructions,language,starterCode,examples,publicTests,evaluation,functionSignature,evaluationVersion}));
    if(attempt.submittedAt)return {...timing,questions,answers:Object.fromEntries(attempt.answers),revision:attempt.revision,results:this.results(attempt,classroom.examDraft!,counts),runs:Object.fromEntries(attempt.runs||[])};
    this.active(classroom);
    const media=await this.tracks(id,actor);await this.recordMedia(id,actor,String(classroom.ownerId),attempt,media);
    if(!media.camera||!media.screen)return {...timing,media,questions:undefined,answers:undefined,revision:attempt.revision,results:this.results(attempt,classroom.examDraft!,counts),runs:{}};
    attempt=await this.initialize(attempt,classroom.examDraft!);
    return {...timing,media,questions,answers:Object.fromEntries(attempt.answers),revision:attempt.revision,results:this.results(attempt,classroom.examDraft!,counts),runs:Object.fromEntries(attempt.runs||[])};
  }
  async answer(id:string,actor:string,index:number,code:string,revision:number) {
    return this.lock(id,async()=>{
      const classroom=await this.access(id,actor);if(!classroom.examDraft!.questions[index])throw new HttpError(400,'Unknown question');
      const media=await this.tracks(id,actor);if(!media.camera||!media.screen)throw new HttpError(403,'Camera and screen sharing are required');this.active(classroom);
      const saved=await ExamAttempt.findOneAndUpdate({classroomId:id,userId:actor,submittedAt:null,revision,...(classroom.examEndsAt?{$expr:{$lt:['$$NOW',classroom.examEndsAt]}}:{})},{$set:{['answers.'+index]:code},$inc:{revision:1,['answerRevisions.'+index]:1}},{new:true});
      if(!saved)throw new HttpError(409,'Answer changed or exam finished. Refresh before editing.');
      this.publisher?.publishUserEvent(String(classroom.ownerId),'exam:progress',{classroomId:id,userId:actor});return saved.revision;
    });
  }
  private notify(classroomId:string,userId:string,ownerId?:string) {
    const event={classroomId,userId};this.publisher?.publishUserEvent(userId,'exam:progress',event);
    if(ownerId)this.publisher?.publishUserEvent(ownerId,'exam:progress',event);
  }
  async run(id:string,actor:string,index:number,code:string) {
    const classroom=await this.access(id,actor);this.active(classroom);
    const question=classroom.examDraft!.questions[index];if(!question)throw new HttpError(400,'Unknown question');
    if(question.evaluationVersion!=='function-v1'||!question.functionSignature)throw new HttpError(409,'This legacy/manual question has no function tests. Submit for teacher review.');
    const media=await this.tracks(id,actor);if(!media.camera||!media.screen)throw new HttpError(403,'Camera and screen sharing are required');
    const attempt=await this.attempt(id,actor);if(attempt.submittedAt)throw new HttpError(409,'Exam already submitted');
    if(!question.publicTests.length)throw new HttpError(400,'No public test cases');
    await examRateLimit(actor,'run',6);
    const runId=randomUUID(),path='runs.'+index;
    const run:ExamRun={id:runId,code,codeHash:codeHash(code),state:'running',tests:[],updatedAt:new Date()};
    const saved=await ExamAttempt.updateOne({_id:attempt.id,submittedAt:null,$or:[{[path+'.state']:{$ne:'running'}},{[path+'.updatedAt']:{$lt:new Date(Date.now()-180000)}}]},{$set:{[path]:run}});
    if(!saved.modifiedCount)throw new HttpError(429,'A run is already in progress');
    const progress=async()=>{run.updatedAt=new Date();await ExamAttempt.updateOne({_id:attempt.id,[path+'.id']:runId},{$set:{[path]:run}});this.notify(id,actor,String(classroom.ownerId));};
    try {
      for(const test of question.publicTests){run.tests.push(await this.executor.execute(question.language,question.functionSignature as FunctionSignature,code,test,false));await progress();}
      run.state='completed';await progress();return run;
    }catch(error){run.state='infrastructure-error';run.error=error instanceof ExecutionInfrastructureError?error.message:'Execution infrastructure unavailable. Retry run.';await progress();return run;}
  }
  private queueOptions() {return {prefix:process.env.EXAM_QUEUE_PREFIX||'bull'};}
  private getQueue() {
    if(!this.queue){
      this.queue=new Queue('exam-grading',{...this.queueOptions(),connection:(this.queueConnection=redis.duplicate({maxRetriesPerRequest:1,enableOfflineQueue:false}))});
      this.queue.on('error',error=>logger.warn({error:error.message},'Exam queue connection unavailable'));
    }return this.queue;
  }
  async scheduleExam(id:string) {
    const classroom=await ClassroomModel.findById(id);
    if(!classroom||classroom.examPhase!=='started'||classroom.examFinalized||!classroom.examEndsAt)return;
    await this.getQueue().add('deadline',{classroomId:id},{jobId:'deadline-'+id,delay:Math.max(0,+classroom.examEndsAt-Date.now()),attempts:3,backoff:{type:'exponential',delay:2000},removeOnComplete:{age:86400,count:1000}});
  }
  private async enqueueSubmission(submissionId:string) {
    const submission=await ExamSubmission.findById(submissionId);if(!submission||submission.state!=='queued')return;
    try {
      if(redis.status!=='ready')throw new Error('Redis unavailable');
      await this.getQueue().add('evaluate',{submissionId},{jobId:'submission-'+submissionId,attempts:3,backoff:{type:'exponential',delay:2000},removeOnComplete:{age:3600,count:1000},removeOnFail:{age:86400,count:1000}});
    }catch(error){
      const result={...submission.result,error:'Evaluation queue unavailable. Your submission is saved and will recover.',processing:'Error',retryable:true,terminal:false};
      // Queue delivery may have succeeded before its acknowledgement was lost.
      // Never replace a result from a worker that already claimed this snapshot.
      const saved=await ExamSubmission.updateOne({_id:submission.id,state:'queued','result.processing':{$in:['Queued','Error']}},{$set:{result}});
      if(saved.modifiedCount)await ExamAttempt.updateOne({_id:submission.attemptId,['evaluations.'+submission.index+'.submissionId']:submission.id,['evaluations.'+submission.index+'.processing']:{$in:['Queued','Error']}},{$set:{['evaluations.'+submission.index]:result}});
      logger.warn({submissionId},'Saved evaluation will be recovered when the queue is available');return;
    }
    await ExamSubmission.updateOne({_id:submissionId,state:'queued'},{$set:{enqueuedAt:new Date()}}).catch(()=>undefined);
  }
  private async snapshot(classroom:Awaited<ReturnType<ExamWorkspaceService['access']>>,attempt:Awaited<ReturnType<ExamWorkspaceService['attempt']>>,index:number,force=false) {
    const question=classroom.examDraft!.questions[index],key=String(index),code=attempt.answers.get(key)??question.starterCode,hash=codeHash(code),previous=attempt.evaluations?.get(key);
    // Historical completed evaluations are read as recorded; never reinterpret their old tests.
    if(classroom.status==='ended'&&!question.evaluationVersion&&previous&&!previous.submissionId&&(!previous.code||previous.code===code)&&['Passed','Failed','Pending manual review'].includes(previous.outcome))return null;
    if(previous?.codeHash===hash&&!force)return previous.submissionId||null;
    if(!attempted(code,question.starterCode)){
      await ExamAttempt.updateOne({_id:attempt.id},{$set:{['evaluations.'+index]:{outcome:'Not attempted',processing:'Completed',code,codeHash:hash,submittedAt:attempt.submittedAt||new Date()}}});return null;
    }
    const counter=await ExamAttempt.findOneAndUpdate({_id:attempt.id},{$inc:{['submissionRevisions.'+index]:1,revision:1}},{new:true});
    const revision=counter!.submissionRevisions!.get(key)!;
    const submission=await ExamSubmission.create({classroomId:classroom.id,userId:attempt.userId,attemptId:attempt.id,index,revision,answerRevision:attempt.answerRevisions?.get(key)||0,code,codeHash:hash,isRetry:force,submittedAt:new Date(),state:'queued'});
    const result:ExamEvaluation={outcome:'Pending evaluation',processing:'Queued',code,codeHash:hash,submissionId:submission.id,submissionRevision:revision,answerRevision:submission.answerRevision,submittedAt:submission.submittedAt,tests:[]};
    await ExamSubmission.updateOne({_id:submission.id},{$set:{result}});
    await ExamAttempt.updateOne({_id:attempt.id},{$set:{['evaluations.'+index]:result,graded:false}});
    return submission.id;
  }
  async submitQuestion(id:string,actor:string,index:number) {
    await examRateLimit(actor,'submit',12);
    const submissionId=await this.lock(id,async()=>{
      const classroom=await this.access(id,actor);this.active(classroom);
      if(!classroom.examDraft!.questions[index])throw new HttpError(400,'Unknown question');
      const media=await this.tracks(id,actor);if(!media.camera||!media.screen)throw new HttpError(403,'Camera and screen sharing are required');
      const attempt=await this.attempt(id,actor);if(attempt.submittedAt)throw new HttpError(409,'Exam already submitted');this.active(classroom);
      return this.snapshot(classroom,attempt,index);
    });
    if(submissionId)await this.enqueueSubmission(submissionId);
    const classroom=await this.access(id,actor);this.notify(id,actor,String(classroom.ownerId));return {submissionId};
  }
  private async commit(submission:ExamSubmissionData&{id?:string},result:ExamEvaluation) {
    const submissionId=submission.id!;
    await ExamSubmission.updateOne({_id:submissionId},{$set:{result}});
    await ExamAttempt.updateOne({_id:submission.attemptId,['evaluations.'+submission.index+'.submissionId']:submissionId},{$set:{['evaluations.'+submission.index]:result}});
  }
  async processSubmission(submissionId:string,job?:Job) {
    const submission=await ExamSubmission.findById(submissionId);if(!submission||submission.state==='superseded')return;
    if(['completed','infrastructure-error'].includes(submission.state)){
      if(submission.result){
        const path='evaluations.'+submission.index;
        const repaired=await ExamAttempt.updateOne({_id:submission.attemptId,[path+'.submissionId']:submission.id,[path+'.processing']:{$in:['Queued','Running','Retrying']}},{$set:{[path]:submission.result}});
        if(repaired.modifiedCount)this.notify(submission.classroomId,submission.userId);
      }return;
    }
    const [attempt,classroom]=await Promise.all([ExamAttempt.findById(submission.attemptId),ClassroomModel.findById(submission.classroomId).select('+examDraft')]);
    if(!attempt||!classroom?.examDraft)return;
    if(attempt.evaluations.get(String(submission.index))?.submissionId!==submission.id){await ExamSubmission.updateOne({_id:submission.id},{$set:{state:'superseded'}});return;}
    const question=classroom.examDraft.questions[submission.index];
    let result:ExamEvaluation={...submission.result,code:submission.code,codeHash:submission.codeHash,submissionId:submission.id,submissionRevision:submission.revision,answerRevision:submission.answerRevision,submittedAt:submission.submittedAt,outcome:'Pending evaluation',processing:'Running',tests:[],error:undefined};
    const update=async()=>{await this.commit(submission,result);this.notify(submission.classroomId,submission.userId,String(classroom.ownerId));};
    await ExamSubmission.updateOne({_id:submission.id},{$set:{state:'running'},$inc:{attempts:1}});await update();
    try {
      if(question.evaluation==='manual'||question.evaluationVersion!=='function-v1') {
        result.outcome='Pending manual review';
        if(question.evaluation!=='manual'){result.legacy=true;result.feedback='Legacy test configuration is preserved. This submission requires teacher review; no obsolete evaluator was run.';}
      }else {
        for(const test of question.publicTests){result.tests!.push(await this.executor.execute(question.language,question.functionSignature as FunctionSignature,submission.code,test,false));await update();}
        let passed=0;
        for(const test of question.hiddenTests){const testResult=await this.executor.execute(question.language,question.functionSignature as FunctionSignature,submission.code,test,true);if(testResult.passed)passed++;}
        result.hiddenPassed=passed;result.hiddenTotal=question.hiddenTests.length;
        result.outcome=result.tests!.every(test=>test.passed)&&passed===question.hiddenTests.length?(question.evaluation==='combined'?'Pending manual review':'Passed'):'Failed';
      }
        result.processing='Completed';await ExamSubmission.updateOne({_id:submission.id},{$set:{state:'completed',result}});await update();
    }catch(error){
      const infra=error instanceof ExecutionInfrastructureError?error:new ExecutionInfrastructureError();
      const terminal=!infra.retryable||!job||job.attemptsMade+1>=(job.opts.attempts||3);
      result={...result,outcome:'Pending evaluation',processing:terminal?'Error':'Retrying',error:infra.message,terminal,retryable:infra.retryable};
        await ExamSubmission.updateOne({_id:submission.id},{$set:{state:terminal?'infrastructure-error':'queued',result}});await update();
      if(!terminal)throw error;
      if(job)throw new UnrecoverableError(infra.message);
    }
    const latest=await ExamAttempt.findById(attempt.id);
    if(latest)await ExamAttempt.updateOne({_id:latest.id,revision:latest.revision},{$set:{graded:!Array.from(latest.evaluations.values()).some(r=>['Queued','Running','Retrying'].includes(r.processing||''))}});
  }
  // Kept as an explicit migration entry point, never executes old stdin/stdout tests.
  async evaluateAttempt(attemptId:string) {
    const attempt=await ExamAttempt.findById(attemptId);if(!attempt)return;
    const classroom=await this.access(attempt.classroomId,attempt.userId);
    for(let i=0;i<classroom.examDraft!.questions.length;i++)if(attempt.submittedAt||attempt.evaluations.get(String(i))?.submittedAt){const id=await this.lock(classroom.id,()=>this.snapshot(classroom,attempt,i));if(id)await this.enqueueSubmission(id);}
  }
  async retry(id:string,actor:string,index?:number) {
    await examRateLimit(actor,'submit',12);
    const ids=await this.lock(id,async()=>{
      const classroom=await this.access(id,actor),attempt=await this.attempt(id,actor),ids:string[]=[];
      if(!attempt.submittedAt)this.active(classroom);
      const indexes=index===undefined?Array.from(attempt.evaluations.keys()).map(Number):[index];
      for(const i of indexes){const result=attempt.evaluations.get(String(i));if(!result||!['Error','Retrying'].includes(result.processing||''))continue;
        if(result.codeHash!==codeHash(attempt.answers.get(String(i))??classroom.examDraft!.questions[i].starterCode))throw new HttpError(409,'Your code changed. Submit the latest solution instead.');
        const created=await this.snapshot(classroom,attempt,i,true);if(created)ids.push(created);
      }return ids;
    });
    for(const submissionId of ids)await this.enqueueSubmission(submissionId);
  }
  async visibility(id:string,actor:string,hidden:boolean) {this.active(await this.access(id,actor));await ExamAttempt.updateOne({classroomId:id,userId:actor,submittedAt:null},{$push:{visibility:{$each:[{at:new Date(),hidden}],$slice:-500}}});}
  async submit(id:string,actor:string) {
    const ids=await this.lock(id,async()=>{
      const classroom=await this.access(id,actor);let attempt=await this.attempt(id,actor);
      await ExamAttempt.updateOne({_id:attempt.id,submittedAt:null},{$inc:{revision:1},$set:{submittedAt:new Date(Math.min(Date.now(),classroom.examEndsAt?.getTime()??Infinity,classroom.endedAt?.getTime()??Infinity)),graded:false}});
      attempt=(await ExamAttempt.findById(attempt.id))!;const ids:string[]=[];
      for(let i=0;i<classroom.examDraft!.questions.length;i++){const snapshot=await this.snapshot(classroom,attempt,i);if(snapshot)ids.push(snapshot);}
      return ids;
    });
    for(const submissionId of ids)await this.enqueueSubmission(submissionId);
    await this.reconcile(id);
  }
  async finish(id:string,actor:string) {await this.access(id,actor,true);await this.reconcile(id,true);}
  async reconcile(id:string,force=false) {
    const submissions:string[]=[];
    await this.lock(id,async()=>{
      const classroom=await ClassroomModel.findById(id).select('+examDraft');if(!classroom?.examDraft||classroom.examPhase!=='started')return;
      const closed=force||classroom.status==='ended'||Boolean(classroom.examEndsAt&&+classroom.examEndsAt<=Date.now());
      const users=(await Participant.find({classroomId:id,role:'student',status:'accepted'}).distinct('userId')).map(String);
      if(closed){
        if(users.length)await ExamAttempt.bulkWrite(users.map(userId=>({updateOne:{filter:{classroomId:id,userId},update:{$setOnInsert:{classroomId:id,userId}},upsert:true}})));
        await ExamAttempt.updateMany({classroomId:id,submittedAt:null},{$inc:{revision:1},$set:{submittedAt:classroom.endedAt||(classroom.examEndsAt&&+classroom.examEndsAt<=Date.now()?classroom.examEndsAt:new Date()),graded:false}});
      }
      if(closed||users.length&&await ExamAttempt.countDocuments({classroomId:id,userId:{$in:users},submittedAt:{$ne:null}})===users.length){
        const changed=await ClassroomModel.updateOne({_id:id,examFinalized:{$ne:true}},{$set:{status:'ended',endedAt:classroom.endedAt||new Date(),examFinalized:true}});
        if(changed.modifiedCount)this.publisher?.publishClassroomEvent(id,'classroom:ended',{classroomId:id});
      }
      for(const attempt of await ExamAttempt.find({classroomId:id,submittedAt:{$ne:null},graded:{$ne:true}})){
        // Repair a crash after snapshot completion but before updating its current attempt.
        for(const evaluation of attempt.evaluations.values())if(evaluation.submissionId&&['Queued','Running','Retrying'].includes(evaluation.processing||'')){
          const snapshot=await ExamSubmission.findById(evaluation.submissionId);
          if(snapshot?.result&&['completed','infrastructure-error'].includes(snapshot.state))await this.commit(snapshot,snapshot.result);
        }
        for(let i=0;i<classroom.examDraft.questions.length;i++){const snapshot=await this.snapshot(classroom,attempt,i);if(snapshot)submissions.push(snapshot);}
        const latest=await ExamAttempt.findById(attempt.id);
        if(latest&&!Array.from(latest.evaluations.values()).some(result=>['Queued','Running','Retrying'].includes(result.processing||'')||result.processing==='Error'&&!result.terminal))await ExamAttempt.updateOne({_id:latest.id,revision:latest.revision},{$set:{graded:true}});
      }
    });
    for(const submissionId of new Set(submissions))await this.enqueueSubmission(submissionId);
    for(const attempt of await ExamAttempt.find({classroomId:id,submittedAt:{$ne:null},mediaClosed:{$ne:true}})){
      try{await this.media.close(room(id,attempt.userId));await ExamAttempt.updateOne({_id:attempt.id},{$set:{mediaClosed:true}});}catch(error){logger.warn({attemptId:attempt.id},'Exam media cleanup deferred');}
    }
  }
  async recover() {
    if(redis.status!=="ready")return;
    const key=(process.env.EXAM_REDIS_PREFIX||'exam')+':recovery',token=randomUUID();
    if(await redis.set(key,token,'PX',55000,'NX')!=='OK')return;
    const renewal=setInterval(()=>{if(redis.status==='ready')void redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('PEXPIRE',KEYS[1],55000) else return 0 end",1,key,token).catch(()=>undefined);},20000);renewal.unref();
    try {
      const expired=await ClassroomModel.find({examPhase:'started',examFinalized:{$ne:true},$or:[{status:'ended'},{examEndsAt:{$lte:new Date()}}]}).limit(100);
      for(const classroom of expired)await this.reconcile(classroom.id);
      const active=await ClassroomModel.find({examPhase:'started',status:'active',examFinalized:{$ne:true},examEndsAt:{$gt:new Date()}}).limit(100);
      for(const classroom of active)if(!await this.getQueue().getJob('deadline-'+classroom.id))await this.scheduleExam(classroom.id);
      const pending=await ExamSubmission.find({$or:[{state:'queued',enqueuedAt:{$exists:false}},{state:{$in:['queued','running']},updatedAt:{$lt:new Date(Date.now()-120000)}}]}).limit(100);
      for(const submission of pending){
        const attempt=await ExamAttempt.findById(submission.attemptId);if(!attempt)continue;
        const current=attempt.evaluations.get(String(submission.index));
        if(current?.submissionId!==submission.id&&attempt.submissionRevisions?.get(String(submission.index))===submission.revision){
          const result=submission.result||{outcome:'Pending evaluation',processing:'Queued',code:submission.code,codeHash:submission.codeHash,submissionId:submission.id,submissionRevision:submission.revision,submittedAt:submission.submittedAt,tests:[]};
          await ExamAttempt.updateOne({_id:attempt.id,['submissionRevisions.'+submission.index]:submission.revision},{$set:{['evaluations.'+submission.index]:result}});
        }
        const job=await this.getQueue().getJob('submission-'+submission.id);
        if(job&&await job.getState()==='failed'){await this.markInterrupted(submission.id);continue;}
        if(!job){await ExamSubmission.updateOne({_id:submission.id},{$set:{state:'queued'}});await this.enqueueSubmission(submission.id);}
      }
      // Repair finalization interrupted between freezing answers and creating their outbox records.
      const unfinished=await ExamAttempt.find({submittedAt:{$ne:null},graded:{$ne:true}}).select('classroomId').limit(100);
      for(const id of new Set(unfinished.map(attempt=>attempt.classroomId)))await this.reconcile(id);
    }finally{clearInterval(renewal);if(redis.status==='ready')await redis.eval("if redis.call('GET',KEYS[1])==ARGV[1] then return redis.call('DEL',KEYS[1]) else return 0 end",1,key,token);}
  }
  private async markInterrupted(submissionId:string) {
    const submission=await ExamSubmission.findOne({_id:submissionId,state:{$in:['queued','running']}});if(!submission)return;
    const result:ExamEvaluation={...submission.result,outcome:'Pending evaluation',processing:'Error',error:'Evaluation was interrupted. Retry this submission.',terminal:true,retryable:true};
    await ExamSubmission.updateOne({_id:submission.id},{$set:{state:'infrastructure-error',result}});await this.commit(submission,result);
    const classroom=await ClassroomModel.findById(submission.classroomId);
    this.notify(submission.classroomId,submission.userId,classroom?String(classroom.ownerId):undefined);
  }
  async startWorker() {
    if(String(process.env.RUN_BACKGROUND_JOBS).toLowerCase()!=='true'||this.worker)return;
    this.stopping=false;
    this.worker=new Worker('exam-grading',job=>job.name==='deadline'?this.reconcile(job.data.classroomId,true):this.processSubmission(job.data.submissionId,job),{...this.queueOptions(),connection:redis,concurrency:Math.min(8,Math.max(1,Number(process.env.EXAM_GRADING_CONCURRENCY)||2))});
    this.worker.on('failed',(job,error)=>{logger.warn({jobId:job?.id,error:error.message},'Exam grading job failed');if(job?.data.submissionId)void job.getState().then(state=>state==='failed'?this.markInterrupted(job.data.submissionId):undefined).catch(()=>undefined);});
    this.worker.on('error',error=>logger.error({error:error.message},'Exam worker error'));
    const tick=()=>{if(this.stopping||this.recoveryRunning)return;this.recoveryRunning=this.recover().catch(error=>logger.warn({error:error.message},'Exam recovery deferred')).finally(()=>{this.recoveryRunning=undefined;});};
    tick();this.recoveryTimer=setInterval(tick,Math.max(60000,Number(process.env.EXAM_RECOVERY_INTERVAL_MS)||60000));this.recoveryTimer.unref();
  }
  async stopWorker() {this.stopping=true;if(this.recoveryTimer)clearInterval(this.recoveryTimer);await this.recoveryRunning;await this.worker?.close();this.worker=undefined;await this.queue?.close();this.queue=undefined;await this.queueConnection?.quit().catch(()=>this.queueConnection?.disconnect());this.queueConnection=undefined;}
  async publishLive(id:string,actor:string,index:number,code:string) {
    const classroom=await this.access(id,actor);this.active(classroom);if(!classroom.examDraft!.questions[index])throw new HttpError(400,'Unknown question');
    const attempt=await this.attempt(id,actor);if(attempt.submittedAt)throw new HttpError(409,'Exam already submitted');
    const media=await this.tracks(id,actor);if(!media.camera||!media.screen)throw new HttpError(403,'Camera and screen sharing are required');
    const value={index,code,updatedAt:new Date().toISOString()};await this.live.update(id,actor,value);this.publisher?.publishUserEvent(String(classroom.ownerId),'exam:activity',{classroomId:id,userId:actor,index,updatedAt:value.updatedAt});return value;
  }
  async monitorStudent(id:string,actor:string,userId:string) {
    await this.access(id,actor,true);
    await this.access(id,userId);
    return this.live.get(id,userId);
  }
  async monitor(id: string, actor: string) {
    let classroom=await this.access(id,actor,true);
    if (!classroom.examFinalized && (classroom.status !== "active" || classroom.examEndsAt && classroom.examEndsAt.getTime() <= Date.now())) {
      await this.reconcile(id);
      classroom=await this.access(id,actor,true);
    }
    const [roster,attempts,online]=await Promise.all([
      Participant.find({classroomId:id,role:"student",status:"accepted"}).populate("userId","name email avatarUrl"),
      ExamAttempt.find({classroomId:id}), classroom.status === "active" ? this.presence.onlineUserIds(id) : Promise.resolve([] as string[]),
    ]);
    return Promise.all(roster.map(async participant=>{
      const user=participant.userId as unknown as {_id:unknown;name:string;email?:string;avatarUrl?:string};
      const userId=String(user._id),attempt=attempts.find(a=>a.userId===userId);
      const counts = await this.submissionCounts(attempt);
      const media=attempt && !attempt.submittedAt && classroom.status==="active" ? await this.tracks(id,userId) : {camera:false,screen:false};
      const events = attempt && !attempt.submittedAt && classroom.status === "active"
        ? await this.recordMedia(id, userId, actor, attempt, media) : attempt?.mediaEvents || [];
      const live=attempt?.submittedAt || classroom.status !== "active" ? {current:null} : await this.live.get(id,userId);
      return {userId,name:user.name,email:user.email,avatarUrl:user.avatarUrl,isOnline:online.includes(userId),
        media,mediaEvents:events,submittedAt:attempt?.submittedAt,answers:Object.fromEntries(attempt?.answers || []),
        results:this.results(attempt,classroom.examDraft!,counts),visibility:attempt?.visibility || [],
        timeTakenMs: attempt?.submittedAt && classroom.examStartedAt ? Math.max(0, attempt.submittedAt.getTime()-classroom.examStartedAt.getTime()) : undefined,
        currentQuestion:live.current?.index,liveUpdatedAt:live.current?.updatedAt,execution:live.current?.execution,
      };
    }));
  }

  async grade(id:string,actor:string,user:string,index:number,outcome:'Passed'|'Failed',feedback:string,submissionId?:string) {
    await this.lock(id,async()=>{
      const classroom=await this.access(id,actor,true);await this.access(id,user);
      const question=classroom.examDraft!.questions[index];if(!question||question.evaluation==='test-cases'&&question.evaluationVersion==='function-v1')throw new HttpError(400,'Question requires automatic evaluation');
      const attempt=await ExamAttempt.findOne({classroomId:id,userId:user}),result=attempt?.evaluations.get(String(index));
      if(!result?.submittedAt||result.processing!=='Completed'||result.outcome==='Not attempted')throw new HttpError(409,'Answer is not ready for manual review');
      if(result.submissionId&&result.submissionId!==submissionId)throw new HttpError(409,'Submission changed. Reload the latest solution before reviewing.');
      const path='evaluations.'+index;
      const saved=await ExamAttempt.updateOne({_id:attempt!.id,...(result.submissionId?{[path+'.submissionId']:submissionId}:{}),[path+'.processing']:'Completed'},{$set:{[path+'.outcome']:outcome,[path+'.feedback']:feedback}});
      if(!saved.matchedCount)throw new HttpError(409,'Submission changed. Reload before reviewing.');
      if(result.submissionId)await ExamSubmission.updateOne({_id:result.submissionId},{$set:{'result.outcome':outcome,'result.feedback':feedback}});
      this.notify(id,user,actor);
    });
  }
}
