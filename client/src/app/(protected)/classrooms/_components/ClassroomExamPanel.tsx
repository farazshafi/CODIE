"use client";

import ClassroomConfirmation from "./ClassroomConfirmation";
import { CaseEditor, FunctionQuestionFields } from "./FunctionQuestionFields";
import { ExamMonitor, StudentExam } from "./ExamWorkspace";
import { examPrimaryButton } from "./ExamMonitoringShared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FormEvent, useEffect, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  discardClassroomExamApi, DraftQuestion, ExamDraft, ExamLanguage, ExamSnapshot, examLanguages, functionLanguages, functionStarter, examValue, examInputs,
  generateClassroomQuestionsApi, getClassroomExamApi, saveClassroomExamApi, startClassroomExamApi,
} from "@/apis/classroomExamApi";

const field = "w-full rounded-md border border-white/15 bg-[#191b1e] px-3 py-2 text-sm";
const label = "grid min-w-0 gap-1.5 text-sm";
const newQuestion = (language: ExamLanguage): DraftQuestion => ({ instructions: "", language, starterCode: "", evaluation: "manual", examples: [], publicTests: [], hiddenTests: [] });

export const classroomExamQueryKey = (id: string) => ["classroom-exam", id] as const;

export const examError = (error: unknown, fallback: string) => {
  const data = (error as { response?: { data?: { message?: string; errors?: { message?: string }[] } } }).response?.data;
  return data?.errors?.[0]?.message || data?.message || fallback;
};

function LanguageSelect({ value, onChange, functionOnly=false }: { value: ExamLanguage; onChange: (value: ExamLanguage) => void; functionOnly?:boolean }) {
  return <select aria-label="Language" className={field} value={value} onChange={(event) => onChange(event.target.value as ExamLanguage)}>
    {examLanguages.map((language) => <option disabled={functionOnly&&!functionLanguages.includes(language as typeof functionLanguages[number])} key={language}>{language}{functionOnly&&!functionLanguages.includes(language as typeof functionLanguages[number])?" (manual only)":""}</option>)}
  </select>;
}

function ExamComposer({ id, initial, language, onChange }: { id: string; initial: ExamDraft; language: ExamLanguage; onChange: () => void }) {
  const [confirmation,setConfirmation]=useState<"start"|"discard"|null>(null);
  const [draft, setDraft] = useState(initial);
  const [prompt, setPrompt] = useState("");
  const [count, setCount] = useState(1);
  const [generationLanguage, setGenerationLanguage] = useState<ExamLanguage>(functionLanguages.includes(language as typeof functionLanguages[number])?language:"JavaScript");
  const [showAI, setShowAI] = useState(false);
  const updateQuestion = (index: number, changes: Partial<DraftQuestion>) => setDraft((current) => ({ ...current, questions: current.questions.map((question, position) => position === index ? { ...question, ...changes } : question) }));
  const save = useMutation({
    mutationFn: () => saveClassroomExamApi(id, draft),
    onSuccess: (saved) => { setDraft(saved); toast.success("Exam draft saved"); },
    onError: (error) => toast.error(examError(error, "Could not save the exam")),
  });
  const start = useMutation({
    mutationFn: () => startClassroomExamApi(id, draft),
    onSuccess: () => {setConfirmation(null);onChange();},
    onError: (error) => toast.error(examError(error, "Could not start the exam")),
  });
  const discard = useMutation({
    mutationFn: () => discardClassroomExamApi(id, draft.revision),
    onSuccess: () => {setConfirmation(null);onChange();},
    onError: (error) => toast.error(examError(error, "Could not cancel exam preparation")),
  });
  const generate = useMutation({
    mutationFn: () => generateClassroomQuestionsApi(id, { prompt, language: generationLanguage, count }),
    onSuccess: (questions) => {
      setDraft((current) => ({ ...current, questions: [...current.questions, ...questions] }));
      setShowAI(false);
      toast.info("Review the generated questions and test cases before starting.");
    },
    onError: (error) => toast.error(examError(error, "Could not generate questions")),
  });
  const busy = save.isPending || start.isPending || discard.isPending || generate.isPending;

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const startExam = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "start";
    if (!startExam) { save.mutate(); return; }
    setConfirmation("start");
  };

  return <form onSubmit={submit} className="mx-auto w-full max-w-4xl space-y-5">
    <ClassroomConfirmation open={confirmation!==null} onClose={()=>setConfirmation(null)} onConfirm={()=>{if(!busy){if(confirmation==="start")start.mutate();else if(confirmation==="discard")discard.mutate();}}} title={confirmation==="start"?"Start this exam?":"Discard exam preparation?"} description={confirmation==="start"?"Publish these questions and begin the exam for all students. Teaching and practice will stay closed for this classroom once the exam starts.":"The prepared exam questions will be discarded and the classroom will reopen. This cannot be undone."} confirmLabel={confirmation==="start"?"Start exam":"Discard preparation"} cancelLabel={confirmation==="start"?"Keep preparing":"Keep preparation"} pending={start.isPending||discard.isPending} pendingLabel={confirmation==="start"?"Starting exam...":"Discarding..."} destructive={confirmation==="discard"}/>
    <header>
      <h2 className="text-xl font-semibold">Prepare exam</h2>
      <p className="mt-1 text-sm text-gray-400">Students can continue learning, practicing, and chatting until you start the exam.</p>
    </header>
    <fieldset disabled={busy} className="min-w-0 space-y-4">
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <label className={label}>Exam title<Input required maxLength={120} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></label>
        <label className={label}>Duration in minutes<Input type="number" min={1} max={1440} placeholder="Untimed" value={draft.durationMinutes ?? ""} onChange={(event) => setDraft({ ...draft, durationMinutes: event.target.value ? Number(event.target.value) : null })} /></label>
      </div>
      <label className={label}>Description<textarea aria-label="Description" rows={3} maxLength={4000} className={field} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Questions ({draft.questions.length})</h3>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" disabled={draft.questions.length >= 30} onClick={() => setDraft({ ...draft, questions: [...draft.questions, newQuestion(language)] })}>Add question</Button>
          <Button type="button" variant="outline" size="sm" aria-expanded={showAI} disabled={draft.questions.length >= 30} onClick={() => setShowAI(!showAI)}>Draft with AI</Button>
        </div>
      </div>
      {showAI && <div className="space-y-3 rounded-lg border border-white/15 p-4">
        <label className={label}>Topic and difficulty<textarea rows={3} maxLength={2000} className={field} placeholder="For example, beginner array and string problems" value={prompt} onChange={(event) => setPrompt(event.target.value)} /></label>
        <div className="flex flex-wrap items-end gap-3">
          <label className={label}>Language<LanguageSelect functionOnly value={generationLanguage} onChange={setGenerationLanguage} /></label>
          <label className={`${label} w-24`}>Questions<select className={field} value={count} onChange={(event) => setCount(Number(event.target.value))}>{[1, 2, 3, 4, 5].map((n) => <option key={n}>{n}</option>)}</select></label>
          <Button type="button" disabled={!prompt.trim() || draft.questions.length + count > 30} onClick={() => generate.mutate()}>{generate.isPending ? "Generating…" : "Generate draft"}</Button>
        </div>
      </div>}
      {draft.questions.map((question, index) => <section key={index} className="space-y-4 rounded-lg border border-white/15 bg-white/[0.02] p-4">
        <div className="flex items-center justify-between gap-2"><h4 className="font-medium">Question {index + 1}</h4><Button type="button" size="sm" variant="ghost" className="text-red-300" onClick={() => setDraft({ ...draft, questions: draft.questions.filter((_, position) => position !== index) })}>Remove question</Button></div>
        <label className={label}>Instructions<textarea aria-label="Instructions" required rows={4} maxLength={8000} className={field} value={question.instructions} onChange={(event) => updateQuestion(index, { instructions: event.target.value })} /></label>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className={label}>Language<LanguageSelect functionOnly={question.evaluation!=="manual"} value={question.language} onChange={(value) => updateQuestion(index, { language: value, ...(question.functionSignature?{starterCode:functionStarter(value,question.functionSignature)}:{}) })} /></label>
          <label className={label}>Evaluation method<select aria-label="Evaluation method" className={field} value={question.evaluation} onChange={(event) => { const evaluation=event.target.value as DraftQuestion['evaluation'];const functionSignature=question.functionSignature||{name:'solve',parameters:[],returnType:'json' as const};const language=functionLanguages.includes(question.language as typeof functionLanguages[number])?question.language:'JavaScript';updateQuestion(index,{evaluation,...(evaluation!=='manual'?{language,functionSignature,evaluationVersion:'function-v1',starterCode:question.starterCode||functionStarter(language,functionSignature)}:{})}); }}><option value="manual">Manual review</option><option value="test-cases">Automatic tests</option><option value="combined">Tests and teacher review</option></select></label>
        </div>
        {question.evaluation!=="manual"&&<FunctionQuestionFields question={question} onChange={values=>updateQuestion(index,values)}/>}
        <label className={label}>Starter code<textarea aria-label="Starter code" rows={4} maxLength={12000} spellCheck={false} className={`${field} font-mono`} value={question.starterCode} onChange={(event) => updateQuestion(index, { starterCode: event.target.value })} /></label>
        <CaseEditor signature={question.functionSignature} title="Examples" examples cases={question.examples} onChange={(examples) => updateQuestion(index, { examples })} />
        <CaseEditor signature={question.functionSignature} title="Public test cases" cases={question.publicTests} onChange={(publicTests) => updateQuestion(index, { publicTests })} />
        <CaseEditor signature={question.functionSignature} title="Hidden test cases" cases={question.hiddenTests} onChange={(hiddenTests) => updateQuestion(index, { hiddenTests })} />
      </section>)}
    </fieldset>
    <footer className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 bg-[#17191c] py-3">
      <Button type="button" variant="ghost" disabled={busy} onClick={() => { setConfirmation("discard"); }}>Cancel preparation</Button>
      <div className="flex gap-2">
        <Button type="submit" variant="outline" disabled={busy}>{save.isPending ? "Saving…" : "Save draft"}</Button>
        <Button className={examPrimaryButton} type="submit" value="start" disabled={busy || !draft.questions.length}>{start.isPending ? "Starting…" : "Start exam"}</Button>
      </div>
    </footer>
  </form>;
}

function PublishedExam({ snapshot, receivedAt }: { snapshot: ExamSnapshot; receivedAt: number }) {
  const { exam, endsAt, phase, serverTime } = snapshot;
  const deadline = endsAt ? Date.parse(endsAt) - Date.parse(serverTime) + receivedAt : undefined;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!deadline || phase === "ended") return;
    const interval = window.setInterval(() => {
      const current = Date.now();
      setNow(current);
      if (current >= deadline) window.clearInterval(interval);
    }, 1000);
    return () => window.clearInterval(interval);
  }, [deadline, phase]);
  const seconds = deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : undefined;
  const ended = phase === "ended" || seconds === 0;
  if (!exam) return <p role="status">{ended ? "The classroom has ended." : "The teacher is preparing the exam."}</p>;
  return <article className="mx-auto w-full max-w-4xl space-y-5">
    <header className="space-y-2">
      <p className="text-sm text-gray-400">{ended ? "Exam ended" : "Exam in progress"}</p>
      <h2 className="text-2xl font-semibold">{exam.title}</h2>
      {exam.description && <p className="whitespace-pre-wrap break-words text-gray-300">{exam.description}</p>}
      {!ended && seconds !== undefined && <p className="font-mono text-sm tabular-nums" aria-label="Time remaining">{Math.floor(seconds / 60)}m {seconds % 60}s remaining</p>}
    </header>
    {exam.questions.map((question, index) => <section key={index} className="space-y-3 rounded-lg border border-white/15 p-4">
      <h3 className="font-semibold">Question {index + 1}</h3>
      <p className="text-xs text-gray-400">{question.language} · {question.evaluation === "manual" ? "Manual review" : "Test cases"}</p>
      <p className="whitespace-pre-wrap break-words">{question.instructions}</p>
      {question.starterCode && <div><h4 className="mb-1 text-sm">Starter code</h4><pre className="overflow-x-auto rounded bg-black/20 p-3 text-sm">{question.starterCode}</pre></div>}
      {(["examples", "publicTests", "hiddenTests"] as const).map((group) => {
        const cases = group === "hiddenTests" ? (question as Partial<DraftQuestion>).hiddenTests : question[group];
        if (!cases?.length) return null;
        return <div key={group} className="space-y-2">
          <h4 className="text-sm font-medium">{{ examples: "Examples", publicTests: "Public test cases", hiddenTests: "Hidden test cases" }[group]}</h4>
          {cases.map((item, position) => <div key={position} className="space-y-2 rounded bg-black/20 p-3 text-sm">
            <div className="grid gap-2 sm:grid-cols-2"><div className="min-w-0">Input<pre className="overflow-x-auto text-gray-300">{item.arguments?examInputs(item.arguments):item.input}</pre></div><div className="min-w-0">Expected output<pre className="overflow-x-auto text-gray-300">{examValue(item.expectedOutput)}</pre></div></div>
            {item.explanation && <p className="whitespace-pre-wrap break-words">{item.explanation}</p>}
          </div>)}
        </div>;
      })}
    </section>)}
  </article>;
}

export default function ClassroomExamPanel({ id, userId, language, onChange }: { id: string; userId?: string; language: string; onChange: () => void }) {
  const queryClient = useQueryClient();
  const queryKey = [...classroomExamQueryKey(id), userId];
  const { data, dataUpdatedAt, isError, refetch } = useQuery({ queryKey, queryFn: () => getClassroomExamApi(id), enabled: Boolean(userId), staleTime: 0, refetchOnMount: "always", refetchOnWindowFocus: false });
  if (isError) return <div role="alert" className="space-y-2"><p>Could not load the exam.</p><Button variant="outline" onClick={() => void refetch()}>Retry</Button></div>;
  if (data === undefined) return <p role="status">Loading exam…</p>;
  if (data === null) return <p role="status">No exam was conducted in this classroom.</p>;
  if (data.phase === "preparing" && data.exam && "revision" in data.exam) {
    return <ExamComposer id={id} initial={data.exam} language={examLanguages.find((item) => item === language) || "JavaScript"} onChange={() => {
      void queryClient.invalidateQueries({ queryKey });
      onChange();
    }} />;
  }
  if (data.startedAt && data.exam) return "revision" in data.exam ? <ExamMonitor id={id} snapshot={data}/> : <StudentExam id={id} userId={userId!} snapshot={data}/>;
  return <PublishedExam snapshot={data} receivedAt={dataUpdatedAt} />;
}
