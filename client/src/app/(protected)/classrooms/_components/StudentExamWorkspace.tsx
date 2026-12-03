"use client";

import ClassroomConfirmation from "./ClassroomConfirmation";
import ExamResizeHandle from "./ExamResizeHandle";
import type { CSSProperties } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import Editor from "@monaco-editor/react";
import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Code2, Loader2, Play, Send, ShieldCheck } from "lucide-react";
import { useSocket } from "@/context/SocketContext";
import API from "@/lib/axiosInstance";
import { Button } from "@/components/ui/button";
import { ExamQuestion, ExamSnapshot, examValue, examInputs } from "@/apis/classroomExamApi";
import { toast } from "sonner";
import { TestResult, Evaluation, base, message, useExamMedia, useExamUpdates, TestResults, ExamTimer, examPrimaryButton } from "./ExamMonitoringShared";
import ExamResults, { editorLanguage, EvaluationDetails, ResultBadge } from "./ExamResults";

type State = { media?: { camera: boolean; screen: boolean }; questions?: ExamQuestion[]; answers?: Record<number, string>; revision: number; submittedAt?: string; endsAt?: string | null; serverTime: string; timeTakenMs?: number; results: Evaluation[]; runs?: Record<number, Run> };
type Run = { id?:string; code: string; tests?: TestResult[]; error?: string; state?:string; updatedAt?:string };

export default function StudentExamWorkspace({ id, userId, snapshot }: { id: string; userId: string; snapshot: ExamSnapshot }) {
  const media = useExamMedia(id);
  const state = useQuery({ queryKey: ["student-exam", id, userId], queryFn: async (): Promise<State> => (await API.get(base(id))).data.data, refetchInterval: 5000, retry: false });
  const [index, select] = useState(0);
  const [answers, setAnswers] = useState<Record<number, string>>({});
  const [runs, setRuns] = useState<Record<number, Run>>({});
  const [running, setRunning] = useState<number | null>(null);
  const [status, setStatus] = useState("Saved");
  const [confirmFinish,setConfirmFinish]=useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [tab, setTab] = useState("Public test cases");
  const [mobilePanel, setMobilePanel] = useState<"problem" | "code">("code");
  const [testsOpen, setTestsOpen] = useState(true);
  const [problemWidth, setProblemWidth] = useState(40);
  const [consoleHeight, setConsoleHeight] = useState(36);
  const [now, setNow] = useState(Date.now);
  const revision = useRef<number | null>(null);
  const pending = useRef(new Map<number, string>());
  const saving = useRef<Promise<void> | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const activeEditor=useRef<{getModel:()=>{uri:{path:string}}|null}|null>(null);
  const storageKey = `codie-exam-draft:${id}:${userId}:${snapshot.startedAt || ""}`;
  const persist = useCallback(() => {
    try { if (pending.current.size) localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(pending.current))); else localStorage.removeItem(storageKey); }
    catch { setStatus("Browser backup unavailable. Keep this page open until saved."); }
  }, [storageKey]);
  useEffect(() => {
    try {
      const recovered = JSON.parse(localStorage.getItem(storageKey) || "{}");
      for (const [key, value] of Object.entries(recovered)) if (/^\d+$/.test(key) && typeof value === "string") pending.current.set(Number(key), value);
      if (pending.current.size) { setAnswers(Object.fromEntries(pending.current)); setStatus("Recovered draft · waiting to save"); }
    } catch { setStatus("Could not restore browser backup"); }
  }, [storageKey]);
  const data = state.data;
  const { socket } = useSocket();
  const live = useRef<{ index: number; code: string } | null>(null);
  const { stop } = media;
  useExamUpdates(id, state.refetch);
  const deadline = data?.serverTime ? (data.endsAt ? state.dataUpdatedAt + Date.parse(data.endsAt) - Date.parse(data.serverTime) : Infinity) : (snapshot.endsAt ? Date.parse(snapshot.endsAt) : Infinity);
  const expired = now >= deadline || snapshot.phase === "ended";
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => { clearInterval(t); clearTimeout(timer.current); }; }, []);
  useEffect(() => { if (data?.submittedAt || expired) stop(); }, [data?.submittedAt, expired, stop]);
  useEffect(() => {
    if (!data || saving.current || data.revision < (revision.current ?? 0)) return;
    revision.current = data.revision;
    for (const i of pending.current.keys()) if (data.submittedAt) pending.current.delete(i);
    if (data.answers) setAnswers({ ...data.answers, ...Object.fromEntries(pending.current) });
    persist();
  }, [data, persist]);
  useEffect(() => {
    const beforeUnload = (event: BeforeUnloadEvent) => { if (pending.current.size) { persist(); event.preventDefault(); } };
    window.addEventListener("beforeunload", beforeUnload);
    return () => window.removeEventListener("beforeunload", beforeUnload);
  }, [persist]);
  useEffect(() => { if (!media.connected || data?.submittedAt) return; const log = () => { void API.post(base(id) + "/visibility", { hidden: document.hidden }).catch(() => undefined); }; document.addEventListener("visibilitychange", log); return () => document.removeEventListener("visibilitychange", log); }, [id, media.connected, data?.submittedAt]);
  const flush = useCallback((): Promise<void> => {
    if (saving.current) return saving.current;
    saving.current = (async () => {
      while (pending.current.size) {
        const [i, code] = pending.current.entries().next().value!;
        try {
          const r = await API.put(base(id) + "/answer", { index: i, code, revision: revision.current });
          revision.current = r.data.data;
          if (pending.current.get(i) === code) pending.current.delete(i);
          persist();
        } catch (error) {
          if ((error as { response?: { status?: number } }).response?.status === 409) {
            const fresh: State = (await API.get(base(id))).data.data;
            revision.current = fresh.revision;
            if (fresh.submittedAt) { pending.current.delete(i); persist(); }
          }
          throw error;
        }
      }
      setStatus("Saved");
    })().finally(() => { saving.current = null; });
    return saving.current;
  }, [id, persist]);
  useEffect(() => {
    if (media.connected && data?.questions && !data.submittedAt && !expired && pending.current.size && !saving.current) void flush().catch(e => setStatus("Draft kept on this device · " + message(e)));
  }, [state.dataUpdatedAt, media.connected, data, expired, flush]);
  useEffect(() => { live.current = data?.questions ? { index, code: answers[index] ?? data.questions[index]?.starterCode ?? "" } : null; }, [answers, index, data]);
  useEffect(() => {
    if (!socket || !media.connected || expired || data?.submittedAt) return;
    let previous = "";
    const emit = () => {
      if (!socket.connected || !live.current) return;
      const value = JSON.stringify(live.current);
      if (value === previous) return;
      previous = value;
      socket.emit("exam:live", { classroomId: id, ...live.current });
    };
    const reconnect=()=>{previous="";emit();};
    const interval = setInterval(emit, 250); socket.on("connect", reconnect);
    return () => { clearInterval(interval); socket.off("connect", reconnect); };
  }, [socket, id, media.connected, expired, data?.submittedAt]);
  const change = (code: string) => {
    setAnswers(a => ({ ...a, [index]: code })); pending.current.set(index, code); persist(); setStatus("Saving…");
    if (!timer.current) timer.current = setTimeout(() => { timer.current = undefined; void flush().catch(e => setStatus("Draft kept on this device · " + message(e))); }, 350);
  };
  const saveAll = async () => { clearTimeout(timer.current); timer.current = undefined; while (pending.current.size || saving.current) await flush(); };
  if (data?.submittedAt) return <ExamResults answers={data.answers} title={snapshot.exam?.title} questions={data.questions || []} results={data.results} submittedAt={data.submittedAt} timeTakenMs={data.timeTakenMs} onRetry={async (retryIndex) => { try { await API.post(base(id) + "/retry", {index:retryIndex}); await state.refetch(); } catch (e) { toast.error(message(e)); } }}/>;
  if (expired) return <div role="status" className="rounded-xl border border-white/10 p-8"><h2 className="text-xl font-semibold">Exam finished</h2><p className="mt-3 text-sm text-slate-400">Finalizing saved answers and preparing your results…</p>{state.isError && <Button variant="outline" className="mt-4" onClick={() => void state.refetch()}>Retry loading results</Button>}</div>;
  if (!media.connected || !data?.questions || state.isError) return <section className="mx-auto max-w-xl space-y-5 rounded-2xl border border-white/10 bg-[#1c1e22] p-6 sm:p-8"><ShieldCheck className="size-8 text-emerald-300"/><h2 className="text-2xl font-semibold">{snapshot.exam?.title || "Exam workspace"}</h2><ExamTimer endsAt={data?.endsAt ?? snapshot.endsAt} serverTime={data?.serverTime || snapshot.serverTime}/><p className="text-sm leading-7 text-slate-400">Share your camera and screen to enter the exam. Your teacher can view both feeds and saved code. Tab visibility changes are logged. Media is never recorded.</p><Button className={examPrimaryButton} disabled={media.busy} onClick={() => void media.connect()}>{media.busy ? "Connecting…" : media.connected ? "Reconnect camera and screen" : "Share screen and camera"}</Button>{state.isError && <p role="alert" className="text-sm text-rose-300">{message(state.error)} <button className="underline" onClick={() => void state.refetch()}>Retry</button></p>}<p role="status" className="text-xs text-slate-500">{media.connected && data?.media && (!data.media.camera || !data.media.screen) ? "Required media interrupted. Editing is paused until both feeds resume." : status}</p></section>;
  const question = data.questions[index];
  if (!question) return <p role="status">Loading question…</p>;
  const code = answers[index] ?? question.starterCode;
  const evaluation = data.results[index] ? {...data.results[index],stale:data.results[index].code!==undefined&&data.results[index].code!==code} : undefined;
  const persistedRun=data.runs?.[index];
    const localRun=runs[index];
    const run=localRun && (!persistedRun || (localRun.updatedAt||'') > (persistedRun.updatedAt||'')) ? localRun : persistedRun;
  const publicEvaluation=evaluation?.submissionId&&evaluation.submittedAt&&(!run||Date.parse(evaluation.submittedAt)>Date.parse(run.updatedAt||''))?evaluation:undefined;
  const publicTests=publicEvaluation?.tests||run?.tests||[];
  const locked = false;
  const busy = submitting || running !== null;
  const submitted = data.results.filter(r => r.submissionId && r.outcome!=="Not attempted").length;

  const runCode = async () => {
    const i = index, source = code;
    setRunning(i); setTab("Execution results"); setTestsOpen(true);setRuns(previous=>({...previous,[i]:{code:source,state:"running",tests:[],updatedAt:new Date().toISOString()}}));
    try {
      await saveAll();
      const response = await API.post(base(id) + "/run", { index: i, code: source });
      setRuns(previous => ({ ...previous, [i]: response.data.data }));await state.refetch();
    } catch (error) {
      setRuns(previous => ({ ...previous, [i]: { code: source, state:'infrastructure-error', error: message(error), updatedAt:new Date().toISOString() } }));
    } finally { setRunning(null); }
  };
  const submitSolution = async () => {
    setSubmitting(true); setTab("Evaluation"); setTestsOpen(true);
    try { await saveAll(); await API.post(base(id) + "/question/submit", { index }); }
    catch (error) { toast.error(message(error)); }
    finally { await state.refetch(); setSubmitting(false); }
  };
  const finishExam = async () => {
    if(busy)return;
    setSubmitting(true);
    try { await saveAll(); await API.post(base(id) + "/submit"); setConfirmFinish(false); stop(); await state.refetch(); }
    catch (error) { toast.error(message(error)); await state.refetch(); }
    finally { setSubmitting(false); }
  };

  return <section className="mx-auto flex h-full min-h-[420px] w-full max-w-[1800px] flex-col overflow-hidden rounded-xl border border-white/10 bg-[#1c1e22]" aria-label="Student exam workspace">
    <ClassroomConfirmation open={confirmFinish} onClose={()=>setConfirmFinish(false)} onConfirm={()=>void finishExam()} pending={submitting} pendingLabel="Submitting answers..." title="Finish your exam?" description="Your latest answers will be saved and submitted. You will not be able to edit them after finishing. Your results will appear as evaluation completes." confirmLabel="Finish and submit" cancelLabel="Continue exam"/>
    <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
      <div className="min-w-0">
        <p className="mb-1 flex items-center gap-2 text-xs text-emerald-300"><Code2 className="size-4"/>Exam workspace</p>
        <h2 className="text-base font-semibold">{snapshot.exam?.title}</h2>
        <p className="mt-1 text-xs text-slate-500">{submitted}/{data.questions.length} solutions submitted</p>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="rounded-lg border border-white/10 px-3 py-2 text-sm text-emerald-300"><ExamTimer endsAt={data.endsAt ?? snapshot.endsAt} serverTime={data.serverTime}/></div>
        <Button disabled={busy} variant="outline" onClick={() => setConfirmFinish(true)}>Finish Exam</Button>
      </div>
    </header>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-2">
      <nav aria-label="Exam questions" className="flex flex-wrap gap-1.5">
        {data.questions.map((_, i) => <button key={i} onClick={() => select(i)} aria-current={i === index ? "page" : undefined} className={"rounded-md px-3 py-1.5 text-xs " + (i === index ? "bg-emerald-400 text-slate-950" : data.results[i]?.submittedAt ? "bg-emerald-400/10 text-emerald-300" : "bg-white/5 text-slate-400")}>Q{i + 1}</button>)}
      </nav>
      <p role="status" className={"max-w-full break-words text-xs " + (status === "Saved" ? "text-slate-500" : "text-amber-200")}>{status}</p>
    </div>
    <nav aria-label="Workspace view" className="flex shrink-0 border-b border-white/10 md:hidden">
      {(["problem", "code"] as const).map(panel => <button key={panel} onClick={() => setMobilePanel(panel)} aria-pressed={mobilePanel === panel} className={"flex-1 border-b-2 px-4 py-2.5 text-sm font-medium " + (mobilePanel === panel ? "border-emerald-400 text-emerald-300" : "border-transparent text-slate-400")}>{panel === "problem" ? "Problem" : "Code"}</button>)}
    </nav>
    <div data-testid="exam-split-layout" style={{"--problem-width":problemWidth+"%","--console-height":consoleHeight+"%"} as CSSProperties} className="grid min-h-0 min-w-0 flex-1 grid-cols-1 md:grid-cols-[minmax(0,var(--problem-width))_10px_minmax(0,1fr)]">
      <article data-testid="exam-problem-pane" className={(mobilePanel === "problem" ? "block" : "hidden") + " min-h-0 min-w-0 space-y-6 overflow-y-auto overscroll-contain p-5 md:block md:border-r md:border-white/10 lg:p-6"}>
        <div>
          <div className="mb-3 flex flex-wrap items-center gap-3"><h3 className="text-xl font-semibold">Question {index + 1}</h3><ResultBadge outcome={evaluation?.stale?"Draft · not submitted":evaluation?.outcome || "Not attempted"}/></div>
          <span className="text-xs text-slate-500">{question.language} · {question.evaluation === "manual" ? "Teacher review" : question.evaluation === "combined" ? "Tests and teacher review" : "Automatic evaluation"}</span>
        </div>
        <div><h4 className="mb-3 text-sm font-medium text-slate-200">Problem description</h4><p className="whitespace-pre-wrap break-words text-sm leading-7 text-slate-300">{question.instructions}</p></div>
        <div className="space-y-3">
          <h4 className="text-sm font-medium">Problem examples</h4>
          {!question.examples.length && <p className="text-xs text-slate-500">No examples provided.</p>}
          {question.examples.map((example, i) => <section key={i} className="space-y-3 rounded-lg border border-white/10 bg-black/10 p-4 text-xs">
            <p className="font-medium text-slate-300">Example {i + 1}</p>
            {[[example.arguments?"Input":"Input (historical)", example.arguments?examInputs(example.arguments):example.input], ["Expected return", examValue(example.expectedOutput)]].map(([label, value]) => <div key={label}><p className="mb-1 text-slate-500">{label}</p><pre className="overflow-auto whitespace-pre-wrap break-words font-mono text-slate-200">{value || "(empty)"}</pre></div>)}
            {example.explanation && <p className="whitespace-pre-wrap break-words leading-6 text-slate-400">{example.explanation}</p>}
          </section>)}
        </div>
        <div className="flex gap-2"><Button size="sm" variant="outline" disabled={!index} onClick={() => select(index - 1)}><ChevronLeft className="size-4"/>Previous</Button><Button size="sm" variant="outline" disabled={index === data.questions.length - 1} onClick={() => select(index + 1)}>Next<ChevronRight className="size-4"/></Button></div>
      </article>
      <ExamResizeHandle axis="horizontal" label="Resize problem and code panels" value={problemWidth} min={20} max={65} onChange={setProblemWidth} className="hidden md:flex"/>
      <div data-testid="exam-code-pane" className={(mobilePanel === "code" ? "flex" : "hidden") + " min-h-0 min-w-0 flex-col md:flex"}>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
          <div><p className="text-xs font-medium text-slate-200">{locked ? "Submitted · Read only" : "Solution editor"}</p><p className="mt-1 text-[11px] text-slate-500">{question.language}</p></div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy || locked || !question.publicTests.length || question.evaluationVersion!=="function-v1"} onClick={() => void runCode()}>{running === index ? <Loader2 className="size-3.5 animate-spin"/> : <Play className="size-3.5"/>}{running === index ? "Running…" : "Run Code"}</Button>
            <Button className={examPrimaryButton} size="sm" disabled={busy || locked} onClick={() => void submitSolution()}><Send className="size-3.5"/>{submitting ? "Submitting…" : evaluation?.submissionId ? "Resubmit Solution" : "Submit Solution"}</Button>
          </div>
        </div>
        <div data-testid="exam-editor" className="relative min-h-[80px] min-w-0 flex-1">
          <Editor height="100%" theme="vs-dark" path={id + "/" + userId + "/" + index} language={editorLanguage(question.language)} value={code} options={{ readOnly: busy || locked, occurrencesHighlight: "off", minimap: { enabled: false }, fontSize: 14, padding: { top: 18 }, scrollBeyondLastLine: false, automaticLayout: true }} onMount={editor=>{activeEditor.current=editor;}} onChange={v => { if(activeEditor.current?.getModel()?.uri.path.endsWith(id + "/" + userId + "/" + index)) change(v ?? ""); }} loading={<p className="p-5 text-sm text-slate-500">Loading code editor…</p>}/>
        </div>
        {testsOpen && <ExamResizeHandle axis="vertical" label="Resize editor and test console" value={consoleHeight} min={15} max={70} onChange={setConsoleHeight} className="flex h-2.5"/>}
        <section aria-label="Test console" style={testsOpen ? {height:"var(--console-height)",maxHeight:"calc(100% - 150px)"} : undefined} className={"flex min-h-0 shrink-0 flex-col border-t border-white/10 " + (testsOpen ? "min-h-[90px]" : "")}>
          <div className="flex min-w-0 shrink-0 items-center border-b border-white/10">
            <nav aria-label="Test panels" className="flex min-w-0 flex-1 overflow-x-auto">
              {["Public test cases", "Execution results", "Evaluation"].map(label => <button key={label} onClick={() => { setTab(label); setTestsOpen(true); }} aria-pressed={tab === label} className={"shrink-0 border-b-2 px-3 py-2.5 text-xs " + (tab === label ? "border-emerald-400 text-emerald-300" : "border-transparent text-slate-500")}>{label}</button>)}
            </nav>
            <button aria-label={testsOpen ? "Collapse test console" : "Expand test console"} aria-expanded={testsOpen} onClick={() => setTestsOpen(open => !open)} className="shrink-0 rounded-md p-2 text-slate-400 hover:bg-white/5 hover:text-white">{testsOpen ? <ChevronDown className="size-4"/> : <ChevronUp className="size-4"/>}</button>
          </div>
          {testsOpen && <div className="min-h-0 flex-1 space-y-3 overflow-auto overscroll-contain p-3" aria-live="polite">
            {tab === "Public test cases" && <><p className="text-xs text-slate-500">Implement the required function. Arguments are passed automatically.</p>{!question.publicTests.length?<p className="text-sm text-slate-400">No public tests. Submit for teacher review.</p>:<TestResults cases={question.publicTests} tests={publicTests} running={publicEvaluation?.processing==="Running"||running===index||run?.state==='running'}/>}</>}
            {tab === "Execution results" && <>
              {(running===index||run?.state==='running')&&<p role="status" className="text-xs text-amber-200">Running public test cases…</p>}
              {run?.code!==undefined&&run.code!==code&&<p className="text-xs text-amber-200">Code changed since this run. Run again for the latest solution.</p>}
              {run?.error&&<p role="alert" className="text-sm text-rose-300">{run.error}</p>}
              {run?<TestResults cases={question.publicTests} tests={run.tests||[]} running={running===index||run.state==='running'}/>:<p className="text-sm text-slate-500">Run Code to see returned values, errors, and duration.</p>}
            </>}
            {tab === "Evaluation" && <EvaluationDetails result={evaluation} onRetry={async()=>{try{await API.post(base(id)+"/retry",{index});await state.refetch();}catch(error){toast.error(message(error));}}}/>}
          </div>}
        </section>
      </div>
    </div>
  </section>;
}
