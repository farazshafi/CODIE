import assert from "node:assert/strict";
import { test } from "node:test";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { buildHarness, equalValues, starterCode, attempted, FunctionSignature } from "./examFunction";
import { examStartSchema } from "../validation/classroomExamValidation";

const signature: FunctionSignature={name:"solve",parameters:[{name:"value",type:"json"}],returnType:"json"};
function execute(code:string,args:unknown[]) {
  const marker="RESULT_"+randomUUID();
  const source=buildHarness("JavaScript",signature,code,args as never,marker);
  const result=spawnSync(process.execPath,["-e",source],{encoding:"utf8",timeout:6000});
  assert.equal(result.status,0,result.stderr);
  const output=result.stdout.split(/\r?\n/).find(line=>line.startsWith(marker));
  assert.ok(output,result.stdout+result.stderr);
  return JSON.parse(output.slice(marker.length));
}
test("JavaScript harness invokes functions with typed nested JSON and ignores debug logs",()=>{
  const values=[null,true,false,0,2.5,"quoted \" value\n",[1,{a:[false,null]}],{nested:{b:2,a:1}}];
  for(const value of values){const result=execute('console.log("debug before call"); function solve(value){console.log("debug inside");return value;}',[value]);assert.equal(result.ok,true);assert.deepEqual(result.value,value);}
});
test("async return values work and harness errors distinguish compilation/runtime/timeout",()=>{
  assert.deepEqual(execute('async function solve(value){await new Promise(r=>setTimeout(r,5));return value;}',[7]),{ok:true,value:7});
  assert.equal(execute('function solve( {',[1]).kind,'compilation');
  assert.equal(execute('function solve(){throw new Error("student failure");}',[1]).kind,'runtime');
  assert.equal(execute('function solve(){while(true){}}',[1]).kind,'timeout');
  assert.equal(execute('function solve(){return new Promise(()=>{});}',[1]).kind,'timeout');
  assert.equal(execute('function solve(){}',[1]).ok,false);
  assert.equal(execute('function solve(){return NaN;}',[1]).ok,false);
});
test("arguments are serialized as data and expected outputs never enter harnesses",()=>{
  const argument='"; throw new Error("injection"); // </script>\n';
  const result=execute('function solve(value){return value;}',[argument]);assert.equal(result.value,argument);
  const harness=buildHarness('JavaScript',signature,'function solve(v){return v;}',[1],'marker');
  assert.doesNotMatch(harness,/expectedOutput|expectedReturn|passed/);
  assert.equal(equalValues({a:1,b:[true]}, {b:[true],a:1}),true);
  assert.equal(equalValues([1,2],[2,1]),false);
  assert.equal(equalValues(1,"1"),false);
});
test("publish validation requires supported signatures, typed arguments and return values",()=>{
  const question={instructions:'Return value',language:'JavaScript',starterCode:starterCode('JavaScript',signature),evaluationVersion:'function-v1',functionSignature:signature,examples:[],publicTests:[{arguments:[{nested:[1]}],expectedOutput:{nested:[1]}}],hiddenTests:[],evaluation:'test-cases'};
  const draft={revision:randomUUID(),title:'Functions',description:'',durationMinutes:1,questions:[question]};
  assert.equal(examStartSchema.safeParse(draft).success,true);
  for(const invalid of [{...question,language:'Java'},{...question,functionSignature:undefined},{...question,publicTests:[{arguments:[],expectedOutput:1}]},{...question,evaluationVersion:undefined,publicTests:[{input:'old',expectedOutput:'old'}]}])assert.equal(examStartSchema.safeParse({...draft,questions:[invalid]}).success,false);
  assert.equal(examStartSchema.safeParse({...draft,questions:[{...question,functionSignature:{...signature,name:'bad-name'}}]}).success,false);
  assert.equal(attempted(question.starterCode,question.starterCode),false);
  assert.equal(attempted('function solve(v){return v;}',question.starterCode),true);
});


test("single parameter inputs normalize direct arrays, scalars and nested values without changing stored cases",()=>{
  const make=(type:FunctionSignature['returnType'],test:object)=>({revision:randomUUID(),title:'Input values',description:'',durationMinutes:null,questions:[{instructions:'Echo input',constraints:'Unused',language:'JavaScript',starterCode:'',evaluationVersion:'function-v1',functionSignature:{name:'solve',parameters:[{name:'value',type}],returnType:type},examples:[test],publicTests:[test],hiddenTests:[test],evaluation:'test-cases'}]});
  for(const [type,value] of [['array',[1,2,3]],['array',[]],['array',[[1,2],[3,4]]],['object',{nested:[1,2]}],['number',7],['string','hello'],['boolean',false],['null',null],['json',[1]]] as const){
    const parsed=examStartSchema.parse(make(type,{inputValue:value,expectedOutput:value}));
    for(const group of ['examples','publicTests','hiddenTests'] as const)assert.deepEqual(parsed.questions[0][group][0].arguments,[value]);
    assert.equal('constraints' in parsed.questions[0],false);
    assert.deepEqual(examStartSchema.parse(parsed),parsed);
  }
  for(const test of [{arguments:[1,2,3],expectedOutput:[1,2,3]},{arguments:[[1,2,3]],expectedOutput:[1,2,3]}]){
    const parsed=examStartSchema.parse(make('array',test));assert.deepEqual(parsed.questions[0].publicTests[0].arguments,[[1,2,3]]);
  }
  assert.equal(examStartSchema.safeParse(make('array',{inputValue:4,expectedOutput:[]})).success,false);
  assert.equal(examStartSchema.safeParse(make('number',{inputValue:'4',expectedOutput:4})).success,false);
  assert.equal(examStartSchema.safeParse(make('array',{inputValue:[1],expectedOutput:4})).success,false);
});

test("multiple parameters retain their order and types and cannot use a single input value",()=>{
  const draft={revision:randomUUID(),title:'Sum',description:'',durationMinutes:null,questions:[{instructions:'Add',language:'JavaScript',starterCode:'',evaluationVersion:'function-v1',functionSignature:{name:'add',parameters:[{name:'items',type:'array'},{name:'amount',type:'number'}],returnType:'number'},examples:[],publicTests:[{arguments:[[1,2,3],4],expectedOutput:10}],hiddenTests:[],evaluation:'test-cases'}]};
  assert.deepEqual(examStartSchema.parse(draft).questions[0].publicTests[0].arguments,[[1,2,3],4]);
  assert.equal(examStartSchema.safeParse({...draft,questions:[{...draft.questions[0],publicTests:[{inputValue:[1,2,3],expectedOutput:10}]}]}).success,false);
});
