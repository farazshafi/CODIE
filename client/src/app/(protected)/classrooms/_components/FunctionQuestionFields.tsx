"use client";
import { useEffect, useRef, useState } from "react";
import { DraftQuestion, ExamCase, FunctionSignature, JsonValue, examValue, functionStarter, functionValueTypes } from "@/apis/classroomExamApi";
import { Button } from "@/components/ui/button";
const field="w-full rounded-md border border-white/15 bg-[#191b1e] px-3 py-2 text-sm";

type ValueType = FunctionSignature['returnType'];
const defaultValue = (type: ValueType): JsonValue => ({ number: 0, string: '', boolean: false, array: [], object: {}, null: null, json: null })[type];
const hints: Record<ValueType, string> = { number: 'Enter a number, e.g. 5.', string: 'Enter text without surrounding quotes.', boolean: 'Enter true or false.', array: 'Enter an array directly, e.g. [1, 2, 3].', object: 'Enter an object, e.g. {"name":"Sam"}.', null: 'Enter null.', json: 'Enter a value: 5, "hello", [1, 2], or {"key":1}.' };
function JsonField({label,value,type='json',onChange}:{label:string;value:JsonValue;type?:ValueType;onChange:(value:JsonValue)=>void}) {
  const display = (v: JsonValue) => type === 'string' && typeof v === 'string' ? v : examValue(v);
  const [raw,setRaw]=useState(()=>display(value));
  const input=useRef<HTMLTextAreaElement>(null);
  const [error,setError]=useState('');
  useEffect(()=>{
    try { if(JSON.stringify(type === 'string' ? raw : JSON.parse(raw))===JSON.stringify(value)) return; } catch { /* replaced case */ }
    setRaw(display(value)); input.current?.setCustomValidity(''); setError('');
    // Preserve the user's formatting while editing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[value,type]);
  return <label className="grid min-w-0 gap-1.5 text-sm">{label}<textarea ref={input} aria-label={label} aria-invalid={Boolean(error)} spellCheck={false} rows={3} maxLength={16000} className={field+" font-mono"} value={raw} onChange={event=>{
    const text=event.target.value;setRaw(text);
    try {
      const parsed = type === 'string' ? text : JSON.parse(text);
      const matches = type === 'json' || (type === 'null' ? parsed === null : type === 'array' ? Array.isArray(parsed) : type === 'object' ? parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) : typeof parsed === type);
      if (!matches) throw Error('Expected '+type+'. '+hints[type]);
      event.target.setCustomValidity('');setError('');onChange(parsed);
    } catch {const message='Invalid value. '+hints[type];event.target.setCustomValidity(message);setError(message);}
  }}/><span className={"text-xs "+(error?'text-rose-300':'text-slate-400')}>{error||hints[type]}</span></label>;
}
export function CaseEditor({title,cases,signature,examples=false,onChange}:{title:string;cases:ExamCase[];signature?:FunctionSignature;examples?:boolean;onChange:(cases:ExamCase[])=>void}) {
  const update=(index:number,values:Partial<ExamCase>)=>onChange(cases.map((item,i)=>i===index?{...item,...values}:item));
  return <div className="space-y-3 border-t border-white/10 pt-4"><div className="flex items-center justify-between"><h4 className="text-sm font-medium">{title}</h4><Button type="button" size="sm" variant="outline" disabled={cases.length>=(examples?10:20)} onClick={()=>onChange([...cases,{arguments:signature?.parameters.map(p=>defaultValue(p.type))||[],expectedOutput:defaultValue(signature?.returnType||'json')}])}>{examples?'Add example':'Add test'}</Button></div>
    {cases.map((test,index)=><fieldset key={index} className="space-y-3 rounded-lg border border-white/10 p-3"><legend className="px-1 text-xs text-slate-400">{examples?'Example':'Test'} {index+1}</legend>
      {test.arguments===undefined?<p className="text-sm text-amber-200">Legacy case: {test.input}. Replace it with a function test before publishing automatic evaluation.</p>:<div className="grid gap-3 sm:grid-cols-2"><div className="space-y-3">{signature ? signature.parameters.length ? signature.parameters.map((parameter,i)=><JsonField key={i} label={parameter.name+' ('+parameter.type+')'} type={parameter.type} value={test.arguments?.[i]??defaultValue(parameter.type)} onChange={value=>{const args=signature.parameters.map((p,n)=>test.arguments?.[n]??defaultValue(p.type));args[i]=value;update(index,{arguments:args});}}/>):<p className="text-xs text-slate-400">This function takes no inputs.</p>:<JsonField label="Inputs" type="array" value={test.arguments} onChange={value=>update(index,{arguments:value as JsonValue[]})}/>}</div><JsonField label="Expected result" type={signature?.returnType} value={test.expectedOutput} onChange={value=>update(index,{expectedOutput:value})}/></div>}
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
