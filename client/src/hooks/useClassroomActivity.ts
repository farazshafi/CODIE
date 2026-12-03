"use client";
import { useEffect, useRef, useState } from "react";
import { useSocket } from "@/context/SocketContext";
import { ClassroomMessage } from "@/apis/classroomApi";
import { toast } from "sonner";

type CallMember = { sid: string; userId: string; userName: string };
export function useClassroomActivity(classroomId: string, userId: string | undefined, chatVisible: boolean, ended: boolean) {
  const { socket } = useSocket();
  const [unread, setUnread] = useState(0);
  const [typing, setTyping] = useState<Record<string, { name: string; expires: number }>>({});
  const [callMembers, setCallMembers] = useState<CallMember[]>([]);
  const visible = useRef(chatVisible); visible.current = chatVisible;
  const seen = useRef(new Set<string>());
  useEffect(() => { setUnread(0); setTyping({}); setCallMembers([]); seen.current.clear(); }, [classroomId]);
  useEffect(() => { if (chatVisible) setUnread(0); }, [chatVisible]);
  useEffect(() => {
    if (!socket || ended) { setCallMembers([]); setTyping({}); return; }
    let disposed = false;
    let lastCount = 0;
    let request = 0;
    const updateMembers = (participants: CallMember[], notify: boolean) => {
      setCallMembers(participants);
      if (notify && lastCount === 0 && participants.length && !participants.some((member) => member.userId === userId)) {
        toast.info(participants[0].userName + " started a classroom call");
      }
      lastCount = participants.length;
    };
    const refresh = (notify = false) => {
      if (!socket.connected) return;
      const sequence = ++request;
      socket.timeout(8000).emit("classroom:media:status", { classroomId }, (error: Error | null, state: { ok?: boolean; participants?: CallMember[] }) => {
        if (disposed || sequence !== request || error || !state?.ok) return;
        updateMembers(state.participants ?? [], notify);
      });
    };
    const message = (data: ClassroomMessage) => {
      if (data.classroomId !== classroomId || seen.current.has(data._id)) return;
      seen.current.add(data._id);
      if (seen.current.size > 500) seen.current.delete(seen.current.values().next().value!);
      if (data.userId !== userId && !visible.current) setUnread((value) => value + 1);
      setTyping((current) => { const next = { ...current }; delete next[data.userId]; return next; });
    };
    const onTyping = (data: { classroomId: string; userId: string; userName: string; typing: boolean }) => {
      if (data.classroomId !== classroomId || data.userId === userId) return;
      setTyping((current) => { const next = { ...current }; if (data.typing) next[data.userId] = { name: data.userName, expires: Date.now() + 4000 }; else delete next[data.userId]; return next; });
    };
    const activity = (data: { classroomId: string; participants: CallMember[] }) => {
      if (data.classroomId !== classroomId) return;
      ++request;
      updateMembers(data.participants, true);
    };
    const disconnected = () => { ++request; lastCount = 0; setCallMembers([]); setTyping({}); };
    const onEnded = () => { ++request; setCallMembers([]); setTyping({}); };
    const initial = () => { refresh(); };
    socket.on("classroom:message:new", message); socket.on("classroom:chat:typing", onTyping); socket.on("classroom:media:activity", activity);
    socket.on("connect", initial); socket.on("disconnect", disconnected); socket.on("classroom:ended", onEnded); socket.on("classroom:state", initial);
    if (socket.connected) refresh();
    const statusTimer = setInterval(() => refresh(true), 30000);
    const timer = setInterval(() => setTyping((current) => {
      const next = Object.fromEntries(Object.entries(current).filter(([, value]) => value.expires > Date.now()));
      return Object.keys(next).length === Object.keys(current).length ? current : next;
    }), 1000);
    return () => {
      disposed = true; clearInterval(timer); clearInterval(statusTimer);
      socket.off("classroom:message:new", message); socket.off("classroom:chat:typing", onTyping); socket.off("classroom:media:activity", activity);
      socket.off("connect", initial); socket.off("disconnect", disconnected); socket.off("classroom:ended", onEnded); socket.off("classroom:state", initial);
    };
  }, [socket, classroomId, userId, ended]);
  return { unread, typingNames: Object.values(typing).map((value) => value.name), callMembers };
}
