"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Send } from "lucide-react";
import { ClassroomMessage, getClassroomMessagesApi, sendClassroomMessageApi } from "@/apis/classroomApi";
import { useSocket } from "@/context/SocketContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { toast } from "sonner";

export default function ClassroomChatPanel({ classroomId, canSend, isEnded, isVisible = true, typingNames = [] }: { classroomId: string; canSend: boolean; isEnded: boolean; isVisible?: boolean; typingNames?: string[] }) {
  const { socket } = useSocket();
  const client = useQueryClient();
  const key = useMemo(() => ["classroom-messages", classroomId] as const, [classroomId]);
  const { data = [], isLoading, refetch } = useQuery({ queryKey: key, queryFn: () => getClassroomMessagesApi(classroomId) });
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const scrollArea = useRef<HTMLDivElement>(null);
  const lastTyping = useRef(0);
  const notifyTyping = (typing: boolean) => {
    if (typing && Date.now() - lastTyping.current < 2000) return;
    lastTyping.current = Date.now(); socket?.emit("classroom:chat:typing", { classroomId, typing });
  };

  useEffect(() => {
    if (!isVisible) return;
    const frame = requestAnimationFrame(() => {
      const element = scrollArea.current;
      if (element) element.scrollTop = element.scrollHeight;
    });
    return () => cancelAnimationFrame(frame);
  }, [data, isVisible]);

  useEffect(() => {
    const add = (message: ClassroomMessage) => {
      if (message.classroomId !== classroomId) return;
      client.setQueryData<ClassroomMessage[]>(key, (current = []) => current.some((item) => item._id === message._id) ? current : [...current, message].slice(-100));
    };
    const reconnect = () => { void refetch(); };
    socket?.on("classroom:message:new", add);
    socket?.on("connect", reconnect);
    return () => { socket?.off("classroom:message:new", add); socket?.off("connect", reconnect); };
  }, [socket, classroomId, client, key, refetch]);

  const send = async () => {
    const content = text.trim();
    if (!content || !canSend || isEnded || sending) return;
    notifyTyping(false); setText(""); setSending(true);
    try {
      const message = await sendClassroomMessageApi(classroomId, content);
      client.setQueryData<ClassroomMessage[]>(key, (current = []) => current.some((item) => item._id === message._id) ? current : [...current, message].slice(-100));
    } catch (error) {
      const e = error as { response?: { data?: { message?: string } } };
      toast.error(e.response?.data?.message || "Message could not be sent.");
      setText((current) => current || content);
    } finally { setSending(false); }
  };

  return <div className="flex min-h-0 flex-1 flex-col">
    <div ref={scrollArea} aria-label="Classroom messages" role="log" aria-live="polite" className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain py-4">
      {isLoading ? <p className="text-sm text-gray-400">Loading messages…</p> : data.length === 0 ? <p className="text-center text-sm text-gray-400">No messages yet.</p> : data.map((message) => <article key={message._id} className="flex items-start gap-2.5">
        <Avatar className="mt-0.5 size-8"><AvatarImage src={message.senderAvatar} alt={message.senderName} className="object-cover" /><AvatarFallback className="bg-slate-700 text-xs text-white">{message.senderName.split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase()}</AvatarFallback></Avatar>
        <div className="min-w-0 flex-1 rounded-lg bg-white/[0.04] px-3 py-2">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1"><span className="break-words text-xs font-semibold text-gray-100">{message.senderName}</span>{message.role === "teacher" && <span className="rounded bg-emerald-400/10 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">Teacher</span>}<time className="ml-auto shrink-0 text-[10px] text-gray-400" dateTime={message.createdAt}>{new Date(message.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></div>
          <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-gray-200">{message.content}</p>
        </div>
      </article>)}
    </div>
    {typingNames.length > 0 && <p role="status" className="py-2 text-xs text-emerald-300">{typingNames.join(", ")} {typingNames.length === 1 ? "is" : "are"} typing<span className="motion-safe:animate-pulse">...</span></p>}
    {isEnded ? <p className="border-t border-white/10 py-3 text-xs text-gray-400">Chat is closed because this classroom has ended.</p> : !canSend ? <p className="border-t border-white/10 py-3 text-xs text-amber-200">The teacher has disabled student messaging.</p> : <form className="flex shrink-0 gap-2 border-t border-white/10 py-3" onSubmit={(event) => { event.preventDefault(); void send(); }}><Input aria-label="Message" value={text} maxLength={4000} onBlur={() => notifyTyping(false)} onChange={(event) => { setText(event.target.value); notifyTyping(Boolean(event.target.value.trim())); }} placeholder="Write a message…" className="h-10 border-white/15 bg-[#17191c] text-white placeholder:text-gray-500" /><Button type="submit" size="icon" aria-label="Send message" disabled={!text.trim() || sending} className="size-10 bg-emerald-500 text-slate-950 hover:bg-emerald-400"><Send className="h-4 w-4" /></Button></form>}
  </div>;
}
