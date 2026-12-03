"use client";
import ClassroomConfirmation from "./ClassroomConfirmation";
import { FormEvent, useEffect, useMemo, useState } from "react";
import Editor from "@monaco-editor/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowUpRight, Camera, CheckCircle2, ClipboardCheck, Clock3, Expand, Loader2, Monitor, Search, Users, Wifi, WifiOff, XCircle } from "lucide-react";
import { toast } from "sonner";
import { useSocket } from "@/context/SocketContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import API from "@/lib/axiosInstance";
import { ExamQuestion, ExamSnapshot, examInputs, examValue } from "@/apis/classroomExamApi";
import { Evaluation, ExamTimer, Feed, TestResults, useExamMedia } from "./ExamMonitoringShared";
import ExamReport from "./ExamReport";
import { evaluationLabel } from "./ExamResults";
type Media = {
    camera: boolean;
    screen: boolean;
};
export type Student = {
    userId: string;
    name: string;
    email?: string;
    avatarUrl?: string;
    isOnline: boolean;
    media: Media;
    mediaEvents: {
        at: string;
        camera: boolean;
        screen: boolean;
    }[];
    submittedAt?: string;
    timeTakenMs?: number;
    answers: Record<number, string>;
    results: Evaluation[];
    visibility: {
        at: string;
        hidden: boolean;
    }[];
    currentQuestion?: number;
    liveUpdatedAt?: string;
    execution?: string;
};
type Live = {
    index: number;
    code: string;
    updatedAt: string;
    execution?: string;
};
type Selection = {
    current: Live | null;
    codes: Record<number, string>;
};
type Filter = "all" | "progress" | "submitted" | "pending" | "passed" | "failed" | "interruptions" | "disconnected";
const endpoint = (id: string) => `/classrooms/${id}/exam/workspace`;
const errorMessage = (e: unknown) => (e as {
    response?: {
        data?: {
            message?: string;
        };
    };
})?.response?.data?.message || "The exam request could not be completed.";
const interrupted = (s: Student) => !s.submittedAt && (s.currentQuestion !== undefined || Boolean(s.mediaEvents?.length) || s.media.camera || s.media.screen) && (!s.media.camera || !s.media.screen);
const pending = (s: Student) => s.results.some(r => r.outcome === "Pending evaluation" || r.outcome === "Pending manual review");
const outcome = (s: Student) => {
    if (s.results.some(r => r.outcome === "Failed"))
        return "Failed";
    if (pending(s))
        return "Pending evaluation";
    if (s.submittedAt && s.results.length && s.results.every(r => r.outcome === "Passed"))
        return "Passed";
    return s.submittedAt ? s.results.every(r => r.outcome === "Not attempted") ? "Unanswered" : "Completed" : "In progress";
};
const filters: {
    key: Filter;
    label: string;
    icon: typeof Users;
    test: (s: Student) => boolean;
}[] = [
    { key: "all", label: "Total students", icon: Users, test: () => true },
    { key: "progress", label: "In progress", icon: Clock3, test: s => !s.submittedAt },
    { key: "submitted", label: "Submitted exams", icon: ClipboardCheck, test: s => Boolean(s.submittedAt) },
    { key: "pending", label: "Pending evaluations", icon: Loader2, test: pending },
    { key: "passed", label: "Passed results", icon: CheckCircle2, test: s => outcome(s) === "Passed" },
    { key: "failed", label: "Failed results", icon: XCircle, test: s => outcome(s) === "Failed" },
    { key: "interruptions", label: "Media interruptions", icon: AlertTriangle, test: interrupted },
    { key: "disconnected", label: "Disconnected", icon: WifiOff, test: s => !s.isOnline },
];
function Status({ children, tone = "neutral" }: {
    children: React.ReactNode;
    tone?: "neutral" | "green" | "amber" | "red";
}) {
    return <span className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium ${{ neutral: "bg-white/5 text-slate-300", green: "bg-emerald-400/10 text-emerald-300", amber: "bg-amber-400/10 text-amber-200", red: "bg-rose-400/10 text-rose-300" }[tone]}`}>{children}</span>;
}
function Profile({ student }: {
    student: Student;
}) {
    return <div className="flex min-w-0 items-center gap-3"><Avatar className="size-10 border border-white/10"><AvatarImage src={student.avatarUrl}/><AvatarFallback className="bg-slate-700 text-sm text-white">{student.name.split(" ").map(p => p[0]).slice(0, 2).join("")}</AvatarFallback></Avatar><div className="min-w-0"><p className="truncate font-medium text-slate-100">{student.name}</p><p className="truncate text-xs text-slate-400">{student.email || "Student"}</p></div></div>;
}
function useLiveStudent(id: string, userId: string) {
    const { socket } = useSocket();
    const [live, setLive] = useState<Selection>({ current: null, codes: {} });
    const [connected, setConnected] = useState(false);
    const [error, setError] = useState("");
    useEffect(() => {
        if (!socket)
            return;
        let active = true;
        const subscribe = () => {
            socket.timeout(8000).emit("exam:monitor:select", { classroomId: id, userId }, (failure: Error | null, result: {
                ok?: boolean;
                error?: string;
                state: Selection;
            }) => {
                if (!active)
                    return;
                setConnected(!failure && Boolean(result?.ok));
                setError(failure ? "Live code connection timed out." : result?.error || "");
                if (result?.ok)
                    setLive(previous => previous.current && result.state.current && previous.current.updatedAt > result.state.current.updatedAt ? previous : result.state);
            });
        };
        const update = (value: Live & {
            classroomId: string;
            userId: string;
        }) => {
            if (value.classroomId !== id || value.userId !== userId)
                return;
            setLive(previous => ({
                current: { ...value, execution: value.execution || previous.current?.execution },
                codes: { ...previous.codes, [value.index]: value.code },
            }));
            setConnected(true);
        };
        const disconnected = () => setConnected(false);
        socket.on("connect", subscribe);
        socket.on("disconnect", disconnected);
        socket.on("exam:live", update);
        if (socket.connected)
            subscribe();
        return () => { active = false; socket.emit("exam:monitor:leave"); socket.off("connect", subscribe); socket.off("disconnect", disconnected); socket.off("exam:live", update); };
    }, [socket, id, userId]);
    return { live, connected, error };
}
function MediaPanel({ title, track, active }: {
    title: string;
    track?: MediaStreamTrack;
    active: boolean;
}) {
    const [enlarged, setEnlarged] = useState(false);
    return <section className="overflow-hidden rounded-xl border border-white/10 bg-[#15171b]">
    <div className="flex items-center justify-between px-3 py-2"><span className="flex items-center gap-2 text-xs text-slate-300">{title === "Camera" ? <Camera className="size-3.5"/> : <Monitor className="size-3.5"/>}{title}</span><Button variant="ghost" size="icon" className="size-7 text-slate-300" aria-label={`Enlarge ${title.toLowerCase()}`} disabled={!track} onClick={() => setEnlarged(true)}><Expand className="size-3.5"/></Button></div>
    <div className="flex aspect-video items-center justify-center overflow-hidden bg-black/30">{track ? <Feed track={track}/> : <p className={`px-4 text-center text-xs ${active ? "text-slate-400" : "text-amber-200"}`}>{active ? "Connecting to feed…" : title + " unavailable"}</p>}</div>
    <Dialog open={enlarged} onOpenChange={setEnlarged}><DialogContent className="dark w-[94vw] border-white/15 bg-[#191b20] text-white sm:max-w-5xl"><DialogHeader><DialogTitle>{title}</DialogTitle><DialogDescription className="text-slate-400">Live student feed</DialogDescription></DialogHeader>{track && <Feed track={track}/>}</DialogContent></Dialog>
  </section>;
}
function StudentMonitoring({ id, student, questions, ended, refresh }: {
    id: string;
    student: Student;
    questions: ExamQuestion[];
    ended: boolean;
    refresh: () => void;
}) {
    const { live, connected, error } = useLiveStudent(id, student.userId);
    const media = useExamMedia(id, student.userId);
    const { connect, stop } = media;
    const [follow, setFollow] = useState(true);
    const [chosen, choose] = useState(0);
    const [reviewing, setReviewing] = useState(false);
    const [showSnapshot, setShowSnapshot] = useState(false);
    const [view, setView] = useState<"code" | "problem">("code");
    useEffect(() => { if (!student.submittedAt && !ended)
        void connect();
    else
        stop(); }, [connect, stop, student.submittedAt, ended]);
    const index = follow ? live.current?.index ?? student.currentQuestion ?? 0 : chosen;
    const question = questions[index];
    const result = student.results[index];
    const snapshotVisible = Boolean(result?.code !== undefined && (showSnapshot || student.submittedAt));
    const code = snapshotVisible ? result?.code || "" : live.codes[index] ?? student.answers[index] ?? question?.starterCode ?? "";
    const camera = media.feeds.find(f => f.source === "camera")?.track;
    const screen = media.feeds.find(f => f.source === "screen_share")?.track;
    const review = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const fields = new FormData(event.currentTarget);
        setReviewing(true);
        try {
            await API.put(endpoint(id) + "/grade", { target: student.userId, index, submissionId: result?.submissionId, outcome: fields.get("outcome"), feedback: fields.get("feedback") });
            refresh();
            toast.success("Review saved");
        }
        catch (error) {
            toast.error(errorMessage(error));
        }
        finally {
            setReviewing(false);
        }
    };
    return <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain lg:overflow-hidden">
    {result?.code !== undefined && <div className="flex flex-wrap items-center gap-3 text-xs"><Button size="sm" variant="outline" onClick={()=>setShowSnapshot(value=>!value)} disabled={Boolean(student.submittedAt)}>{snapshotVisible?'View current draft':'View submitted snapshot'}</Button><span className="text-slate-400">{snapshotVisible?`Submitted revision ${result.submissionRevision || 'historical'}`:'Live draft'}{result.stale?' · Draft has unsubmitted changes':''}</span></div>}
    <div className="flex flex-wrap items-center justify-between gap-3"><Profile student={student}/><div className="flex flex-wrap gap-2">
      <Status tone={student.isOnline ? "green" : "red"}>{student.isOnline ? <Wifi className="size-3"/> : <WifiOff className="size-3"/>}{student.isOnline ? "Connected" : "Disconnected"}</Status>
      <Status tone={student.submittedAt ? "green" : "neutral"}>{student.submittedAt ? "Submitted" : "In progress"}</Status>
      <Status tone={connected && student.isOnline ? "green" : "amber"}>{!student.isOnline ? "Waiting for student" : connected ? "Live code connected" : "Reconnecting live code"}</Status>
    </div></div>
    {error && <p role="alert" className="text-sm text-amber-200">{error}</p>}
    {!student.submittedAt && interrupted(student) && <div role="alert" className="flex items-center gap-2 rounded-lg border border-amber-300/20 bg-amber-300/5 p-3 text-sm text-amber-200"><AlertTriangle className="size-4 shrink-0"/>Required media interrupted. Student editing is restricted until both feeds resume.</div>}
    <div className="grid min-h-0 flex-1 gap-4 lg:grid-cols-[minmax(0,3fr)_minmax(240px,1fr)] lg:grid-rows-[minmax(0,1fr)]">
      <section className="flex h-[min(640px,70dvh)] min-h-[400px] min-w-0 flex-col overflow-hidden rounded-xl lg:h-auto lg:min-h-0 border border-white/10 bg-[#15171b]">
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 px-4 py-3"><div><p className="text-sm font-medium">Question {index + 1} <span className="ml-2 text-xs text-slate-400">{question?.language}</span></p><p className="mt-1 text-xs text-slate-400">{snapshotVisible ? "Submitted solution snapshot" : Object.prototype.hasOwnProperty.call(live.codes,index) ? "Current editor contents · Read only" : "Last saved answer · Waiting for live editor"}</p></div><label className="flex items-center gap-2 text-xs text-slate-300"><input type="checkbox" className="accent-emerald-400" checked={follow} onChange={event => { choose(index); setFollow(event.target.checked); }}/>Follow live question</label></div>
        <nav aria-label="Student questions" className="flex shrink-0 gap-2 overflow-x-auto border-b border-white/10 px-4 py-2">{questions.map((q, i) => <button key={i} onClick={() => { setFollow(false); choose(i); setView("problem"); }} className={`shrink-0 rounded-md px-3 py-1.5 text-xs transition ${i === index ? "bg-emerald-400 text-slate-950" : "bg-white/5 text-slate-400 hover:text-white"}`} aria-current={i === index ? "page" : undefined}>Q{i + 1}</button>)}</nav>
        <div className="flex shrink-0 gap-2 border-b border-white/10 px-4 py-2" aria-label="Monitoring content">
          <Button size="sm" variant={view === 'problem' ? 'default' : 'outline'} aria-pressed={view === 'problem'} aria-controls="monitor-problem" onClick={() => { choose(index); setFollow(false); setView('problem'); }}>Problem instructions</Button>
          <Button size="sm" variant={view === 'code' ? 'default' : 'outline'} aria-pressed={view === 'code'} aria-controls="monitor-code" onClick={() => setView('code')}>Live code</Button>
        </div>
        {view === 'problem' && <article id="monitor-problem" data-testid="monitor-problem" tabIndex={0} aria-label={'Question ' + (index + 1) + ' details'} className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 text-sm text-slate-200 sm:p-5">
          <h3 className="text-lg font-semibold">Question {index + 1}</h3>
          <p className="whitespace-pre-wrap break-words leading-7">{question?.instructions}</p>
          {question?.functionSignature && <section className="space-y-2 rounded-lg border border-white/10 p-3"><h4 className="font-medium">Required function</h4><code className="block break-all text-emerald-300">{question.functionSignature.name}({question.functionSignature.parameters.map(p => p.name).join(', ')})</code><p className="text-xs text-slate-400">{question.functionSignature.parameters.map(p => p.name + ': ' + p.type).join(' · ') || 'No parameters'} · Returns {question.functionSignature.returnType}</p></section>}
          {question?.examples.map((example, i) => <section key={i} className="space-y-3 rounded-lg border border-white/10 p-3"><h4 className="font-medium">Example {i + 1}</h4><div className="grid gap-3 sm:grid-cols-2">{[['Input', example.arguments ? examInputs(example.arguments) : example.input], ['Expected result', examValue(example.expectedOutput)]].map(([label,value]) => <div key={label} className="min-w-0"><p className="mb-1 text-xs text-slate-400">{label}</p><pre className="overflow-auto whitespace-pre-wrap break-words text-xs">{value}</pre></div>)}</div>{example.explanation && <p className="whitespace-pre-wrap break-words text-slate-300">{example.explanation}</p>}</section>)}
        </article>}
        <div id="monitor-code" className={(view === "code" ? "block" : "hidden") + " min-h-0 flex-1"} data-testid="monitor-code"><Editor height="100%" theme="vs-dark" language={({ "C++": "cpp", "C#": "csharp" } as Record<string, string>)[question?.language] || question?.language.toLowerCase()} value={code} options={{ readOnly: true, domReadOnly: true, occurrencesHighlight: "off", minimap: { enabled: false }, fontSize: 14, scrollBeyondLastLine: false, padding: { top: 18 }, automaticLayout: true }} loading={<div className="p-5 text-sm text-slate-400">Loading code editor…</div>}/></div>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-white/10 px-4 py-2 text-xs text-slate-400"><span>{view === "problem" ? "Reading problem instructions" : live.current?.updatedAt ? "Updated " + new Date(live.current.updatedAt).toLocaleTimeString() : "Waiting for the student's editor"}</span><span>{code.split("\n").length} lines</span></div>
      </section>
      <aside className="min-h-0 space-y-3 overflow-y-auto pr-1">
        <MediaPanel title="Camera" track={camera} active={student.media.camera}/>
        <MediaPanel title="Screen sharing" track={screen} active={student.media.screen}/>
        {!media.connected && !student.submittedAt && !ended && <Button variant="outline" className="w-full border-white/15 bg-slate-800 text-white" disabled={media.busy} onClick={() => void connect()}>{media.busy ? "Connecting media…" : "Reconnect media"}</Button>}
        <section className="rounded-xl border border-white/10 p-3"><h3 className="mb-2 text-xs font-medium text-slate-300">Execution & evaluation</h3><p className="text-xs text-slate-400">{live.current?.execution || student.execution || "No execution activity yet"}</p><p className="mt-2 text-xs text-emerald-300">{result ? evaluationLabel(result) : "Unanswered"}</p>{result?.error && <p role="alert" className="mt-2 text-xs text-rose-300">{result.error}</p>}<details className="mt-2 text-xs text-slate-400"><summary>Public test results</summary><TestResults tests={result?.tests || []}/></details></section>
        <section className="rounded-xl border border-white/10 p-3"><h3 className="mb-2 text-xs font-medium text-slate-300">Monitoring activity</h3><div className="max-h-36 space-y-2 overflow-y-auto text-xs text-slate-400">{student.mediaEvents?.length ? student.mediaEvents.slice().reverse().map((event, i) => <p key={i} className={event.camera && event.screen ? "text-emerald-300" : "text-amber-200"}>{new Date(event.at).toLocaleTimeString()} · {event.camera && event.screen ? "Media restored" : !event.camera && !event.screen ? "Camera and screen interrupted" : !event.camera ? "Camera interrupted" : "Screen interrupted"}</p>) : <p>No media interruptions logged</p>}</div></section>
        <details className="rounded-xl border border-white/10 p-3 text-xs text-slate-400"><summary>Tab visibility ({student.visibility.length})</summary><p className="my-2 text-slate-400">Visibility changes are context for review and alone do not establish misconduct.</p>{student.visibility.slice().reverse().map((v, i) => <p className="py-1" key={i}>{new Date(v.at).toLocaleTimeString()} · {v.hidden ? "Tab hidden" : "Tab visible"}</p>)}</details>
        {result?.submittedAt && result.outcome !== "Not attempted" && result.processing === "Completed" && (question?.evaluation !== "test-cases" || result?.legacy) && <form onSubmit={review} className="space-y-2 rounded-xl border border-white/10 p-3"><label className="grid gap-1 text-xs text-slate-300">Manual review<select name="outcome" className="rounded bg-slate-800 p-2"><option>Passed</option><option>Failed</option></select></label><textarea name="feedback" maxLength={4000} aria-label="Review feedback" placeholder="Optional feedback" className="w-full rounded bg-slate-800 p-2 text-xs" defaultValue={result.feedback}/><Button disabled={reviewing || !snapshotVisible} className="w-full !bg-emerald-400 !text-slate-950">{reviewing ? "Saving…" : "Save review"}</Button></form>}
      </aside>
    </div>
  </div>;
}
export default function ExamMonitorDashboard({ id, snapshot }: {
    id: string;
    snapshot: ExamSnapshot;
}) {
    const [selected, select] = useState("");
    const [search, setSearch] = useState("");
    const [filter, setFilter] = useState<Filter>("all");
    const [ending, setEnding] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const { socket, isConnected } = useSocket();
    const queryClient = useQueryClient();
    const roster = useQuery({ queryKey: ["exam-monitor", id], queryFn: async (): Promise<Student[]> => (await API.get(endpoint(id) + "/monitor")).data.data, refetchInterval: 2500, staleTime: 0 });
    const students = useMemo(() => roster.data || [], [roster.data]);
    const { refetch } = roster;
    useEffect(() => {
        if (!socket)
            return;
        const refresh = (event: {
            classroomId: string;
        }) => { if (event.classroomId === id)
            void refetch(); };
        const activity = (event: {
            classroomId: string;
            userId: string;
            index: number;
            updatedAt: string;
        }) => {
            if (event.classroomId !== id)
                return;
            queryClient.setQueryData<Student[]>(["exam-monitor", id], previous => previous?.map(student => student.userId === event.userId ? { ...student, isOnline: true, currentQuestion: event.index, liveUpdatedAt: event.updatedAt } : student));
        };
        const interruption = (event: {
            classroomId: string;
            userId: string;
        }) => { if (event.classroomId !== id)
            return; toast.warning("A student interrupted required media"); void refetch(); };
        socket.on("exam:activity", activity);
        socket.on("classroom:participant-joined", refresh);
        socket.on("classroom:participant-left", refresh);
        socket.on("exam:progress", refresh);
        socket.on("exam:interruption", interruption);
        socket.on("connect", refetch);
        return () => { socket.off("exam:activity", activity); socket.off("classroom:participant-joined", refresh); socket.off("classroom:participant-left", refresh); socket.off("exam:progress", refresh); socket.off("exam:interruption", interruption); socket.off("connect", refetch); };
    }, [socket, id, refetch, queryClient]);
    const visible = useMemo(() => students.filter(filters.find(f => f.key === filter)!.test).filter(s => (s.name + " " + (s.email || "")).toLowerCase().includes(search.trim().toLowerCase())), [students, filter, search]);
    const student = students.find(s => s.userId === selected);
    const ended = snapshot.phase === "ended";
    const finish = async () => {
        setEnding(true);
        try {
            await API.post(endpoint(id) + "/finish");
            setConfirm(false);
            await roster.refetch();
            toast.success("Exam ended. Saved answers have been submitted.");
        }
        catch (error) {
            toast.error(errorMessage(error));
        }
        finally {
            setEnding(false);
        }
    };
    if (ended) return <ExamReport id={id} snapshot={snapshot} students={students} loading={roster.isLoading} error={roster.isError} refresh={() => void roster.refetch()}/>;
    return <div className="mx-auto flex w-full max-w-[1600px] flex-col gap-6 pb-5">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><p className="mb-2 flex items-center gap-2 text-xs text-slate-400"><span className={`size-2 rounded-full ${ended ? "bg-slate-500" : "bg-emerald-400"}`}/>{ended ? "Exam complete" : "Live exam"}</p><h2 className="text-2xl font-semibold tracking-tight">{snapshot.exam?.title || "Exam dashboard"}</h2>{snapshot.exam?.description && <p className="mt-2 max-w-xl text-sm text-slate-400">{snapshot.exam.description}</p>}</div><div className="flex flex-wrap items-center gap-3"><div className="rounded-xl border border-white/10 bg-white/[0.03] px-5 py-3 text-lg text-emerald-300"><ExamTimer endsAt={snapshot.endsAt} serverTime={snapshot.serverTime} ended={ended}/></div>{!ended && <Button variant="outline" className="border-rose-300/25 bg-rose-400/5 text-rose-200 hover:bg-rose-400/10" onClick={() => setConfirm(true)}>End exam</Button>}</div></header>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-4">{filters.map(({ key, label, icon: Icon, test }) => <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)} className={`rounded-xl border p-4 text-left transition hover:border-slate-500 ${filter === key ? "border-emerald-400/50 bg-emerald-400/[0.06]" : "border-white/10 bg-white/[0.02]"}`}><div className="flex items-center justify-between gap-2 text-xs text-slate-400"><span>{label}</span><Icon className={`size-4 ${key === "interruptions" && students.some(test) ? "text-amber-300" : key === "failed" ? "text-rose-300" : key === "passed" ? "text-emerald-300" : "text-slate-400"}`}/></div><p className="mt-3 text-3xl font-semibold tabular-nums">{roster.isLoading ? <span className="inline-block h-8 w-10 animate-pulse rounded bg-white/10"/> : students.filter(test).length}</p></button>)}</div>
    <section className="overflow-hidden rounded-xl border border-white/10 bg-[#1c1e22]">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 p-4"><div><h3 className="text-sm font-semibold">Students <span className="ml-1 text-slate-400">{visible.length}</span></h3><p className="mt-1 text-xs text-slate-400">{isConnected ? "Live updates connected" : "Reconnecting live updates · automatic refresh active"}</p></div><div className="flex w-full flex-wrap gap-2 sm:w-auto"><label className="relative min-w-0 flex-1 sm:w-64"><Search className="absolute left-3 top-2.5 size-4 text-slate-400"/><Input aria-label="Search students" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search name or email" className="border-white/10 bg-black/10 pl-9"/></label><select aria-label="Filter students" value={filter} onChange={e => setFilter(e.target.value as Filter)} className="rounded-md border border-white/10 bg-[#24272d] px-3 text-xs">{filters.map(f => <option value={f.key} key={f.key}>{f.label}</option>)}</select></div></div>
      <div className="hidden grid-cols-[minmax(200px,2fr)_1fr_1.1fr_1fr_1fr_24px] gap-4 border-b border-white/5 px-5 py-3 text-[11px] uppercase tracking-wider text-slate-400 xl:grid"><span>Student</span><span>Progress</span><span>Required media</span><span>Connection</span><span>Submission</span><span /></div>
      {roster.isError && <div role="alert" className="p-8 text-center text-sm text-rose-200">Could not load students. <Button variant="ghost" onClick={() => void roster.refetch()}>Retry</Button></div>}
      {roster.isLoading && <div role="status" className="space-y-3 p-5">{[0, 1, 2].map(i => <div key={i} className="h-16 animate-pulse rounded-lg bg-white/5"/>)}<span className="sr-only">Loading students</span></div>}
      {!roster.isLoading && !roster.isError && !visible.length && <div className="p-14 text-center"><Users className="mx-auto mb-3 size-7 text-slate-600"/><p className="text-sm text-slate-300">No students match this view</p><Button className="mt-3 text-emerald-300" variant="ghost" onClick={() => { setSearch(""); setFilter("all"); }}>Clear search and filters</Button></div>}
      {visible.map(s => {
            const completed = s.results.filter(r => r.submittedAt && r.outcome !== "Not attempted").length;
            return <button key={s.userId} onClick={() => select(s.userId)} aria-label={`Monitor ${s.name}`} className={`grid w-full grid-cols-1 items-center gap-4 border-b border-white/5 px-5 py-4 text-left transition last:border-0 hover:bg-white/[0.04] sm:grid-cols-2 xl:grid-cols-[minmax(200px,2fr)_1fr_1.1fr_1fr_1fr_24px] ${interrupted(s) ? "border-l-2 border-l-amber-400/70" : ""}`}>
          <Profile student={s}/>
          <div><div className="mb-2 flex items-center justify-between text-xs"><span className="text-slate-400">Questions submitted</span><span className="text-slate-300">{completed}/{snapshot.exam?.questions.length || 0}</span></div><div role="progressbar" aria-label={s.name + " question progress"} aria-valuemin={0} aria-valuemax={snapshot.exam?.questions.length || 1} aria-valuenow={completed} className="h-1 overflow-hidden rounded-full bg-white/5"><div className="h-full rounded-full bg-emerald-400" style={{ width: `${100 * completed / (snapshot.exam?.questions.length || 1)}%` }}/></div><p className="mt-2 text-[11px] text-slate-400">{outcome(s)}</p></div>
          <div className="flex flex-wrap gap-1"><Status tone={s.media.camera ? "green" : s.submittedAt ? "neutral" : "amber"}><Camera className="size-3"/>{s.media.camera ? "On" : "Off"}</Status><Status tone={s.media.screen ? "green" : s.submittedAt ? "neutral" : "amber"}><Monitor className="size-3"/>{s.media.screen ? "On" : "Off"}</Status></div>
          <div><Status tone={s.isOnline ? "green" : "neutral"}>{s.isOnline ? <Wifi className="size-3"/> : <WifiOff className="size-3"/>}{s.isOnline ? "Connected" : "Disconnected"}</Status></div>
          <div><Status tone={s.submittedAt ? "green" : "neutral"}>{s.submittedAt ? "Submitted" : "In progress"}</Status>{s.currentQuestion !== undefined && !s.submittedAt && <p className="mt-1.5 text-[11px] text-slate-400">Viewing question {s.currentQuestion + 1}</p>}</div><ArrowUpRight className="hidden size-4 text-slate-400 xl:block"/>
        </button>;
        })}
    </section>
    <Dialog open={Boolean(selected)} onOpenChange={open => { if (!open)
        select(""); }}><DialogContent className="dark flex h-[92dvh] w-[96vw] max-w-[1600px] flex-col gap-3 overflow-hidden border-white/15 bg-[#1c1e22] p-4 text-slate-100 sm:max-w-[1600px] sm:p-6 [&_button[data-variant=default]]:!bg-emerald-400 [&_button[data-variant=default]]:!text-slate-950"><DialogHeader className="shrink-0 pr-8"><DialogTitle>Student monitoring</DialogTitle><DialogDescription className="text-slate-400">Live code and media for the selected student</DialogDescription></DialogHeader>{student && <StudentMonitoring key={student.userId} id={id} student={student} questions={snapshot.exam?.questions || []} ended={ended} refresh={() => void roster.refetch()}/>}</DialogContent></Dialog>
    <ClassroomConfirmation open={confirm} onClose={()=>setConfirm(false)} onConfirm={()=>void finish()} pending={ending} pendingLabel="Ending exam..." title="End this exam?" description="Every remaining student's saved answers will be submitted. Editing and media capture will stop. Results and reports will update as evaluation completes." confirmLabel="End and submit all" cancelLabel="Keep exam running" destructive/>
  </div>;
}
