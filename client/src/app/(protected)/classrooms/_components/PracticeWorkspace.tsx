"use client";

import Editor, { OnMount } from "@monaco-editor/react";
import { useQuery } from "@tanstack/react-query";
import { Play, Save, Wifi } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ClassroomExecutionResult, executeClassroomPracticeApi, getClassroomPracticeApi, saveClassroomPracticeApi } from "@/apis/classroomApi";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

export default function PracticeWorkspace({ classroomId, isActive, onTeaching, isEnded }: { classroomId: string; isActive: boolean; onTeaching: () => void; isEnded: boolean }) {
  const query = useQuery({ queryKey: ["classroom-practice", classroomId], queryFn: () => getClassroomPracticeApi(classroomId), enabled: isActive, staleTime: Infinity, refetchOnWindowFocus: false });
  const [code, setCode] = useState("");
  const [execution, setExecution] = useState<ClassroomExecutionResult | null>(null);
  const [running, setRunning] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const editSequenceRef = useRef(0);
  const latestCodeRef = useRef(code);
  const dirtyRef = useRef(dirty);
  const endedRef = useRef(isEnded);
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveRef = useRef<(value: string, sequence?: number) => Promise<boolean>>(async () => false);
  const loaded = query.data;
  latestCodeRef.current = code;
  dirtyRef.current = dirty;
  endedRef.current = isEnded;

  useEffect(() => {
    if (!loaded) return;
    setCode(loaded.code);
    setExecution(loaded.latestExecution);
    editSequenceRef.current = 0;
    setDirty(false);
  }, [loaded]);

  saveRef.current = async (value: string, sequence = editSequenceRef.current) => {
    if (isEnded) return false;
    setSaving(true);
    try {
      await saveClassroomPracticeApi(classroomId, value);
      if (sequence === editSequenceRef.current) setDirty(false);
      return true;
    }
    catch (error) {
      const apiError = error as { response?: { data?: { message?: string } } };
      toast.error(apiError.response?.data?.message || "Could not save practice code.");
      return false;
    } finally { setSaving(false); }
  };

  useEffect(() => {
    if (!dirty || isEnded) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void saveRef.current(code); }, 400);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [code, dirty, isEnded]);

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    if (dirtyRef.current && !endedRef.current) void saveRef.current(latestCodeRef.current, editSequenceRef.current);
  }, []);

  const onMount: OnMount = useCallback((editor, monaco) => {
    editorRef.current = editor;
    editor.updateOptions({ minimap: { enabled: false }, fontSize: 14, automaticLayout: true, readOnly: isEnded });
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => { if (!isEnded) void runCode(); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEnded]);
  useEffect(() => { editorRef.current?.updateOptions({ readOnly: isEnded }); }, [isEnded]);

  const runCode = async () => {
    if (isEnded || running) return;
    if (dirty && !await saveRef.current(code, editSequenceRef.current)) return;
    setRunning(true);
    try { setExecution(await executeClassroomPracticeApi(classroomId)); }
    catch (error) {
      const apiError = error as { response?: { data?: { message?: string } } };
      toast.error(apiError.response?.data?.message || "Could not run practice code.");
    } finally { setRunning(false); }
  };

  const language = loaded?.workspace.language || "javascript";
  const monacoLanguage = language.toLowerCase() === "c++" ? "cpp" : language.toLowerCase() === "c#" ? "csharp" : language.toLowerCase().replace(/\s+/g, "");
  return <div className={`${isActive ? "flex" : "hidden"} min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-white/10 bg-[#202226]`}>
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
      <div className="flex items-center gap-2 text-xs text-gray-400"><span>Practice · {language}</span><span className="text-white/20">·</span><Wifi className="h-3.5 w-3.5 text-green-400" /><span>{isEnded ? "Read only · Classroom ended" : saving || dirty ? "Saving…" : "Private workspace"}</span></div>
      <div className="flex items-center gap-2"><Button size="sm" variant="outline" onClick={onTeaching} className="h-8 border-white/15">Teaching workspace</Button><Button size="sm" disabled={running || isEnded || query.isLoading} onClick={() => void runCode()} className="h-8 bg-green-600 text-white hover:bg-green-500"><Play className="mr-1.5 h-3.5 w-3.5" />{running ? "Running…" : "Run code"}</Button></div>
    </div>
    {query.isError ? <div className="flex flex-1 items-center justify-center text-sm text-red-300">Could not open your practice workspace. <button className="ml-2 underline" onClick={() => void query.refetch()}>Retry</button></div> : <>
      <div className="min-h-[180px] flex-1"><Editor height="100%" theme="vs-dark" language={monacoLanguage} value={loaded ? code : ""} onChange={(value) => { editSequenceRef.current++; setCode(value || ""); setDirty(true); }} onMount={onMount} options={{ readOnly: isEnded || !loaded, minimap: { enabled: false }, scrollBeyondLastLine: false, fontSize: 14, padding: { top: 12 } }} /></div>
      <section className="h-[180px] shrink-0 overflow-auto border-t border-white/10 px-4 py-2.5 text-sm">
        <div className="mb-1 flex items-center justify-between"><h3 className="font-semibold">Your output</h3><span className="text-xs text-gray-500">{saving && <Save className="inline h-3 w-3" />}{execution?.durationMs !== undefined ? ` ${execution.durationMs} ms` : ""}</span></div>
        {running ? <p className="text-xs text-amber-300">Executing your code…</p> : execution ? <>
          <p className={`text-xs ${execution.status === "completed" && execution.exitCode === 0 ? "text-green-400" : "text-red-300"}`}>{execution.status === "running" ? "Executing…" : `Process ${execution.exitCode === 0 ? "exited" : "finished"} with code ${execution.exitCode ?? "—"}`}</p>
          {execution.stdout && <pre className="mt-2 whitespace-pre-wrap break-words text-xs text-gray-200">{execution.stdout}</pre>}
          {execution.stderr && <pre className="mt-2 whitespace-pre-wrap break-words text-xs text-red-300">{execution.stderr}</pre>}
          {!execution.stdout && !execution.stderr && execution.exitCode === 0 && <p className="mt-1 text-xs text-gray-500">No output</p>}
        </> : <p className="text-xs text-gray-500">Run your program to see its output.</p>}
      </section>
    </>}
  </div>;
}
