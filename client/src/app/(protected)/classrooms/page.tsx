"use client";

import { createClassroomApi, listClassroomsApi, joinClassroomApi, Classroom, ClassroomJoinPolicy } from "@/apis/classroomApi";
import Navbar from "@/components/ui/navbar";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowRight, BookOpen, Plus, UsersRound, DoorOpen, CircleDot, History } from "lucide-react";
import Link from "next/link";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { useRouter } from "next/navigation";
import { useSocket } from "@/context/SocketContext";
import { useEffect } from "react";

const cardClass = "rounded-xl border border-white/15 bg-[#202226] p-5 transition-colors hover:border-white/30";

export default function ClassroomsPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { socket } = useSocket();
  const { data: classrooms = [], isLoading, error } = useQuery({ queryKey: ["classrooms"], queryFn: listClassroomsApi });
  const [showCreate, setShowCreate] = useState(false);
  const [showJoin, setShowJoin] = useState(false);
  const [name, setName] = useState("");
  const [topic, setTopic] = useState("");
  const [language, setLanguage] = useState("JavaScript");
  const [maxParticipants, setMaxParticipants] = useState("30");
  const [joinPolicy, setJoinPolicy] = useState<ClassroomJoinPolicy>("automatic");
  const [joinCode, setJoinCode] = useState("");
  const [waitingClassroom, setWaitingClassroom] = useState<Classroom | null>(null);

  useEffect(() => {
    if (!socket) return;
    const approved = (payload: { classroomId?: string }) => {
      void queryClient.invalidateQueries({ queryKey: ["classrooms"] });
      if (payload.classroomId) router.push(`/classrooms/${payload.classroomId}`);
    };
    const rejected = () => { setWaitingClassroom(null); toast.error("The teacher declined your join request."); };
    socket.on("classroom:join-approved", approved);
    socket.on("classroom:join-rejected", rejected);
    return () => { socket.off("classroom:join-approved", approved); socket.off("classroom:join-rejected", rejected); };
  }, [socket, queryClient, router]);

  const create = useMutation({
    mutationFn: createClassroomApi,
    onSuccess: ({ classroom }) => {
      void queryClient.invalidateQueries({ queryKey: ["classrooms"] });
      router.push(`/classrooms/${classroom._id}`);
    },
    onError: () => toast.error("Could not create the classroom."),
  });
  const join = useMutation({
    mutationFn: joinClassroomApi,
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ["classrooms"] });
      if (result.status === "accepted" && result.classroom?._id) router.push(`/classrooms/${result.classroom._id}`);
      else {
        setWaitingClassroom(result.classroom || null);
        toast.success("Your request was sent. You can enter when the teacher approves it.");
      }
    },
    onError: (error: { response?: { data?: { message?: string } } }) => toast.error(error.response?.data?.message || "Could not join the classroom."),
  });

  const submitCreate = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    create.mutate({ name: name.trim(), topic: topic.trim() || undefined, language, maxParticipants: Number(maxParticipants), joinPolicy });
  };
  const submitJoin = (event: FormEvent) => {
    event.preventDefault();
    if (joinCode.trim()) join.mutate(joinCode.trim());
  };
  const active = classrooms.filter((classroom) => classroom.status === "active");
  const ended = classrooms.filter((classroom) => classroom.status === "ended");

  return <div className="dark min-h-screen bg-[#1b1d20] text-white">
    <Navbar />
    <main className="mx-auto max-w-6xl px-5 py-8 md:px-8">
      <div className="mb-7 flex flex-wrap items-end justify-between gap-4">
        <div><p className="mb-1 text-sm text-gray-400">Your teaching space</p><h1 className="text-3xl font-semibold">Classrooms</h1></div>
        <Link href="/dashboard" className="text-sm text-gray-400 hover:text-white">Back to dashboard</Link>
      </div>

      <div className="mb-8 grid gap-4 sm:grid-cols-2">
        <button onClick={() => { setShowCreate((value) => !value); setShowJoin(false); setWaitingClassroom(null); }} className={`${cardClass} flex min-h-28 items-center gap-4 text-left`}>
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/10"><Plus /></span><span><strong className="block">Create classroom</strong><span className="mt-1 block text-sm text-gray-400">Host a live class</span></span>
        </button>
        <button onClick={() => { setShowJoin((value) => !value); setShowCreate(false); setWaitingClassroom(null); }} className={`${cardClass} flex min-h-28 items-center gap-4 text-left`}>
          <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-white/10"><DoorOpen /></span><span><strong className="block">Join classroom</strong><span className="mt-1 block text-sm text-gray-400">Enter a class code</span></span>
        </button>
      </div>

      {showCreate && <form onSubmit={submitCreate} className="mb-8 grid gap-4 rounded-xl border border-white/15 bg-[#202226] p-5 sm:grid-cols-2">
        <div className="sm:col-span-2"><h2 className="text-lg font-semibold">Create classroom</h2><p className="text-sm text-gray-400">Your classroom becomes active as soon as it is created.</p></div>
        <label className="grid gap-1.5 text-sm">Classroom name<Input required maxLength={100} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Data Structures" /></label>
        <label className="grid gap-1.5 text-sm">Topic (optional)<Input maxLength={160} value={topic} onChange={(event) => setTopic(event.target.value)} placeholder="e.g. Hash tables" /></label>
        <label className="grid gap-1.5 text-sm">Programming language<select className="h-10 rounded-md border border-white/15 bg-[#17191c] px-3" value={language} onChange={(event) => setLanguage(event.target.value)}><option>JavaScript</option><option>TypeScript</option><option>Python</option><option>Java</option><option>C++</option><option>Go</option></select></label>
        <label className="grid gap-1.5 text-sm">Maximum students<Input type="number" min={1} max={1000} required value={maxParticipants} onChange={(event) => setMaxParticipants(event.target.value)} /></label>
        <label className="grid gap-1.5 text-sm sm:col-span-2">Joining permission<select className="h-10 rounded-md border border-white/15 bg-[#17191c] px-3" value={joinPolicy} onChange={(event) => setJoinPolicy(event.target.value as ClassroomJoinPolicy)}><option value="automatic">Anyone with the classroom code</option><option value="approval">Teacher approval required</option></select></label>
        <div className="flex gap-3 sm:col-span-2"><Button type="submit" disabled={create.isPending || !name.trim()}>{create.isPending ? "Creating…" : "Create and enter"}</Button><Button type="button" variant="outline" onClick={() => setShowCreate(false)}>Cancel</Button></div>
      </form>}

      {showJoin && <form onSubmit={submitJoin} className="mb-8 flex flex-wrap items-end gap-3 rounded-xl border border-white/15 bg-[#202226] p-5">
        <label className="grid min-w-64 flex-1 gap-1.5 text-sm">Classroom code<Input autoFocus required value={joinCode} onChange={(event) => setJoinCode(event.target.value.toUpperCase())} placeholder="Enter classroom code" autoCapitalize="characters" /></label>
        <Button type="submit" disabled={join.isPending || !joinCode.trim()}>{join.isPending ? "Joining…" : "Join classroom"}<ArrowRight className="ml-2 h-4 w-4" /></Button>
        {waitingClassroom && <p className="w-full text-sm text-amber-300">Request pending for {waitingClassroom.name}. Keep this page open; the class will appear here after approval.</p>}
      </form>}

      {isLoading ? <p className="py-8 text-gray-400">Loading classrooms…</p> : error ? <p className="py-8 text-red-300">Could not load your classrooms. Refresh to try again.</p> : <>
        <section className="mb-9"><h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><CircleDot className="h-4 w-4 text-green-400" />Active classrooms</h2>
          {active.length ? <div className="grid gap-3">{active.map((classroom) => <Link key={classroom._id} href={`/classrooms/${classroom._id}`} className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">{classroom.name}</h3><p className="mt-1 text-sm text-gray-400">{classroom.topic ? `${classroom.topic} · ` : ""}{classroom.language} · Up to {classroom.maxParticipants} students</p></div><span className="rounded-full bg-green-500/15 px-3 py-1 text-xs font-medium text-green-300">Live</span></div>
          </Link>)}</div> : <div className="rounded-xl border border-dashed border-white/15 px-5 py-8 text-center text-sm text-gray-400">No active classrooms yet. Create one or join with a classroom code.</div>}
        </section>
        <section><h2 className="mb-3 flex items-center gap-2 text-lg font-semibold"><History className="h-4 w-4 text-gray-400" />Previous classrooms</h2>
          {ended.length ? <div className="grid gap-3">{ended.map((classroom) => <Link key={classroom._id} href={`/classrooms/${classroom._id}`} className={cardClass}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="font-semibold">{classroom.name}</h3><p className="mt-1 text-sm text-gray-400">{new Date(classroom.endedAt || classroom.updatedAt).toLocaleDateString()} · Completed</p></div><span className="inline-flex items-center gap-2 text-sm text-gray-400"><BookOpen className="h-4 w-4" />View report</span></div>
          </Link>)}</div> : <div className="rounded-xl border border-dashed border-white/15 px-5 py-8 text-center text-sm text-gray-400">Ended classrooms will appear here.</div>}
        </section>
      </>}
      <div className="mt-8 flex items-center gap-2 text-xs text-gray-500"><UsersRound className="h-4 w-4" />Students can join any time while the classroom is active and unlocked.</div>
    </main>
  </div>;
}
