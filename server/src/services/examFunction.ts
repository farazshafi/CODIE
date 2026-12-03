import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type ValueType = "number" | "string" | "boolean" | "array" | "object" | "null" | "json";
export type FunctionSignature = { name: string; parameters: { name: string; type: ValueType }[]; returnType: ValueType };
export const functionLanguages = ["JavaScript", "Python"] as const;
export const valueTypes = ["number", "string", "boolean", "array", "object", "null", "json"] as const;
const reserved = new Set("and as assert is undefined NaN Infinity await async break case catch class const continue debugger default def del delete do elif else enum except export extends false False finally for from function global if import in instanceof interface lambda let new None nonlocal not null or pass raise return static super switch this throw true True try typeof var void while with yield __proto__ constructor prototype".split(" "));
export const validIdentifier = (name: string) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) && !reserved.has(name) && !name.startsWith("__");
export const codeHash = (code: string) => createHash("sha256").update(code).digest("hex");
export const attempted = (code: string, starter: string) => Boolean(code.trim()) && code.replace(/\r\n/g, "\n").trim() !== starter.replace(/\r\n/g, "\n").trim();
export function isJson(value: unknown, depth = 0): value is Json {
  if (depth > 20) return false;
  if (value === null || typeof value === "string" || typeof value === "boolean") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 10000 && value.every(item => isJson(item, depth + 1));
  return typeof value === "object" && value !== null && Object.keys(value).length <= 10000 && Object.values(value).every(item => isJson(item, depth + 1));
}
export function matchesType(value: Json, type: ValueType) {
  return type === "json" || (type === "null" ? value === null : type === "array" ? Array.isArray(value) : type === "object" ? value !== null && typeof value === "object" && !Array.isArray(value) : typeof value === type);
}
export const equalValues = (actual: Json, expected: Json) => isDeepStrictEqual(actual, expected);
export function starterCode(language: string, signature: FunctionSignature) {
  const args = signature.parameters.map(parameter => parameter.name).join(", ");
  return language === "Python" ? `def ${signature.name}(${args}):\n    # Implement your solution\n    pass\n` : `function ${signature.name}(${args}) {\n  // Implement your solution\n}\n`;
}

// Only source and arguments enter the harness. Expected values and comparison stay in the API/worker.
export function buildHarness(language: string, signature: FunctionSignature, source: string, args: Json[], marker: string) {
  const encodedSource = Buffer.from(source).toString("base64"), encodedArgs = Buffer.from(JSON.stringify(args)).toString("base64");
  if (language === "JavaScript") return `
const vm = require('node:vm');
const write = process.stdout.write.bind(process.stdout);
const emit = value => write(${JSON.stringify(marker)} + JSON.stringify(value) + '\\n');
const context = vm.createContext({console:{log(){},info(){},warn(){},error(){},debug(){}},setTimeout,clearTimeout});
const source = Buffer.from('${encodedSource}','base64').toString('utf8');
let phase = 'compile';
(async () => {
  try {
    const script = new vm.Script(source, {filename:'solution.js'});
    phase = 'runtime'; script.runInContext(context, {timeout:3000});
    context.__codieArguments = JSON.parse(Buffer.from('${encodedArgs}','base64').toString('utf8'));
    const result = new vm.Script(${JSON.stringify(`${signature.name}(...__codieArguments)`)}).runInContext(context,{timeout:3000});
    const value = await Promise.race([Promise.resolve(result),new Promise((_,reject)=>setTimeout(()=>reject(new Error('Function timed out')),3500))]);
    const json = JSON.stringify(value, (_,v)=>{if(['undefined','function','symbol','bigint'].includes(typeof v))throw new Error('Function must return a JSON value');if(typeof v==='number'&&!Number.isFinite(v))throw new Error('Return value must contain finite numbers');return v;});
    if(json === undefined)throw new Error('Function must return a JSON value');
    emit({ok:true,value:JSON.parse(json)});
  } catch(error) {emit({ok:false,kind:phase==='compile'?'compilation':/timed out/i.test(String(error))?'timeout':'runtime',error:String(error.message||error).slice(0,4000)});}
})().finally(()=>process.exit(0));
`;
  if (language === "Python") return `
import sys, json, base64, contextlib, inspect, asyncio, math
_write = sys.stdout.write
_dumps = json.dumps
_phase = 'compile'
class _Quiet:
    def write(self, text): return len(text)
    def flush(self): pass
try:
    _source = base64.b64decode('${encodedSource}').decode('utf8')
    _arguments = json.loads(base64.b64decode('${encodedArgs}').decode('utf8'))
    _compiled = compile(_source, 'solution.py', 'exec')
    _phase = 'runtime'
    _scope = {'__name__': 'solution'}
    with contextlib.redirect_stdout(_Quiet()), contextlib.redirect_stderr(_Quiet()):
        exec(_compiled, _scope)
        _value = _scope[${JSON.stringify(signature.name)}](*_arguments)
        if inspect.isawaitable(_value): _value = asyncio.run(_value)
    _payload = _dumps({'ok': True, 'value': _value}, allow_nan=False)
except BaseException as _error:
    _payload = _dumps({'ok': False, 'kind': 'compilation' if _phase == 'compile' else 'runtime', 'error': str(_error)[:4000]})
_write(${JSON.stringify(marker)} + _payload + '\\n')
`;
  throw new Error(`Function evaluation is not supported for ${language}`);
}
