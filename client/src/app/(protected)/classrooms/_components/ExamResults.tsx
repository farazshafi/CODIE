"use client";

import { useState } from "react";
import Editor from "@monaco-editor/react";
import { CheckCircle2, ChevronRight, Clock3, FileCode2 } from "lucide-react";
import { ExamQuestion } from "@/apis/classroomExamApi";
import { Evaluation, TestResults } from "./ExamMonitoringShared";

export const editorLanguage = (language?: string) => ({ "C++": "cpp", "C#": "csharp" }[language || ""] || language?.toLowerCase());
export const duration = (ms?: number) => ms === undefined ? "—" : `${Math.floor(ms / 60000)}m ${Math.floor(ms / 1000) % 60}s`;
export const pendingResult = (r: Evaluation) => r.outcome === "Pending evaluation" || r.outcome === "Pending manual review";
export const evaluationLabel = (r: Evaluation) => r.processing==='Error'?'Infrastructure error':r.processing==='Retrying'?'Retrying evaluation':r.outcome==='Pending evaluation'?(r.processing==='Running'?'Running':'Queued'):r.outcome === 'Not attempted' ? 'Unanswered' : r.outcome;
export const submissionTotal = (results: Evaluation[]): number | string => results.some(r => r.submissionCount === undefined && r.outcome !== 'Not attempted') ? '—' : results.reduce((total, r) => total + (r.submissionCount || 0), 0);
export const testCounts = (results: Evaluation[]) => results.reduce((sum, r) => ({
  passed: sum.passed + (r.tests || []).filter(t => t.passed).length + (r.hiddenPassed || 0),
  total: sum.total + (r.tests || []).length + (r.hiddenTotal || 0),
}), { passed: 0, total: 0 });

export function ResultBadge({ outcome }: { outcome: string }) {
  const tone = outcome === "Passed" ? "bg-emerald-400/10 text-emerald-300" : (outcome === "Failed" || outcome.toLowerCase().includes("error")) ? "bg-rose-400/10 text-rose-300" : (outcome.startsWith("Pending") || ["Queued","Running","Retrying evaluation"].includes(outcome)) ? "bg-amber-400/10 text-amber-200" : "bg-white/5 text-slate-400";
  return <span className={`inline-flex rounded-md px-2.5 py-1 text-xs font-medium ${tone}`} title={outcome === "Not attempted" ? "No solution was submitted for this question." : undefined}>{outcome === "Not attempted" ? "Unanswered" : outcome}</span>;
}

export function ResultStats({ results, timeTakenMs }: { results: Evaluation[]; timeTakenMs?: number }) {
  const tests = testCounts(results);
  const items = [["Total questions", results.length], ["Passed", results.filter(r => r.outcome === "Passed").length], ["Failed", results.filter(r => r.outcome === "Failed").length], ["Unanswered", results.filter(r => r.outcome === "Not attempted").length], ["Submissions", submissionTotal(results)], ["Pending review", results.filter(pendingResult).length], ["Tests passed", `${tests.passed}/${tests.total}`], ["Time taken", duration(timeTakenMs)]];
  return <div className="gap-2" style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(110px,1fr))"}}>{items.map(([label, value]) => <div key={label} className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2"><p className="text-xs text-slate-400">{label}</p><p className="mt-1 text-lg font-semibold tabular-nums text-slate-100">{value}</p></div>)}</div>;
}

export function EvaluationDetails({ result, onRetry }: { result?: Evaluation; onRetry?:()=>Promise<void> }) {
  if (!result) return <p className="text-sm text-slate-500">Submit your solution to evaluate it.</p>;
  return <div className="space-y-3">
    <p className="text-xs text-slate-400">Submissions: {result.submissionCount ?? (result.outcome === "Not attempted" ? 0 : "—")}</p>
    {result.outcome === "Not attempted" && <p className="text-sm text-slate-400">No solution was submitted for this question.</p>}
    <div className="flex flex-wrap items-center gap-3"><ResultBadge outcome={result.processing==="Error"?"Infrastructure error":result.processing==="Retrying"?"Retrying evaluation":result.outcome==="Pending evaluation"?(result.processing==="Running"?"Running":"Queued"):result.outcome}/>{result.processing && result.outcome === "Pending evaluation" && <span role="status" className="text-xs text-amber-200">{result.processing === "Running" ? "Evaluating solution…" : result.processing === "Error" ? "Evaluation needs attention" : "Waiting for evaluation…"}</span>}</div>
    {result.outcome === "Pending manual review" && <p role="status" className="text-sm text-amber-200">Awaiting teacher review. This result will update automatically.</p>}
    {result.error && <p role="alert" className="rounded-lg border border-rose-400/20 bg-rose-400/5 p-3 text-sm text-rose-300">{result.error}</p>}
    {result.stale&&<p className="text-xs text-amber-200">This result belongs to an earlier code snapshot. Submit your latest edits for a new evaluation.</p>}
    {result.legacy&&<p className="text-xs text-amber-200">Historical question: previous results are preserved. New submissions require teacher review.</p>}
    {result.error&&onRetry&&<button className="rounded border border-white/15 px-3 py-2 text-xs" onClick={()=>void onRetry()}>Retry evaluation</button>}
    {Boolean(result.tests?.length) && <details className="rounded-lg border border-white/15 bg-black/10"><summary className="cursor-pointer px-3 py-2 text-xs font-medium text-slate-200">Public test results · {result.tests?.filter(test=>test.passed).length}/{result.tests?.length} passed</summary><div className="p-3"><TestResults tests={result.tests || []}/></div></details>}
    {result.hiddenTotal !== undefined && <div className="rounded-lg border border-white/10 p-3 text-xs text-slate-400"><span className="font-medium text-slate-200">Hidden tests: {result.hiddenPassed || 0}/{result.hiddenTotal} passed</span><p className="mt-1">Hidden inputs and expected outputs are private.</p></div>}
    {result.feedback && <div className="rounded-lg border border-emerald-400/15 bg-emerald-400/5 p-4"><h4 className="mb-2 text-xs font-medium text-emerald-300">Teacher feedback</h4><p className="whitespace-pre-wrap break-words text-sm text-slate-200">{result.feedback}</p></div>}
  </div>;
}

export default function ExamResults({ title, questions, results, submittedAt, timeTakenMs, onRetry, selectedIndex, onSelect, answers }: {
  title?: string; questions: ExamQuestion[]; results: Evaluation[]; submittedAt?: string; timeTakenMs?: number; onRetry?: (index?:number) => Promise<void>; selectedIndex?: number; onSelect?: (index: number) => void; answers?: Record<number, string>;
}) {
  const [chosen, choose] = useState(() => Math.max(0, results.findIndex((result, i) => (result.code ?? answers?.[i] ?? "").trim())));
  const index = selectedIndex ?? chosen;
  const select = (value: number) => { choose(value); onSelect?.(value); };
  const [retrying, setRetrying] = useState(false);
  const question = questions[index], result = results[index];
  const code = result?.code ?? answers?.[index] ?? "";
  const pending = results.some(pendingResult);
  return <section className="mx-auto w-full max-w-[1600px] shrink-0 space-y-4" aria-label="Exam results">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="mb-2 flex items-center gap-2 text-xs text-emerald-300"><CheckCircle2 className="size-4"/>Exam completed · Answers submitted</p><h2 className="text-2xl font-semibold tracking-tight">{title || "Exam results"}</h2><p className="mt-2 text-sm text-slate-400">{pending ? "Evaluation in progress. Results update automatically." : "Your final question results and submitted solutions."}</p></div><div className="text-right text-xs text-slate-400"><p className="flex items-center justify-end gap-2"><Clock3 className="size-4"/>{duration(timeTakenMs)}</p>{submittedAt && <p className="mt-2">Submitted {new Date(submittedAt).toLocaleString()}</p>}</div></header>
    <ResultStats results={results} timeTakenMs={timeTakenMs}/>
    <p className="text-xs leading-5 text-slate-400">Unanswered means no solution was submitted. Submissions include new solutions and resubmissions; runs and evaluation retries are excluded.</p>

    <nav aria-label="Question results" className="flex flex-wrap gap-2 pb-1" style={{maxHeight:112,overflowY:"auto"}}>
      {results.map((r, i) => <button key={i} onClick={() => select(i)} aria-current={i === index ? "page" : undefined} className={"flex shrink-0 items-center gap-3 rounded-lg border px-3 py-2 text-left " + (i === index ? "border-emerald-400/40 bg-emerald-400/5" : "border-white/10 bg-white/[0.02]")}>
        <span className="text-sm font-medium">Q{i + 1}</span><ResultBadge outcome={evaluationLabel(r)}/><ChevronRight className="size-3.5 text-slate-500"/>
      </button>)}
    </nav>
    <div data-testid="results-split-layout" className="min-w-0 gap-4" style={{display:'grid',gridTemplateColumns:'repeat(auto-fit, minmax(min(100%, 420px), 1fr))'}}>
      <article className="order-2 min-h-0 min-w-0 space-y-4 overflow-y-auto rounded-xl border border-white/10 bg-[#1c1e22] p-4 md:order-1 md:max-h-[620px] md:p-5">
        <div className="flex items-center justify-between gap-2"><h3 className="text-lg font-semibold">Question {index + 1}</h3><span className="text-xs text-slate-400">{question?.language}</span></div>
        <details open><summary className="cursor-pointer text-xs font-medium text-slate-400">Problem description</summary><p className="mt-3 whitespace-pre-wrap break-words text-sm leading-7 text-slate-300">{question?.instructions}</p></details>
        <EvaluationDetails result={result}/>
        {result?.error && onRetry && <button className="rounded-md border border-white/15 px-3 py-2 text-xs text-slate-200 disabled:opacity-50" disabled={retrying} onClick={async () => { setRetrying(true); try { await onRetry(index); } finally { setRetrying(false); } }}>{retrying ? "Retrying…" : "Retry evaluation"}</button>}
      </article>
      <section aria-label="Submitted solution" className="order-1 flex min-w-0 flex-col self-start overflow-hidden rounded-xl border border-white/10 bg-[#15171b] md:order-2">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-4 py-3"><h3 className="flex items-center gap-2 text-sm font-medium"><FileCode2 className="size-4 text-emerald-300"/>Submitted code</h3><span className="text-xs text-slate-400">{question?.language} · Read only</span></div>
        <div data-testid="submitted-code" className="shrink-0" style={{height:'clamp(300px, 50vh, 560px)',minHeight:300,width:'100%'}}>
          {code.trim() ? <Editor height="100%" theme="vs-dark" language={editorLanguage(question?.language)} value={code} options={{ readOnly: true, domReadOnly: true, occurrencesHighlight: "off", minimap: { enabled: false }, automaticLayout: true, scrollbar: {alwaysConsumeMouseWheel:false}, scrollBeyondLastLine: false, wordWrap: "on", fontSize: 14, padding: { top: 16 } }} loading={<pre className="h-full overflow-auto whitespace-pre-wrap break-words p-4 font-mono text-sm text-slate-300">{code}</pre>}/> : <p className="p-5 text-sm text-slate-500">No code was submitted for this question.</p>}
        </div>
        {code.trim() && <details className="border-t border-white/10 px-4 py-3 text-xs text-slate-400"><summary className="cursor-pointer">View plain text code</summary><pre className="mt-3 overflow-auto whitespace-pre-wrap break-words font-mono text-slate-200" style={{maxHeight:360}}>{code}</pre></details>}
      </section>
    </div>
  </section>;
}
