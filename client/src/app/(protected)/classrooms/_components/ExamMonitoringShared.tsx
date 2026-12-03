"use client";
import { ExamCase, JsonValue, examValue, examInputs } from "@/apis/classroomExamApi";
import { toast } from "sonner";
import { useCallback, useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track } from "livekit-client";
import { useSocket } from "@/context/SocketContext";
import API from "@/lib/axiosInstance";
export type TestResult = {
    input?: string;
    arguments?: JsonValue[];
    expectedOutput: JsonValue;
    actualOutput?: string;
    actualValue?: JsonValue;
    errorKind?: string;
    durationMs: number;
    passed: boolean;
    error?: string;
};
export type Evaluation = {
    outcome: string;
    submissionCount?: number; submissionId?: string; submissionRevision?: number; answerRevision?: number; codeHash?: string; stale?: boolean; terminal?: boolean; retryable?: boolean; legacy?: boolean;
    code?: string;
    hiddenPassed?: number;
    hiddenTotal?: number;
    evaluation?: "manual" | "test-cases" | "combined";
    submittedAt?: string;
    feedback?: string;
    error?: string;
    processing?: string;
    tests: TestResult[];
};
export const base = (id: string) => `/classrooms/${id}/exam/workspace`;
export const examPrimaryButton = "bg-emerald-400 text-slate-950 hover:bg-emerald-300";
export const message = (e: unknown) => (e as {
    response?: {
        data?: {
            message?: string;
        };
    };
}).response?.data?.message || (e instanceof Error ? e.message : "Exam request failed");
export function useExamMedia(id: string, target?: string) {
    const room = useRef<Room | null>(null);
    const streams = useRef<MediaStream[]>([]);
    const generation = useRef(0);
    const [connected, setConnected] = useState(false);
    const [busy, setBusy] = useState(false);
    const [feeds, setFeeds] = useState<{
        track: MediaStreamTrack;
        source: string;
    }[]>([]);
    const stop = useCallback(() => {
        generation.current++;
        streams.current.forEach(stream => stream.getTracks().forEach(track => track.stop()));
        streams.current = [];
        if (room.current)
            void room.current.disconnect();
        room.current = null;
        setConnected(false);
        setBusy(false);
        setFeeds([]);
    }, []);
    useEffect(() => stop, [id, target, stop]);
    const connect = useCallback(async () => {
        stop();
        const version = generation.current;
        setBusy(true);
        const keep = (stream: MediaStream) => {
            if (generation.current !== version) {
                stream.getTracks().forEach(t => t.stop());
                throw new Error("Session closed");
            }
            streams.current.push(stream);
            stream.getVideoTracks().forEach(t => t.addEventListener("ended", stop, { once: true }));
            return stream.getVideoTracks()[0];
        };
        try {
            const screen = target ? null : keep(await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false }));
            const camera = target ? null : keep(await navigator.mediaDevices.getUserMedia({ video: true, audio: false }));
            const { data } = await API.post(base(id) + "/media", target ? { target } : {});
            if (version !== generation.current)
                return;
            const current = new Room();
            room.current = current;
            current.on(RoomEvent.TrackSubscribed, (t, publication) => setFeeds(f => [...f.filter(item => item.track.id !== t.mediaStreamTrack.id), { track: t.mediaStreamTrack, source: publication.source }]));
            current.on(RoomEvent.TrackUnsubscribed, t => setFeeds(f => f.filter(item => item.track !== t.mediaStreamTrack)));
            current.on(RoomEvent.Disconnected, () => { if (generation.current === version)
                stop(); });
            const subscribe = (publication: import("livekit-client").RemoteTrackPublication, participant: import("livekit-client").RemoteParticipant) => {
                if (target && participant.identity === target && [Track.Source.Camera, Track.Source.ScreenShare].includes(publication.source))
                    publication.setSubscribed(true);
            };
            current.on(RoomEvent.TrackPublished, subscribe);
            current.on(RoomEvent.Reconnecting, () => setConnected(false));
            current.on(RoomEvent.Reconnected, () => setConnected(true));
            await current.connect(data.data.url, data.data.token, { autoSubscribe: false });
            if (target)
                current.remoteParticipants.forEach(participant => participant.trackPublications.forEach(publication => subscribe(publication, participant)));
            if (generation.current !== version) {
                await current.disconnect();
                return;
            }
            if (screen && camera) {
                await current.localParticipant.publishTrack(screen, { source: Track.Source.ScreenShare });
                await current.localParticipant.publishTrack(camera, { source: Track.Source.Camera });
            }
            if (generation.current === version)
                setConnected(true);
        }
        catch (e) {
            if (generation.current === version) {
                stop();
                toast.error(message(e));
            }
        }
        finally {
            if (generation.current === version)
                setBusy(false);
        }
    }, [id, target, stop]);
    return { connect, stop, connected, busy, feeds };
}
export function useExamUpdates(id: string, refresh: () => Promise<unknown>) {
    const { socket } = useSocket();
    useEffect(() => {
        if (!socket)
            return;
        const update = (event: {
            classroomId: string;
        }) => { if (event.classroomId === id)
            void refresh(); };
        socket.on("exam:progress", update);
        return () => { socket.off("exam:progress", update); };
    }, [id, socket, refresh]);
}
export function Feed({ track }: {
    track: MediaStreamTrack;
}) {
    const video = useRef<HTMLVideoElement>(null);
    useEffect(() => { const el = video.current; if (el)
        el.srcObject = new MediaStream([track]); return () => { if (el)
        el.srcObject = null; }; }, [track]);
    return <video className="w-full rounded bg-black" autoPlay muted playsInline ref={video}/>;
}
export function TestResults({tests,cases,running=false}:{tests:TestResult[];cases?:ExamCase[];running?:boolean}) {
  const list=cases?.length?cases:tests;
  return <div className="space-y-3">{list.map((test,i)=>{
    const result=tests[i],state=result?(result.passed?'Passed':'Failed'):running?(i===tests.length?'Running':'Queued'):'Not run';
    const legacy=test.arguments===undefined;
    const fields=[[legacy?'Input (historical)':'Input',legacy?test.input:examInputs(test.arguments!)],[legacy?'Expected output (historical)':'Expected return value',legacy?String(test.expectedOutput):examValue(test.expectedOutput)],[legacy?'Actual output (historical)':'Actual return value',result?(legacy?result.actualOutput:examValue(result.actualValue)):'—']];
    return <details key={i} open className="overflow-hidden rounded-lg border border-white/10 bg-black/10 text-xs"><summary className="cursor-pointer px-4 py-3"><span className={state==='Passed'?'text-emerald-300':state==='Failed'?'text-rose-300':'text-slate-400'}>Public test {i+1} · {state}</span>{result&&<span className="ml-3 text-slate-500">{result.durationMs} ms</span>}</summary><div className="grid gap-3 border-t border-white/5 p-4 sm:grid-cols-3">{fields.map(([label,value])=><div className="min-w-0" key={label}><p className="mb-2 text-slate-500">{label}</p><pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-white/5 p-3 font-mono text-slate-200">{value||'(empty)'}</pre></div>)}</div>{result?.error&&<pre role="alert" className="max-h-48 overflow-auto whitespace-pre-wrap break-words border-t border-rose-400/10 bg-rose-400/5 p-4 text-rose-300">{result.errorKind?result.errorKind+': ':''}{result.error}</pre>}</details>;
  })}</div>;
}
export function ExamTimer({ endsAt, serverTime, ended = false }: {
    endsAt?: string | null;
    serverTime: string;
    ended?: boolean;
}) {
    const [remaining, setRemaining] = useState<number | null>(null);
    useEffect(() => {
        if (!endsAt)
            return;
        const origin = performance.now(), initial = Math.max(0, Date.parse(endsAt) - Date.parse(serverTime));
        const tick = () => setRemaining(Math.max(0, Math.ceil((initial - performance.now() + origin) / 1000)));
        const first = setTimeout(tick, 0);
        const interval = setInterval(tick, 1000);
        return () => { clearTimeout(first); clearInterval(interval); };
    }, [endsAt, serverTime]);
    return <p role="timer" className="font-mono">{ended ? "Exam ended" : !endsAt ? "Untimed exam" : remaining === null ? "Synchronizing timer…" : Math.floor(remaining / 60) + ":" + String(remaining % 60).padStart(2, "0") + " remaining"}</p>;
}
