import { randomUUID } from "node:crypto";
import redis from "../config/redis";
import { PistonExecutionService } from "./PistonExecutionService";
import { FunctionSignature, Json, buildHarness, equalValues, functionLanguages, isJson, matchesType } from "./examFunction";
import { HttpError } from "../utils/HttpError";

export type FunctionTestResult = { arguments: Json[]; expectedOutput: Json; actualValue?: Json; durationMs: number; passed: boolean; error?: string; errorKind?: string };
export class ExecutionInfrastructureError extends Error {
  constructor(message = "Execution service unavailable. Retry evaluation.", public retryable = true) { super(message); }
}
const prefix = () => process.env.EXAM_REDIS_PREFIX || "exam";
const bounded = (value: string | undefined, fallback: number, max: number) => Math.min(max, Math.max(1, Number(value) || fallback));
export async function examRateLimit(user: string, action: string, max: number) {
  if(redis.status !== "ready") throw new HttpError(503, "Execution coordination is unavailable. Please retry.");
  const count = Number(await redis.eval("local n=redis.call('INCR',KEYS[1]);if n==1 then redis.call('PEXPIRE',KEYS[1],60000) end;return n", 1, `${prefix()}:limit:${action}:${user}`));
  if (count > max) throw new HttpError(429, "Too many execution requests. Please wait a minute.");
}
export class ExamFunctionExecutionService {
  constructor(private piston: PistonExecutionService) {}
  async checkAvailability(languages: string[]) {
    const probe=async(language:string,signature:FunctionSignature,source:string,hidden=false)=>{
      try{return await this.execute(language,signature,source,{arguments:[],expectedOutput:17},hidden);}
      catch(error){throw new HttpError(503,`${language} execution is unavailable: ${error instanceof ExecutionInfrastructureError?error.message:'runtime probe failed'}`);}
    };
    for (const language of new Set(languages)) {
      if (!functionLanguages.includes(language as typeof functionLanguages[number])) throw new HttpError(400, `Function evaluation supports JavaScript and Python. ${language} is unsupported.`);
      const signature: FunctionSignature = { name: "codieProbe", parameters: [], returnType: "number" };
      const source = language === "Python" ? "def codieProbe():\n    return 17" : "function codieProbe(){return 17;}";
      const result = await probe(language,signature,source);
      if (!result.passed) throw new HttpError(503, `${language} execution is unavailable: ${result.error || "runtime probe failed"}`);
      if(process.env.EXAM_PISTON_URL && process.env.EXAM_PISTON_URL!==process.env.PISTON_URL){
        const hidden=await probe(language,signature,source,true);
        if(!hidden.passed)throw new HttpError(503,`${language} hidden-test execution is unavailable: ${hidden.error || 'runtime probe failed'}`);
      }
    }
  }
  private async acquire() {
    if(redis.status !== "ready") throw new ExecutionInfrastructureError("Redis execution controls are unavailable. Retry shortly.");
    const token = randomUUID(), key = `${prefix()}:execution-slots`;
    const capacity = bounded(process.env.EXAM_EXECUTION_CONCURRENCY, 4, 16);
    const until = Date.now() + 8000;
    while (Date.now() < until) {
      const now = Date.now();
      const acquired = await redis.eval("redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',ARGV[1]);if redis.call('ZCARD',KEYS[1])<tonumber(ARGV[2]) then redis.call('ZADD',KEYS[1],ARGV[3],ARGV[4]);redis.call('PEXPIRE',KEYS[1],65000);return 1 end;return 0", 1, key, now, capacity, now + 60000, token);
      if (Number(acquired) === 1) return async () => { await redis.zrem(key, token); };
      await new Promise(resolve => setTimeout(resolve, 150));
    }
    throw new ExecutionInfrastructureError("Execution capacity is busy. Retry shortly.");
  }
  async execute(language: string, signature: FunctionSignature, code: string, test: { arguments?: Json[]; expectedOutput?: Json }, hidden: boolean): Promise<FunctionTestResult> {
    if (!signature || !test.arguments || !isJson(test.expectedOutput) || !functionLanguages.includes(language as typeof functionLanguages[number])) throw new ExecutionInfrastructureError("This legacy question requires teacher review; it has no supported function configuration.", false);
    let release: (() => Promise<void>) | undefined;
    try { release = await this.acquire(); } catch (error) { if (error instanceof ExecutionInfrastructureError) throw error; throw new ExecutionInfrastructureError("Redis execution controls are unavailable. Retry shortly."); }
    const started = Date.now();
    try {
      const marker = `CODIE_${randomUUID()}_`;
      const source = buildHarness(language, signature, code, test.arguments, marker);
      const piston = hidden && process.env.EXAM_PISTON_URL ? new PistonExecutionService(process.env.EXAM_PISTON_URL) : this.piston;
      let data: { run?: { stdout?: string; stderr?: string; output?: string; code?: number; signal?: string }; compile?: { code?: number; stderr?: string } };
      try {
        ({ data } = await piston.execute({ language: language === "Python" ? "python" : "javascript", version: language === "Python" ? "3.10.0" : "18.15.0", files: [{ name: language === "Python" ? "main.py" : "main.js", content: source }], run_timeout: 5000, compile_timeout: 10000 }));
      } catch { throw new ExecutionInfrastructureError(); }
      const result: FunctionTestResult = { arguments: test.arguments, expectedOutput: test.expectedOutput, durationMs: Date.now() - started, passed: false };
      if (data.compile && data.compile.code !== 0) return { ...result, errorKind: "compilation", error: String(data.compile.stderr || "Compilation failed").slice(0, 4000) };
      if (!data.run) throw new ExecutionInfrastructureError("Execution service returned no result.");
      const stderr = String(data.run.stderr || data.run.output || "");
      if (/not installed|not found in system PATH|not recognized|command not found|ENOENT/i.test(stderr)) throw new ExecutionInfrastructureError(`${language} runtime is unavailable on the execution service.`, false);
      if (data.run.code !== 0) return { ...result, errorKind: /timed out|timeout/i.test(stderr) || data.run.signal === "SIGKILL" || data.run.signal === "SIGTERM" ? "timeout" : "runtime", error: /timed out|timeout/i.test(stderr) ? "Function exceeded the execution time limit." : stderr.slice(0, 4000) || "Function execution failed." };
      const line = String(data.run.stdout || "").split(/\r?\n/).filter(line => line.startsWith(marker)).pop();
      if (!line) return { ...result, errorKind: "runtime", error: "Function did not return a valid result." };
      let envelope: { ok: boolean; value?: unknown; kind?: string; error?: string };
      try { envelope = JSON.parse(line.slice(marker.length)); } catch { return { ...result, errorKind: "runtime", error: "Function returned an invalid result." }; }
      if (!envelope.ok) return { ...result, errorKind: envelope.kind || "runtime", error: String(envelope.error || "Function execution failed").slice(0, 4000) };
      if (!isJson(envelope.value) || JSON.stringify(envelope.value).length > 32000) return { ...result, errorKind: "runtime", error: "Return value must be a bounded JSON value." };
      if (!matchesType(envelope.value, signature.returnType)) return { ...result, actualValue: envelope.value, errorKind: "return-type", error: `Expected return type: ${signature.returnType}.` };
      return { ...result, actualValue: envelope.value, passed: equalValues(envelope.value, test.expectedOutput) };
    } finally { await release().catch(() => undefined); }
  }
}
