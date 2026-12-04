"use client";

import Editor, { OnMount } from "@monaco-editor/react";
import { useQuery } from "@tanstack/react-query";
import { Play, Terminal, Wifi, WifiOff } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import * as Y from "yjs";
import { MonacoBinding } from "y-monaco";
import { ClassroomExecutionResult, executeClassroomCodeApi, getClassroomWorkspaceApi } from "@/apis/classroomApi";
import { Button } from "@/components/ui/button";
import { useSocket } from "@/context/SocketContext";
import { toast } from "sonner";

type SyncPayload = { classroomId: string; state: string; language: string; permission: "teacher" | "editor" | "viewer"; classroomStatus: "active" | "ended"; latestExecution?: ClassroomExecutionResult | null };
type WorkspaceAck = { ok?: boolean; retryable?: boolean; error?: string };
const BATCH_BYTES = 512 * 1024;
const fromBase64 = (value: string) => Uint8Array.from(atob(value), (char) => char.charCodeAt(0));
const toBase64 = (value: Uint8Array) => btoa(Array.from(value, (byte) => String.fromCharCode(byte)).join(""));

export default function TeachingWorkspace({ classroomId, userId, isTeacher, isEnded, onOpenPractice }: { classroomId: string; userId?: string; isTeacher: boolean; isEnded: boolean; onOpenPractice?: () => void }) {
  const { socket, isConnected } = useSocket();
  const workspaceQuery = useQuery({ queryKey: ["classroom-workspace", classroomId], queryFn: () => getClassroomWorkspaceApi(classroomId), enabled: !!classroomId });
  const docRef = useRef<Y.Doc | null>(null);
  if (!docRef.current) docRef.current = new Y.Doc();
  const [sync, setSync] = useState<SyncPayload | null>(null);
  const [editor, setEditor] = useState<Parameters<OnMount>[0] | null>(null);
  const [execution, setExecution] = useState<ClassroomExecutionResult | null>(null);
  const [running, setRunning] = useState(false);
  const [outputHeight, setOutputHeight] = useState(150);
  const bindingRef = useRef<MonacoBinding | null>(null);
  const [ready, setReady] = useState(false);
  const canEditRef = useRef(false);
  const pending = useRef<Uint8Array[]>([]);
  const inFlightBatch = useRef<{ count: number; update: string } | null>(null);
  const flushEdits = useRef<() => void>(() => {});
  const canEdit = ready && isConnected && !isEnded && sync?.classroomStatus === "active" && (sync.permission === "teacher" || sync.permission === "editor");
  canEditRef.current = canEdit;
  const editorRef = useRef<Parameters<OnMount>[0] | null>(null);

  useEffect(() => {
    const doc = docRef.current!;
    let active = true;
    let synced = false;
    let allowed = false;
    let sending = false;
    let failed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let joinTimer: ReturnType<typeof setTimeout> | undefined;
    const schedule = (delay: number) => {
      if (timer) return;
      timer = setTimeout(() => { timer = undefined; flush(); }, delay);
    };
    const flush = () => {
      if (!active || !synced || !allowed || !socket?.connected || sending || failed || !pending.current.length) return;
      let batch = inFlightBatch.current;
      if (!batch) {
        let size = 0;
        let count = 0;
        for (const edit of pending.current) {
          if (count && size + edit.byteLength > BATCH_BYTES) break;
          size += edit.byteLength;
          count++;
        }
        const update = Y.mergeUpdates(pending.current.slice(0, count));
        if (update.byteLength > BATCH_BYTES) {
          failed = true;
          toast.error("This edit is too large to sync. Copy your code before leaving.", { id: "classroom-edit-sync" });
          return;
        }
        batch = { count, update: toBase64(update) };
        inFlightBatch.current = batch;
      }
      const { count, update } = batch;
      sending = true;
      socket.timeout(8000).emit("classroom:yjs:update", { classroomId, update }, (error: Error | null, ack?: WorkspaceAck) => {
        if (!active) return;
        sending = false;
        if (ack?.ok) {
          pending.current.splice(0, count);
          inFlightBatch.current = null;
          if (!pending.current.length) toast.dismiss("classroom-edit-sync");
          schedule(0);
        } else if (error || ack?.retryable) {
          toast.error("Teaching edits are waiting to sync. Keep this tab open.", { id: "classroom-edit-sync" });
          schedule(1000);
        } else {
          failed = true;
          toast.error(ack?.error || "Your code change could not be saved.", { id: "classroom-edit-sync" });
        }
      });
    };
    flushEdits.current = flush;
    const onUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === "classroom-remote" || !canEditRef.current) return;
      pending.current.push(update);
      schedule(120);
    };
    const onSync = (payload: SyncPayload) => {
      if (payload.classroomId !== classroomId) return;
      Y.applyUpdate(doc, fromBase64(payload.state), "classroom-remote");
      synced = true;
      allowed = payload.classroomStatus === "active" && payload.permission !== "viewer" && !isEnded;
      failed = false;
      canEditRef.current = allowed;
      if (!allowed && pending.current.length) toast.error("Some edits are unsaved. Copy them before leaving.", { id: "classroom-edit-sync" });
      flush();
      setSync(payload);
      setReady(true);
      setExecution(payload.latestExecution || null);
      setRunning(payload.latestExecution?.status === "running");
      editorRef.current?.updateOptions({ readOnly: !allowed });
    };
    const onUpdateRemote = (payload: { documentId: string; update: string }) => {
      if (payload.documentId !== `classroom-workspace:${classroomId}:teaching`) return;
      Y.applyUpdate(doc, fromBase64(payload.update), "classroom-remote");
    };
    const onPermission = (payload: { classroomId: string; permission?: "editor" | "viewer"; userId?: string; userIds?: string[] }) => {
      if (payload.classroomId !== classroomId || (payload.userId && payload.userId !== userId)) return;
      if (payload.userIds && userId && !payload.userIds.includes(userId)) return;
      void workspaceQuery.refetch();
      if (!isTeacher && payload.permission) {
        setSync((current) => current ? { ...current, permission: payload.permission! } : current);
        allowed = payload.permission === "editor" && !isEnded;
        if (!allowed) { canEditRef.current = false; editorRef.current?.updateOptions({ readOnly: true }); }
        if (allowed) { failed = false; flush(); }
      }
    };
    const onStarted = (payload: { classroomId: string }) => { if (payload.classroomId === classroomId) setRunning(true); };
    const onCompleted = (payload: { classroomId: string; result: ClassroomExecutionResult }) => { if (payload.classroomId === classroomId) { setRunning(false); setExecution(payload.result); } };
    const onEnded = (payload: { classroom?: { _id?: string } }) => { if (!payload.classroom?._id || payload.classroom._id === classroomId) { allowed = false; canEditRef.current = false; setSync((current) => current ? { ...current, classroomStatus: "ended" } : current); editorRef.current?.updateOptions({ readOnly: true }); } };
    socket?.on("classroom:yjs:sync", onSync);
    socket?.on("classroom:yjs:update", onUpdateRemote);
    socket?.on("classroom:permission:updated", onPermission);
    socket?.on("classroom:execution:started", onStarted);
    socket?.on("classroom:execution:completed", onCompleted);
    socket?.on("classroom:ended", onEnded);
    doc.on("update", onUpdate);
    const disconnect = () => { synced = false; setReady(false); canEditRef.current = false; editorRef.current?.updateOptions({ readOnly: true }); };
    const reconnect = () => {
      disconnect();
      socket?.timeout(8000).emit("classroom:workspace:join", { classroomId }, (error: Error | null, ack?: WorkspaceAck) => {
        if (!active || !socket.connected) return;
        if (error || ack?.retryable) joinTimer = setTimeout(reconnect, 1000);
        else if (!ack?.ok) toast.error(ack?.error || "Could not join the teaching workspace.");
      });
    };
    const warnUnsaved = (event: BeforeUnloadEvent) => {
      if (pending.current.length) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warnUnsaved);
    socket?.on("connect", reconnect);
    socket?.on("disconnect", disconnect);
    if (socket?.connected) reconnect();
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      if (joinTimer) clearTimeout(joinTimer);
      window.removeEventListener("beforeunload", warnUnsaved);
      doc.off("update", onUpdate);
      socket?.off("classroom:yjs:sync", onSync);
      socket?.off("classroom:yjs:update", onUpdateRemote);
      socket?.off("classroom:permission:updated", onPermission);
      socket?.off("classroom:execution:started", onStarted);
      socket?.off("classroom:execution:completed", onCompleted);
      socket?.off("classroom:ended", onEnded);
      socket?.off("connect", reconnect);
      socket?.off("disconnect", disconnect);
      setReady(false);
      if (socket?.connected) socket.emit("classroom:workspace:leave");

    };
  // Recreate the connection lifecycle when class or shared socket changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [socket, classroomId, isTeacher, isEnded, userId]);

  const onMount: OnMount = useCallback((monacoEditor, monaco) => {
    // Y.Text uses LF offsets. Monaco's Windows default CRLF would shift edit/delete ranges.
    monacoEditor.getModel()?.setEOL(monaco.editor.EndOfLineSequence.LF);
    editorRef.current = monacoEditor; setEditor(monacoEditor);
    monacoEditor.updateOptions({ readOnly: !canEditRef.current, minimap: { enabled: false }, fontSize: 14, automaticLayout: true });
    monacoEditor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => { if (isTeacher && !isEnded) void runCode(); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isTeacher, isEnded, sync?.permission]);

  useEffect(() => {
    if (!editor) return;
    const model = editor.getModel();
    if (!model) return;
    // Prepare the model before attaching Yjs listeners. Changing EOL after binding
    // produces a local replacement transaction, even for a read-only viewer.
    const text = docRef.current!.getText("code");
    model.setValue(text.toString());
    model.setEOL(0); // Monaco EndOfLineSequence.LF
    const binding = new MonacoBinding(text, model, new Set([editor]));
    bindingRef.current = binding;
    return () => { binding.destroy(); bindingRef.current = null; };
  }, [editor]);

  useEffect(() => { editor?.updateOptions({ readOnly: !canEdit }); }, [editor, canEdit]);

  const runCode = async () => {
    if (!isTeacher || isEnded || running) return;
    setRunning(true);
    try {
      const deadline = Date.now() + 4000;
      while (pending.current.length && socket?.connected && Date.now() < deadline) {
        flushEdits.current();
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (pending.current.length) {
        toast.error("Wait for teaching edits to sync before running code.");
        setRunning(false);
        return;
      }
      const result = await executeClassroomCodeApi(classroomId);
      setExecution(result);
    }
    catch (error) {
      const apiError = error as { response?: { data?: { message?: string } } };
      toast.error(apiError.response?.data?.message || "Could not run shared code."); setRunning(false);
    }
  };

  const status = sync?.classroomStatus === "ended" || isEnded ? "Ended" : !isConnected ? "Reconnecting…" : sync ? "Connected" : "Joining workspace…";
  const language = workspaceQuery.data?.workspace.language || sync?.language || "javascript";
  const monacoLanguage = language.toLowerCase() === "c++" ? "cpp" : language.toLowerCase() === "c#" ? "csharp" : language.toLowerCase().replace(/\s+/g, "");
  return <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-white/10 bg-[#202226]">
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3 py-2">
      <div className="flex items-center gap-2 text-xs text-gray-400"><span>{language}</span><span className="text-white/20">·</span>{isConnected ? <Wifi className="h-3.5 w-3.5 text-green-400" /> : <WifiOff className="h-3.5 w-3.5 text-amber-300" />}<span>{status}</span>{!isTeacher && onOpenPractice && <Button size="sm" variant="outline" onClick={onOpenPractice} className="ml-2 h-7 border-white/15 px-2 text-xs"><Terminal className="mr-1 h-3.5 w-3.5" />Practice</Button>}</div>
      {isTeacher && <Button size="sm" disabled={running || isEnded || sync?.classroomStatus === "ended"} onClick={() => void runCode()} className="h-8 bg-green-600 text-white hover:bg-green-500"><Play className="mr-1.5 h-3.5 w-3.5" />{running ? "Running…" : "Run code"}</Button>}
    </div>
    <div className="min-h-[180px] flex-1"><Editor height="100%" theme="vs-dark" language={monacoLanguage} defaultValue="" onMount={onMount} options={{ readOnly: !canEdit, minimap: { enabled: false }, scrollBeyondLastLine: false, fontSize: 14, padding: { top: 12 } }} /></div>
    <div className="flex shrink-0 cursor-row-resize items-center justify-center border-y border-white/10 bg-[#191b1e] py-1"><input aria-label="Adjust output panel height" type="range" min={90} max={280} value={outputHeight} onChange={(event) => setOutputHeight(Number(event.target.value))} className="h-1 w-28 accent-green-400" /></div>
    <section style={{ height: outputHeight }} className="shrink-0 overflow-auto px-4 py-2.5 text-sm">
      <div className="mb-1 flex items-center justify-between"><h3 className="font-semibold">Output</h3>{execution?.durationMs !== undefined && <span className="text-xs text-gray-500">{execution.durationMs} ms</span>}</div>
      {running ? <p className="text-xs text-amber-300">Executing shared code…</p> : execution ? <>
        <p className={`text-xs ${execution.status === "completed" && execution.exitCode === 0 ? "text-green-400" : "text-red-300"}`}>{execution.status === "running" ? "Executing…" : `Process ${execution.exitCode === 0 ? "exited" : "finished"} with code ${execution.exitCode ?? "—"}`}</p>
        {execution.stdout && <pre className="mt-2 whitespace-pre-wrap break-words text-xs text-gray-200">{execution.stdout}</pre>}
        {execution.stderr && <pre className="mt-2 whitespace-pre-wrap break-words text-xs text-red-300">{execution.stderr}</pre>}
        {!execution.stdout && !execution.stderr && execution.exitCode === 0 && <p className="mt-1 text-xs text-gray-500">No output</p>}
      </> : <p className="text-xs text-gray-500">Run the shared program to see its output.</p>}
    </section>
  </div>;
}
