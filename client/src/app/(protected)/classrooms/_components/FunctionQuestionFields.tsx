"use client";
import { useEffect, useRef, useState } from "react";
import { DraftQuestion, ExamCase, FunctionSignature, JsonValue, examValue, functionStarter, functionValueTypes } from "@/apis/classroomExamApi";
import { Button } from "@/components/ui/button";
const field="w-full rounded-md border border-white/15 bg-[#191b1e] px-3 py-2 text-sm";

function JsonField({label,value,array,onChange}:{label:string;value:JsonValue;array?:boolean;onChange:(value:JsonValue)=>void}) {
  const [raw,setRaw]=useState(()=>examValue(value));
  const input=useRef<HTMLTextAreaElement>(null);
  useEffect(()=>{
    try { if(JSON.stringify(JSON.parse(raw))===JSON.stringify(value))return; } catch { /* external case replacement resets invalid text */ }
    setRaw(examValue(value));
    input.current?.setCustomValidity('');
    // Keep the user's JSON formatting while editing; synchronize replaced/removed cases.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[value]);
  return <label className="grid min-w-0 gap-1.5 text-sm">{label}<textarea ref={input} aria-label={label} spellCheck={false} rows={3} maxLength={16000} className={field+" font-mono"} value={raw} onChange={event=>{
    const text=event.target.value;setRaw(text);
    try {const parsed=JSON.parse(text);if(array&&!Array.isArray(parsed))throw Error("Arguments must be a JSON array, for example [2, 5]");event.target.setCustomValidity("");onChange(parsed);}
    catch(error){event.target.setCustomValidity(error instanceof Error?error.message:"Enter valid JSON");}
  }}/><span className="text-xs text-slate-500">{array?'One value per parameter, in order. Example: [2, 5]':'Use JSON: 7, "hello", true, [1, 2], or {"name":"value"}.'}</span></label>;
}
export function CaseEditor({title,cases,examples=false,onChange}:{title:string;cases:ExamCase[];examples?:boolean;onChange:(cases:ExamCase[])=>void}) {
  const update=(index:number,values:Partial<ExamCase>)=>onChange(cases.map((item,i)=>i===index?{...item,...values}:item));
  return <div className="space-y-3 border-t border-white/10 pt-4"><div className="flex items-center justify-between"><h4 className="text-sm font-medium">{title}</h4><Button type="button" size="sm" variant="outline" disabled={cases.length>=(examples?10:20)} onClick={()=>onChange([...cases,{arguments:[],expectedOutput:null}])}>{examples?'Add example':'Add test'}</Button></div>
    {cases.map((test,index)=><fieldset key={index} className="space-y-3 rounded-lg border border-white/10 p-3"><legend className="px-1 text-xs text-slate-400">{examples?'Example':'Test'} {index+1}</legend>
      {test.arguments===undefined?<p className="text-sm text-amber-200">Legacy case preserved: {test.input}. Remove it and add function arguments before publishing automatic evaluation.</p>:<div className="grid gap-3 sm:grid-cols-2"><JsonField label="Function arguments (JSON array)" value={test.arguments} array onChange={value=>update(index,{arguments:value as JsonValue[]})}/><JsonField label="Expected return value (JSON)" value={test.expectedOutput} onChange={value=>update(index,{expectedOutput:value})}/></div>}
      {examples&&<label className="grid gap-1.5 text-sm">Explanation<input className={field} maxLength={2000} value={test.explanation||""} onChange={event=>update(index,{explanation:event.target.value})}/></label>}
      <Button type="button" size="sm" variant="ghost" className="text-rose-300" onClick={()=>onChange(cases.filter((_,i)=>i!==index))}>Remove {examples?'example':'test'}</Button>
    </fieldset>)}
  </div>;
}
export function FunctionQuestionFields({question,onChange}:{question:DraftQuestion;onChange:(values:Partial<DraftQuestion>)=>void}) {
  const signature=question.functionSignature||{name:'solve',parameters:[],returnType:'json'};
  const change=(next:FunctionSignature)=>{
    const generated=!question.starterCode||question.starterCode===functionStarter(question.language,signature);
    onChange({functionSignature:next,evaluationVersion:'function-v1',...(generated?{starterCode:functionStarter(question.language,next)}:{})});
  };
  return <fieldset className="space-y-3 rounded-lg border border-emerald-400/15 p-4"><legend className="px-2 text-sm text-emerald-300">Function signature</legend><p className="text-xs text-slate-400">Students implement this function and return a value. Automatic evaluation currently supports JavaScript and Python.</p><div className="grid gap-3 sm:grid-cols-2"><label className="grid gap-1.5 text-sm">Function name<input required aria-label="Function name" pattern="[A-Za-z_][A-Za-z0-9_]*" maxLength={64} className={field} value={signature.name} onChange={event=>change({...signature,name:event.target.value})}/></label><label className="grid gap-1.5 text-sm">Return type<select aria-label="Return type" className={field} value={signature.returnType} onChange={event=>change({...signature,returnType:event.target.value as FunctionSignature['returnType']})}>{functionValueTypes.map(type=><option key={type}>{type}</option>)}</select></label></div>
    {signature.parameters.map((parameter,index)=><div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] items-end gap-2"><label className="grid gap-1 text-xs">Parameter {index+1}<input required aria-label={`Parameter ${index+1} name`} className={field} value={parameter.name} onChange={event=>change({...signature,parameters:signature.parameters.map((p,i)=>i===index?{...p,name:event.target.value}:p)})}/></label><label className="grid gap-1 text-xs">Type<select aria-label={`Parameter ${index+1} type`} className={field} value={parameter.type} onChange={event=>change({...signature,parameters:signature.parameters.map((p,i)=>i===index?{...p,type:event.target.value as typeof p.type}:p)})}>{functionValueTypes.map(type=><option key={type}>{type}</option>)}</select></label><Button type="button" variant="ghost" size="sm" onClick={()=>change({...signature,parameters:signature.parameters.filter((_,i)=>i!==index)})}>Remove</Button></div>)}
    <div className="flex flex-wrap gap-2"><Button type="button" size="sm" variant="outline" disabled={signature.parameters.length>=12} onClick={()=>change({...signature,parameters:[...signature.parameters,{name:'arg'+(signature.parameters.length+1),type:'json'}]})}>Add parameter</Button><Button type="button" size="sm" variant="outline" onClick={()=>onChange({starterCode:functionStarter(question.language,signature),functionSignature:signature,evaluationVersion:'function-v1'})}>Generate starter code</Button></div>
  </fieldset>;
}
