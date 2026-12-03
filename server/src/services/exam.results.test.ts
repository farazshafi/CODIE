import assert from "node:assert/strict";
import { after, test } from "node:test";
import { ExamFunctionExecutionService } from "./ExamFunctionExecutionService";
import { ExamWorkspaceService } from "./ExamWorkspaceService";
import { ExamAttempt } from "../models/ExamAttempt";
import redis from "../config/redis";
import { ExamSubmission } from "../models/ExamSubmission";
import { countSolutionSubmissions } from "./examSubmissionCounts";

const id = "507f1f77bcf86cd799439011", user = "507f1f77bcf86cd799439012";
const noLock = async <T>(_id: string, fn: () => Promise<T>) => fn();
const question = {
  instructions: "Print the sum", constraints: "Two integers", language: "JavaScript", starterCode: "",
  evaluation: "test-cases", evaluationVersion: undefined as "function-v1"|undefined, examples: [], publicTests: [{ input: "2 5", expectedOutput: "7" }],
  hiddenTests: [{ input: "secret-input", expectedOutput: "secret-output" }],
};
after(() => redis.disconnect());

test("completed results expose immutable code and elapsed time without unused constraints or hidden data", async context => {
  const service = new ExamWorkspaceService({} as never, {} as never, noLock);
  const startedAt = new Date(Date.now() - 10000), submittedAt = new Date(startedAt.getTime() + 6000);
  context.mock.method(service, "access", async () => ({ status: "active", examStartedAt: startedAt, examDraft: { questions: [question, question] } }) as never);
  context.mock.method(ExamAttempt, "findOne", async () => ({
    answers: new Map([["0", "different draft"]]), revision: 3, submittedAt,
    evaluations: new Map([["0", { outcome: "Passed", code: "submitted snapshot", submittedAt, processing: "Completed", tests: [], hiddenPassed: 1, hiddenTotal: 1 }]]),
  }));
  const state = await service.state(id, user);
  assert.equal(state.timeTakenMs, 6000);
  assert.equal(Object.prototype.hasOwnProperty.call(state.questions?.[0] || {}, "constraints"), false);
  assert.equal(state.results[0].code, "submitted snapshot");
  assert.equal(state.results[1].outcome, "Not attempted");
  assert.equal(state.results[1].processing, undefined);
  assert.doesNotMatch(JSON.stringify(state), /hiddenTests|secret-input|secret-output|scores|marks/);
});

test("function execution preserves compilation errors and public arguments", async context=>{
  context.mock.method(redis,'eval',async()=>1);context.mock.method(redis,'zrem',async()=>1);
  const executor=new ExamFunctionExecutionService({execute:async()=>({data:{compile:{code:1,stderr:'Syntax error'}}})} as never);
  context.mock.method(executor as unknown as {acquire:()=>Promise<()=>Promise<void>>},'acquire',async()=>async()=>{});
  const result=await executor.execute('JavaScript',{name:'solve',parameters:[{name:'value',type:'number'}],returnType:'number'},'invalid',{arguments:[2],expectedOutput:2},false);
  assert.equal(result.passed,false);assert.equal(result.errorKind,'compilation');assert.deepEqual(result.arguments,[2]);assert.equal(result.expectedOutput,2);assert.ok(result.durationMs>=0);
});

test("manual review excludes unattempted answers and automatic questions", async context => {
  const service = new ExamWorkspaceService({} as never, {} as never, noLock);
  const manual = { ...question, evaluation: "manual" };
  question.evaluationVersion="function-v1";
  context.mock.method(service, "access", async () => ({ examDraft: { questions: [manual, question] } }) as never);
  context.mock.method(ExamAttempt,"findOne",async()=>({evaluations:new Map([["0",{outcome:"Not attempted",processing:"Completed",submittedAt:new Date()}]])}));
  let filter: Record<string, unknown> = {};
  context.mock.method(ExamAttempt, "updateOne", async (query: Record<string, unknown>) => { filter = query; return { matchedCount: 0 }; });
  await assert.rejects(() => service.grade(id, "teacher", user, 0, "Passed", "Feedback"), /not ready/);

  await assert.rejects(() => service.grade(id, "teacher", user, 1, "Passed", "Feedback"), /automatic evaluation/);
});

test('publishing reports an unavailable execution service as a retryable service error',async context=>{
  const executor=new ExamFunctionExecutionService({execute:async()=>{throw Error('Execution host offline');}} as never);
  context.mock.method(executor as unknown as {acquire:()=>Promise<()=>Promise<void>>},'acquire',async()=>async()=>{});
  await assert.rejects(()=>executor.checkAvailability(['JavaScript']),error=>Boolean(error&&typeof error==='object'&&'statusCode' in error&&error.statusCode===503));
});


test('submission totals exclude retries, keep separate questions, and retain explicit resubmissions of the same code', () => {
  const counts = countSolutionSubmissions([
    {index:0,revision:4,codeHash:'B',isRetry:false},
    {index:0,revision:1,codeHash:'A',isRetry:false},
    {index:0,revision:2,codeHash:'A',isRetry:true},
    {index:0,revision:3,codeHash:'A',isRetry:false},
    {index:1,revision:1,codeHash:'X'},
    {index:1,revision:2,codeHash:'X'},
    {index:1,revision:3,codeHash:'Y'},
    {index:2,revision:1,codeHash:'Z',isRetry:true},
  ]);
  assert.equal(counts.get(0),3);assert.equal(counts.get(1),2);assert.equal(counts.get(2),undefined);
  assert.equal(countSolutionSubmissions([]).size,0);
});

test('result API exposes submission counts, caches history until a new submission, and does not reveal earlier code', async context => {
  const service=new ExamWorkspaceService({} as never,{} as never,noLock);
  const submittedAt=new Date();
  const attempt={id:'attempt',answers:new Map([['0','latest code']]),evaluations:new Map([['0',{outcome:'Passed',code:'latest code',submissionId:'second',submittedAt}]]),submissionRevisions:new Map([['0',3]]),revision:1,submittedAt};
  context.mock.method(service,'access',async()=>({status:'active',examDraft:{questions:[question,question]}}) as never);
  context.mock.method(ExamAttempt,'findOne',async()=>attempt as never);
  let reads=0;
  context.mock.method(ExamSubmission,'find',(()=>({select:()=>({lean:async()=>{reads++;return [{index:0,revision:1,codeHash:'A',isRetry:false},{index:0,revision:2,codeHash:'A',isRetry:true},{index:0,revision:3,codeHash:'B',isRetry:false}];}})})) as never);
  const state=await service.state(id,user);
  assert.equal(state.results[0].submissionCount,2);assert.equal(state.results[1].submissionCount,0);
  assert.doesNotMatch(JSON.stringify(state),/codeHash.*A|isRetry/);
  await service.state(id,user);assert.equal(reads,1);
  attempt.evaluations.set('0',{...attempt.evaluations.get('0')!,submissionId:'third'});
  await service.state(id,user);assert.equal(reads,2);
});
