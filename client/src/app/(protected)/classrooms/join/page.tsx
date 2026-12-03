"use client";

import { joinClassroomApi } from "@/apis/classroomApi";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useMutation } from "@tanstack/react-query";
import { ArrowLeft, DoorOpen } from "lucide-react";
import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { useSocket } from "@/context/SocketContext";

export default function JoinClassroomPage() {
  const router = useRouter();
  const { socket } = useSocket();
  const [code, setCode] = useState("");
  const [pendingClassroom, setPendingClassroom] = useState<{ _id: string; name: string } | null>(null);
  const [rejected, setRejected] = useState(false);
  const join = useMutation({
    mutationFn: joinClassroomApi,
    onSuccess: (result) => {
      if (result.status === "accepted" && result.classroom?._id) router.push(`/classrooms/${result.classroom._id}`);
      else setPendingClassroom(result.classroom ? { _id: result.classroom._id, name: result.classroom.name } : null);
    },
    onError: (error: { response?: { data?: { message?: string } } }) => toast.error(error.response?.data?.message || "Could not join this classroom."),
  });
  useEffect(() => {
    const url = new URL(window.location.href);
    const queryCode = url.searchParams.get("code") || "";
    setCode(queryCode.toUpperCase());
  }, []);
  useEffect(() => {
    if (!socket) return;
    const approved = (payload: { classroomId?: string }) => { if (payload.classroomId) router.push(`/classrooms/${payload.classroomId}`); };
    const denied = () => { setPendingClassroom(null); setRejected(true); };
    socket.on("classroom:join-approved", approved);
    socket.on("classroom:join-rejected", denied);
    return () => { socket.off("classroom:join-approved", approved); socket.off("classroom:join-rejected", denied); };
  }, [socket, router]);
  const submit = (event: FormEvent) => { event.preventDefault(); if (code.trim()) { setRejected(false); join.mutate(code.trim()); } };

  return <main className="dark flex min-h-screen items-center justify-center bg-[#1b1d20] px-5 text-white">
    <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#202226] p-7 shadow-2xl">
      <Link href="/classrooms" className="mb-7 inline-flex items-center gap-2 text-sm text-gray-400 hover:text-white"><ArrowLeft className="h-4 w-4" />Classrooms</Link>
      <span className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-white/10"><DoorOpen /></span>
      <h1 className="text-2xl font-semibold">Join a classroom</h1>
      <p className="mt-2 text-sm text-gray-400">Enter the code from your teacher or open their invitation link.</p>
      <form onSubmit={submit} className="mt-6 grid gap-3"><label className="grid gap-1.5 text-sm">Classroom code<Input required autoFocus value={code} onChange={(event) => setCode(event.target.value.toUpperCase())} placeholder="e.g. HT82KX" /></label><Button type="submit" disabled={join.isPending || !code.trim()}>{join.isPending ? "Checking…" : "Continue"}</Button></form>
      {pendingClassroom && <div className="mt-5 rounded-lg border border-amber-400/30 bg-amber-400/5 p-4 text-sm"><p className="font-medium text-amber-200">Waiting for approval</p><p className="mt-1 text-gray-300">Your request to join {pendingClassroom.name} was sent. You’ll enter automatically when your teacher approves.</p></div>}
      {rejected && <p className="mt-4 text-sm text-red-300">The teacher declined this request. You can contact them if you think this was a mistake.</p>}
    </div>
  </main>;
}
