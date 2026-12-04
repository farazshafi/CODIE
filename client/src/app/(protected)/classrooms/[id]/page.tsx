"use client";

import {
  ClassroomParticipant,
  ClassroomMediaPermissions,
  ClassroomMediaSource,
  ClassroomSnapshot,
  getClassroomApi,
  manageParticipantApi,
  updateClassroomSettingsApi,
  leaveClassroomApi,
  endClassroomApi,
  setClassroomPermissionApi,
  setManyClassroomPermissionsApi,
  setClassroomMediaPermissionApi,
} from "@/apis/classroomApi";
import ClassroomConfirmation from "../_components/ClassroomConfirmation";
import TeachingWorkspace from "../_components/TeachingWorkspace";
import PracticeWorkspace from "../_components/PracticeWorkspace";
import ClassroomChatPanel from "../_components/ClassroomChatPanel";
import ClassroomMediaPanel from "../_components/ClassroomMediaPanel";
import ClassroomExamPanel, { classroomExamQueryKey, examError } from "../_components/ClassroomExamPanel";
import { prepareClassroomExamApi } from "@/apis/classroomExamApi";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useClassroomActivity } from "@/hooks/useClassroomActivity";
import { useSocket } from "@/context/SocketContext";
import { useUserStore } from "@/stores/userStore";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  MoreHorizontal,
  Copy,
  DoorOpen,
  LockKeyhole,
  LockKeyholeOpen,
  PanelRightClose,
  PanelRightOpen,
  MessageSquare,
  Video,
  Settings2,
  UsersRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FormEvent, useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

const userIdOf = (participant: ClassroomParticipant) =>
  typeof participant.userId === "string" ? participant.userId : participant.userId?._id;
const nameOf = (participant: ClassroomParticipant) =>
  typeof participant.userId === "string" ? "Participant" : participant.userId?.name || "Participant";
const avatarOf = (participant: ClassroomParticipant) =>
  typeof participant.userId === "string" ? undefined : participant.userId?.avatarUrl || participant.userId?.avatar;

export default function ClassroomPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const user = useUserStore((state) => state.user);
  const { socket } = useSocket();
  const queryClient = useQueryClient();
  const queryKey = useMemo(() => ["classroom", id] as const, [id]);
  const { data, isLoading, error, refetch } = useQuery({
    queryKey,
    queryFn: () => getClassroomApi(id),
    enabled: !!id,
    refetchInterval: 15000,
  });

  const [maxParticipants, setMaxParticipants] = useState("");
  const [joinPolicy, setJoinPolicy] = useState<"automatic" | "approval">("automatic");
  const [isLocked, setIsLocked] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(true);
  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [copied, setCopied] = useState<"code" | "link" | null>(null);
  const [selectedPanel, setActivePanel] = useState<"participants" | "chat" | "video">("participants");
  const [selectedStudents, setSelectedStudents] = useState<string[]>([]);
  const [isSelectingStudents, setIsSelectingStudents] = useState(false);
  const [allowStudentMessages, setAllowStudentMessages] = useState(true);
  const [confirmEnd,setConfirmEnd]=useState(false);
  const [isExamPreparationOpen, setIsExamPreparationOpen] = useState(false);
  const [isPracticeOpen, setIsPracticeOpen] = useState(false);
  const [hasOpenedPractice, setHasOpenedPractice] = useState(false);

  const isTeacher = data?.classroom.ownerId === user?.id;
  const currentParticipant = data?.participants.find((participant) => userIdOf(participant) === user?.id);
  const accepted = data?.participants.filter((participant) => participant.status === "accepted") || [];
  const pending = data?.participants.filter((participant) => participant.status === "pending") || [];
  const isEnded = data?.classroom.status === "ended";
  const inExam = Boolean(data?.classroom.examPhase === "started" || data?.classroom.mode === "exam");
  const [examParticipantsOpen, setExamParticipantsOpen] = useState(false);
  const sidebarOpen = inExam ? examParticipantsOpen : isSidebarOpen;
  const changeSidebar = (open: boolean) => inExam ? setExamParticipantsOpen(open) : setIsSidebarOpen(open);
  const activePanel = inExam ? "participants" : selectedPanel;
  const { unread, typingNames, callMembers } = useClassroomActivity(id, user?.id, isSidebarOpen && activePanel === "chat", isEnded || inExam);

  useEffect(() => {
    if (!data || !socket) return;
    setMaxParticipants(String(data.classroom.maxParticipants));
    setJoinPolicy(data.classroom.joinPolicy);
    setIsLocked(data.classroom.isLocked);
    setAllowStudentMessages(data.classroom.allowStudentMessages !== false);
    const subscribe = () => socket.emit("classroom:subscribe", { classroomId: id }, (result: { ok?: boolean; error?: string }) => {
      if (!result?.ok) toast.error(result?.error || "Could not connect to the classroom.");
    });
    const refresh = () => {
      void refetch();
      void queryClient.invalidateQueries({ queryKey: ["classrooms"] });
    };
    const updateParticipant = (userId: string, fields: Partial<ClassroomParticipant>) => {
      queryClient.setQueryData<ClassroomSnapshot>(queryKey, (snapshot) => snapshot && ({ ...snapshot,
        participants: snapshot.participants.map((participant) => userIdOf(participant) === userId ? { ...participant, ...fields } : participant),
      }));
    };
    const presence = (isOnline: boolean) => (event: { classroomId: string; userId?: string }) => {
      if (event.classroomId !== id) return;
      if (event.userId) updateParticipant(event.userId, { isOnline });
      else refresh();
    };
    const joined = presence(true);
    const left = presence(false);
    const mediaPermission = (event: { classroomId: string; userId: string; canPublishMedia: boolean; mediaPermissions: ClassroomMediaPermissions }) => {
      if (event.classroomId === id) updateParticipant(event.userId, { canPublishMedia: event.canPublishMedia, mediaPermissions: event.mediaPermissions });
    };
    const examUpdated = (event: { classroomId: string }) => {
      if (event.classroomId !== id) return;
      void queryClient.invalidateQueries({ queryKey: classroomExamQueryKey(id) });
      refresh();
    };
    const ended = () => { examUpdated({ classroomId: id }); toast("This classroom has ended."); };
    const removed = (payload: { participant?: ClassroomParticipant }) => {
      if (payload.participant && userIdOf(payload.participant) === user?.id) router.push("/classrooms");
      refresh();
    };
    socket.on("classroom:state", refresh);
    socket.on("classroom:join-request", refresh);
    socket.on("classroom:join-approved", refresh);
    socket.on("classroom:join-rejected", refresh);
    socket.on("classroom:participant-joined", joined);
    socket.on("classroom:participant-left", left);
    socket.on("classroom:media-permission:updated", mediaPermission);
    socket.on("classroom:participant-removed", removed);
    socket.on("classroom:settings-updated", refresh);
    socket.on("classroom:exam:updated", examUpdated);
    socket.on("classroom:permission:updated", refresh);
    socket.on("connect", subscribe);
    socket.on("classroom:ended", ended);
    if (socket.connected) subscribe();
    return () => {
      if (socket.connected) socket.emit("classroom:unsubscribe", { classroomId: id });
      socket.off("classroom:state", refresh);
      socket.off("classroom:join-request", refresh);
      socket.off("classroom:join-approved", refresh);
      socket.off("classroom:join-rejected", refresh);
      socket.off("classroom:participant-joined", joined);
      socket.off("classroom:participant-left", left);
      socket.off("classroom:media-permission:updated", mediaPermission);
      socket.off("classroom:participant-removed", removed);
      socket.off("classroom:settings-updated", refresh);
      socket.off("classroom:exam:updated", examUpdated);
      socket.off("classroom:permission:updated", refresh);
      socket.off("connect", subscribe);
      socket.off("classroom:ended", ended);
    };
    // Subscribe once the authorized classroom snapshot is loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data?.classroom._id, socket, id]);

  const refreshQueries = () => {
    void queryClient.invalidateQueries({ queryKey });
    void queryClient.invalidateQueries({ queryKey: ["classrooms"] });
  };
  const prepareExam = useMutation({
    mutationFn: () => prepareClassroomExamApi(id),
    onSuccess: () => {
      setIsExamPreparationOpen(true);
      setIsInviteOpen(false);
      setIsSettingsOpen(false);
      if (window.matchMedia("(max-width: 767px)").matches) setIsSidebarOpen(false);
      refreshQueries();
    },
    onError: (error) => toast.error(examError(error, "Could not prepare the exam")),
  });
  const manage = useMutation({
    mutationFn: ({ targetUserId, action }: { targetUserId: string; action: "approve" | "reject" | "remove" }) =>
      manageParticipantApi(id, targetUserId, action),
    onSuccess: refreshQueries,
    onError: (err: { response?: { data?: { message?: string } } }) =>
      toast.error(err.response?.data?.message || "Could not update this participant."),
  });
  const updateSettings = useMutation({
    mutationFn: (settings: { maxParticipants?: number; joinPolicy?: "automatic" | "approval"; isLocked?: boolean; allowStudentMessages?: boolean }) =>
      updateClassroomSettingsApi(id, settings),
    onSuccess: (classroom) => {
      refreshQueries();
      setMaxParticipants(String(classroom.maxParticipants));
      setJoinPolicy(classroom.joinPolicy);
      setIsLocked(classroom.isLocked);
      setAllowStudentMessages(classroom.allowStudentMessages !== false);
      setIsSettingsOpen(false);
    },
    onError: (err: { response?: { data?: { message?: string } } }) =>
      toast.error(err.response?.data?.message || "Could not update classroom settings."),
  });
  const leave = useMutation({
    mutationFn: () => leaveClassroomApi(id),
    onSuccess: () => {
      socket?.emit("classroom:unsubscribe", { classroomId: id });
      router.push("/classrooms");
    },
    onError: () => toast.error("Could not leave the classroom."),
  });
  const end = useMutation({
    mutationFn: () => endClassroomApi(id),
    onSuccess: () => { setConfirmEnd(false); refreshQueries(); toast.success("Classroom ended."); },
    onError: (err: { response?: { data?: { message?: string } } }) =>
      toast.error(err.response?.data?.message || "Could not end the classroom."),
  });
  const setPermission = useMutation({ mutationFn: ({ targetUserId, permission }: { targetUserId: string; permission: "editor" | "viewer" }) => setClassroomPermissionApi(id, targetUserId, permission), onSuccess: refreshQueries, onError: () => toast.error("Could not update editing permission.") });
  const setMediaPermission = useMutation({ mutationFn: ({ targetUserId, source, allowed }: { targetUserId: string; source: ClassroomMediaSource; allowed: boolean }) => setClassroomMediaPermissionApi(id, targetUserId, source, allowed), onSuccess: refreshQueries, onError: () => toast.error("Could not update media permission.") });
  const setBulkPermission = useMutation({ mutationFn: (permission: "editor" | "viewer") => setManyClassroomPermissionsApi(id, selectedStudents, permission), onSuccess: () => { setSelectedStudents([]); refreshQueries(); }, onError: () => toast.error("Could not update editing permissions.") });

  const copy = async (value: string, type: "code" | "link") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(type);
      window.setTimeout(() => setCopied(null), 1600);
      toast.success(type === "code" ? "Classroom code copied." : "Invitation link copied.");
    } catch {
      toast.error("Clipboard access was unavailable.");
    }
  };

  if (isLoading) return <div className="flex h-dvh items-center justify-center bg-[#17191c] text-gray-300">Loading classroom…</div>;
  if (error || !data) return <main className="flex h-dvh flex-col items-center justify-center bg-[#17191c] px-5 text-center text-white dark">
    <h1 className="text-xl font-semibold">Classroom unavailable</h1>
    <p className="mt-2 max-w-md text-sm text-gray-400">It may have ended or you may no longer have access.</p>
    <Button asChild variant="outline" className="mt-5"><Link href="/classrooms"><ArrowLeft className="mr-2 h-4 w-4" />Back to classrooms</Link></Button>
  </main>;

  const inviteLink = typeof window !== "undefined"
    ? `${window.location.origin}/classrooms/join?code=${data.classroom.joinCode}`
    : "";
  const onSaveSettings = (event: FormEvent) => {
    event.preventDefault();
    const capacity = Number(maxParticipants);
    if (!Number.isInteger(capacity) || capacity < 1) {
      toast.error("Enter a valid maximum student count.");
      return;
    }
    updateSettings.mutate({ maxParticipants: capacity, joinPolicy, isLocked, allowStudentMessages });
  };

  const renderParticipant = (participant: ClassroomParticipant) => {
    const isCurrentUser = userIdOf(participant) === user?.id;
    const isTeacherMember = participant.role === "teacher";
    const initials = nameOf(participant).split(" ").map((part) => part[0]).join("").slice(0, 2).toUpperCase();
    const targetUserId = userIdOf(participant)!;
    return <div key={participant._id} className="flex items-start gap-3 border-b border-white/10 py-4 last:border-b-0">
      {isTeacher && isSelectingStudents && !isTeacherMember && participant.status === "accepted" && <input aria-label={`Select ${nameOf(participant)} for permission update`} type="checkbox" checked={selectedStudents.includes(targetUserId)} onChange={(event) => setSelectedStudents((current) => event.target.checked ? [...new Set([...current, targetUserId])] : current.filter((id) => id !== targetUserId))} className="mt-3 size-4 shrink-0 accent-emerald-400" />}
      <div className="relative shrink-0">
        <Avatar className="size-9"><AvatarImage src={avatarOf(participant)} alt={nameOf(participant)} className="object-cover" /><AvatarFallback className="bg-slate-700 text-xs text-white">{initials}</AvatarFallback></Avatar>
        <span className={`absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full border-2 border-[#202226] ${participant.isOnline ? "bg-green-400" : "bg-gray-500"}`} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="break-words text-sm font-medium leading-5 text-gray-100">{nameOf(participant)}{isCurrentUser ? " (you)" : ""}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-gray-400">
          {isTeacherMember && <span className="text-emerald-300">Teacher</span>}
          <span>{participant.status === "pending" ? "Awaiting approval" : participant.isOnline ? "Connected" : "Disconnected"}</span>
          {!isTeacherMember && participant.status === "accepted" && <span className="rounded bg-white/5 px-1.5 py-0.5">{participant.workspacePermission === "editor" ? "Can edit" : "View only"}</span>}
        </div>
        {isTeacher && !inExam && participant.status === "pending" && <div className="mt-3 flex gap-2">
          <Button size="sm" disabled={manage.isPending || isEnded} onClick={() => manage.mutate({ targetUserId, action: "approve" })}><Check className="size-3.5" />Accept</Button>
          <Button size="sm" variant="outline" disabled={manage.isPending || isEnded} onClick={() => manage.mutate({ targetUserId, action: "reject" })}><X className="size-3.5" />Decline</Button>
        </div>}
      </div>
      {isTeacher && !isTeacherMember && !isEnded && !inExam && participant.status === "accepted" && <DropdownMenu>
        <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-8 text-gray-300" aria-label={`Manage ${nameOf(participant)}`}><MoreHorizontal className="size-4" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="dark w-56 border-white/15 bg-[#25282d] text-gray-100">
          <DropdownMenuItem disabled={setPermission.isPending} onSelect={() => setPermission.mutate({ targetUserId, permission: participant.workspacePermission === "editor" ? "viewer" : "editor" })}>{participant.workspacePermission === "editor" ? "Revoke editing permission" : "Grant editing permission"}</DropdownMenuItem>
          {([['microphone', 'microphone'], ['camera', 'camera'], ['screenShare', 'screen sharing']] as const).map(([source, label]) => {
            const allowed = participant.mediaPermissions?.[source] !== false;
            return <DropdownMenuItem key={source} disabled={setMediaPermission.isPending} onSelect={() => setMediaPermission.mutate({ targetUserId, source, allowed: !allowed })}>{allowed ? 'Block ' : 'Allow '}{label}</DropdownMenuItem>;
          })}
          <DropdownMenuSeparator className="bg-white/10" />
          <DropdownMenuItem className="text-red-300 focus:text-red-200" disabled={manage.isPending} onSelect={() => manage.mutate({ targetUserId, action: "remove" })}>Remove from classroom</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>}
    </div>;
  };

  return <div className="dark flex h-dvh min-h-[520px] flex-col overflow-hidden bg-[#17191c] text-white [&_button[data-variant=default]]:!bg-emerald-400 [&_button[data-variant=default]]:!text-slate-950 [&_button[data-variant=default]:hover]:!bg-emerald-300 [&_button[data-variant=outline]]:!text-gray-100 [&_button[data-variant=outline]]:!bg-slate-800">
    <header className="z-20 flex min-h-[64px] shrink-0 flex-wrap items-center justify-between gap-3 border-b border-white/10 bg-[#1e2023] px-4 py-3 sm:px-6">
      <div className="flex min-w-0 items-center gap-3">
        <Link href="/classrooms" aria-label="Back to classrooms" className="rounded-lg p-2 text-gray-400 transition hover:bg-white/10 hover:text-white"><ArrowLeft className="h-4 w-4" /></Link>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="max-w-[min(55vw,420px)] truncate text-base font-semibold sm:text-lg">{data.classroom.name}{data.classroom.topic ? ` — ${data.classroom.topic}` : ""}</h1>
            <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${isEnded ? "bg-gray-500/20 text-gray-300" : "bg-green-500/15 text-green-300"}`}>
              {isEnded ? "Ended" : inExam ? "Exam" : "Live"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-gray-400">{data.classroom.language}{data.classroom.isLocked && !isEnded ? " · Joining locked" : ""}</p>
        </div>
      </div>

      <div className="flex items-center gap-2">
        {!(inExam && isTeacher) && <Button size="sm" variant="outline" aria-label="Toggle participants panel" aria-expanded={sidebarOpen} className="border-white/15 bg-white/[0.03]" onClick={() => { setActivePanel("participants"); changeSidebar(activePanel === "participants" ? !sidebarOpen : true); }}>
          <UsersRound className="h-4 w-4" /><span className="hidden sm:inline">Participants</span><span className="rounded-full bg-white/10 px-1.5 text-xs">{accepted.length}</span>
        </Button>}
        {!inExam && <>
        <Button size="sm" variant="outline" className="border-white/15 bg-white/[0.03]" onClick={() => { setActivePanel("chat"); setIsSidebarOpen(true); }}><span className="relative"><MessageSquare className="h-4 w-4" />{(unread > 0 || typingNames.length > 0) && <span aria-hidden="true" className="absolute -right-1 -top-1 size-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399] motion-safe:animate-pulse" />}</span><span className="hidden sm:inline">Chat</span>{unread > 0 && <span className="rounded-full bg-emerald-400 px-1.5 text-[10px] font-semibold text-slate-950">{unread > 99 ? "99+" : unread}<span className="sr-only"> unread messages</span></span>}</Button>
        <Button size="sm" variant="outline" className="border-white/15 bg-white/[0.03]" onClick={() => { setActivePanel("video"); setIsSidebarOpen(true); }}><span className="relative"><Video className="h-4 w-4" />{callMembers.length > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 size-2 rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399] motion-safe:animate-pulse" />}</span><span className="hidden sm:inline">Audio / video</span>{callMembers.length > 0 && <span className="rounded-full bg-emerald-400/15 px-1.5 text-[10px] text-emerald-300">Live · {callMembers.length}<span className="sr-only"> in call</span></span>}</Button>
        <Button size="sm" variant="outline" className="border-white/15 bg-white/[0.03]" onClick={() => setIsInviteOpen(true)}><Copy className="h-4 w-4" /><span className="hidden sm:inline">Invite</span></Button>
        <Button size="sm" variant="outline" aria-label="Classroom details and settings" className="border-white/15 bg-white/[0.03]" onClick={() => setIsSettingsOpen(true)}><Settings2 className="h-4 w-4" /><span className="hidden lg:inline">Details</span></Button>
        </>}
        {isTeacher && !isEnded && !inExam && <Button size="sm" disabled={prepareExam.isPending} onClick={() => {
          if (data.classroom.examPhase === "preparing") setIsExamPreparationOpen(true);
          else prepareExam.mutate();
        }}>{prepareExam.isPending ? "Preparing…" : data.classroom.examPhase === "preparing" ? "Edit exam" : "Create Exam"}</Button>}
        {isTeacher && !isEnded && !inExam && <Button size="sm" variant="destructive" disabled={end.isPending} onClick={() => {
          setConfirmEnd(true);
        }}>{end.isPending ? "Ending…" : "End classroom"}</Button>}
        {!isTeacher && !isEnded && <Button size="sm" variant="ghost" disabled={leave.isPending || currentParticipant?.status !== "accepted"} onClick={() => leave.mutate()}><DoorOpen className="h-4 w-4" /><span className="hidden sm:inline">Leave</span></Button>}
      </div>
    </header>

    <ClassroomConfirmation open={confirmEnd} onClose={()=>setConfirmEnd(false)} onConfirm={()=>end.mutate()} pending={end.isPending} pendingLabel="Ending classroom..." title="End this classroom?" description="This ends the classroom for everyone. Students can no longer join or edit. Classroom records and existing reports will remain available." confirmLabel="End classroom" cancelLabel="Keep classroom open" destructive/>
    <div className="relative flex min-h-0 flex-1">
      {inExam || (isTeacher && isExamPreparationOpen && data.classroom.examPhase === "preparing") ? <main className={inExam && !isTeacher && !isEnded ? "flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto p-2 sm:p-3" : "min-w-0 flex-1 overflow-y-auto p-4 sm:p-6"}>
        {!inExam && <Button variant="outline" className="mb-4" onClick={() => setIsExamPreparationOpen(false)}>Back to classroom</Button>}
        <ClassroomExamPanel key={`${id}-${user?.id}-${data.classroom.examPhase}-${isEnded}`} id={id} userId={user?.id} language={data.classroom.language} onChange={refreshQueries} />
        </main> : <main className="flex min-w-0 flex-1 flex-col p-3 sm:p-5">
          {isEnded && <p role="status" className="mb-4 rounded-xl border border-white/10 bg-white/[0.02] p-4 text-sm text-slate-400">No exam was conducted in this classroom.</p>}
        {!isPracticeOpen && <div className="mb-3"><p className="text-sm font-semibold">Teaching workspace</p><p className="mt-0.5 text-xs text-gray-500">Shared classroom editor · {isEnded ? "Read only" : "Live"}</p></div>}
        {isPracticeOpen && <div className="mb-3"><p className="text-sm font-semibold">Independent practice</p><p className="mt-0.5 text-xs text-gray-500">Private to you · Classroom communication stays live</p></div>}
        <div className={`${isPracticeOpen ? "hidden" : "flex"} min-h-0 flex-1`}><TeachingWorkspace key={`${id}:${user?.id ?? ""}`} classroomId={id} userId={user?.id} isTeacher={Boolean(isTeacher)} isEnded={isEnded} onOpenPractice={!isTeacher ? () => { setHasOpenedPractice(true); setIsPracticeOpen(true); } : undefined} /></div>
        {!isTeacher && hasOpenedPractice && <PracticeWorkspace classroomId={id} isActive={isPracticeOpen} onTeaching={() => setIsPracticeOpen(false)} isEnded={isEnded} />}
      </main>}

      <>
        {sidebarOpen && !(inExam && isTeacher) && <button aria-label="Close participants panel" className={`fixed inset-0 z-20 bg-black/45 ${inExam ? "" : "md:hidden"}`} onClick={() => changeSidebar(false)} />}
        <aside className={`${sidebarOpen && !(inExam && isTeacher) ? "flex" : "hidden"} fixed inset-y-[64px] right-0 z-30 w-[min(88vw,360px)] flex-col border-l border-white/10 bg-[#1e2023] ${inExam ? "" : "md:static md:inset-y-auto md:z-0 md:w-[320px] md:shrink-0 lg:w-[350px]"}`}>
          <div className="flex items-center justify-between border-b border-white/10 px-4 py-4">
            <div><h2 className="font-semibold">{activePanel === "participants" ? "Participants" : activePanel === "chat" ? "Classroom chat" : "Audio and video"}</h2>{activePanel === "participants" && <p className="mt-0.5 text-xs text-gray-400">{accepted.filter((participant) => participant.isOnline).length} connected · {accepted.length} total</p>}</div>
            <Button variant="ghost" size="icon" aria-label="Collapse participants panel" onClick={() => changeSidebar(false)}><PanelRightClose className="h-4 w-4" /></Button>
          </div>
          <div className={`min-h-0 flex-1 overflow-y-auto px-4 ${activePanel === "participants" ? "" : "hidden"}`}>
            {isTeacher && !isEnded && !inExam && accepted.some((participant) => participant.role === "student") && <div className="sticky top-0 z-10 border-b border-white/10 bg-[#1e2023] py-3">
              <div className="flex items-center justify-between gap-2"><span className="text-xs text-gray-400">{isSelectingStudents ? `${selectedStudents.length} selected` : "Manage permissions"}</span><Button size="sm" variant="outline" onClick={() => { setIsSelectingStudents((current) => !current); setSelectedStudents([]); }}>{isSelectingStudents ? "Done" : "Select students"}</Button></div>
              {isSelectingStudents && <div className="mt-3 space-y-3">
                <label className="flex items-center gap-2 text-xs text-gray-300"><input type="checkbox" className="size-4 accent-emerald-400" checked={accepted.filter((participant) => participant.role === "student").every((participant) => selectedStudents.includes(userIdOf(participant)!))} onChange={(event) => setSelectedStudents(event.target.checked ? accepted.filter((participant) => participant.role === "student").map((participant) => userIdOf(participant)!) : [])} />Select all students</label>
                <div className="grid grid-cols-2 gap-2"><Button size="sm" variant="outline" disabled={!selectedStudents.length || setBulkPermission.isPending} onClick={() => setBulkPermission.mutate("editor")}>Grant editing</Button><Button size="sm" variant="outline" disabled={!selectedStudents.length || setBulkPermission.isPending} onClick={() => setBulkPermission.mutate("viewer")}>Revoke editing</Button></div>
              </div>}
            </div>}
            <div className="py-1">{accepted.map(renderParticipant)}</div>
            {!inExam && pending.length > 0 && <section className="border-t border-white/10 py-4">
              <h3 className="mb-1 flex items-center justify-between text-sm font-semibold"><span>Join requests</span><span className="rounded-full bg-amber-400/10 px-2 py-0.5 text-xs text-amber-200">{pending.length}</span></h3>
              {pending.map(renderParticipant)}
            </section>}
            {accepted.length === 0 && pending.length === 0 && <p className="py-8 text-center text-sm text-gray-400">No participants yet.</p>}
          </div>
          {!inExam && <>
          <div className={`flex min-h-0 flex-1 flex-col px-4 ${activePanel === "chat" ? "" : "hidden"}`}><ClassroomChatPanel typingNames={typingNames} isVisible={isSidebarOpen && activePanel === "chat"} classroomId={id} canSend={Boolean(isTeacher || data.classroom.allowStudentMessages !== false)} isEnded={isEnded} /></div>
          <div className={`flex min-h-0 flex-1 flex-col p-4 ${activePanel === "video" ? "" : "hidden"}`}><ClassroomMediaPanel classroomId={id} userId={user?.id} isTeacher={Boolean(isTeacher)} isEnded={isEnded} permissions={currentParticipant?.mediaPermissions} /></div>
          <div className="border-t border-white/10 p-4">
            <Button variant="outline" className="w-full border-white/15" onClick={() => setIsInviteOpen(true)}><Copy className="mr-2 h-4 w-4" />Copy classroom code</Button>
          </div>
          </>}
        </aside>
      </>
      {!isSidebarOpen && !inExam && <Button variant="outline" size="icon" className="absolute right-3 top-3 z-10 hidden border-white/15 bg-[#202226] md:inline-flex" aria-label="Expand participants panel" onClick={() => setIsSidebarOpen(true)}><PanelRightOpen className="h-4 w-4" /></Button>}
    </div>

    <Dialog open={isInviteOpen && !inExam} onOpenChange={setIsInviteOpen}>
      <DialogContent className="dark border-white/15 bg-[#202226] text-white">
        <DialogHeader><DialogTitle>Invite students</DialogTitle><DialogDescription className="text-gray-400">Share the classroom code or link so students can join this live class.</DialogDescription></DialogHeader>
        <div className="grid gap-2"><label className="text-sm text-gray-300" htmlFor="classroom-code">Classroom code</label><div className="flex gap-2"><Input id="classroom-code" readOnly value={data.classroom.joinCode} className="border border-white/15 bg-[#17191c] font-mono tracking-[0.16em]" /><Button variant="outline" className="border-white/15" onClick={() => copy(data.classroom.joinCode, "code")}><Copy className="h-4 w-4" />{copied === "code" ? "Copied" : "Copy"}</Button></div></div>
        {isTeacher && !isEnded && <div className="grid gap-2"><label className="text-sm text-gray-300" htmlFor="classroom-link">Invitation link</label><div className="flex gap-2"><Input id="classroom-link" readOnly value={inviteLink} className="border border-white/15 bg-[#17191c] text-xs" /><Button variant="outline" className="border-white/15" onClick={() => copy(inviteLink, "link")}><Copy className="h-4 w-4" />{copied === "link" ? "Copied" : "Copy"}</Button></div></div>}
        <p className="text-xs text-gray-400">{data.classroom.isLocked ? "Joining is currently locked." : data.classroom.joinPolicy === "approval" ? "New students need your approval." : "Anyone with this code can join while the classroom is active."}</p>
      </DialogContent>
    </Dialog>

    <Dialog open={isSettingsOpen && !inExam} onOpenChange={(open) => {
      setIsSettingsOpen(open);
      if (open) {
        setMaxParticipants(String(data.classroom.maxParticipants));
        setJoinPolicy(data.classroom.joinPolicy);
        setIsLocked(data.classroom.isLocked);
        setAllowStudentMessages(data.classroom.allowStudentMessages !== false);
      }
    }}>
      <DialogContent className="dark max-h-[90dvh] overflow-y-auto border-white/15 bg-[#202226] text-white">
        <DialogHeader><DialogTitle>Classroom details and settings</DialogTitle><DialogDescription className="text-gray-400">Review the session or change who can join.</DialogDescription></DialogHeader>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-lg border border-white/10 bg-[#191b1e] p-4 text-sm">
          <dt className="text-gray-400">Started</dt><dd>{new Date(data.classroom.startedAt).toLocaleString()}</dd>
          <dt className="text-gray-400">Language</dt><dd>{data.classroom.language}</dd>
          <dt className="text-gray-400">Students</dt><dd>{accepted.filter((participant) => participant.role === "student").length} / {data.classroom.maxParticipants}</dd>
          <dt className="text-gray-400">Joining</dt><dd>{data.classroom.isLocked ? "Locked" : data.classroom.joinPolicy === "automatic" ? "Automatic admission" : "Teacher approval"}</dd>
          {isEnded && <><dt className="text-gray-400">Ended</dt><dd>{data.classroom.endedAt ? new Date(data.classroom.endedAt).toLocaleString() : "—"}</dd></>}
        </dl>
        {isTeacher && !isEnded && <form id="classroom-settings" onSubmit={onSaveSettings} className="grid gap-4">
          <label className="grid gap-1.5 text-sm">Maximum students<Input type="number" min={1} max={1000} required value={maxParticipants} onChange={(event) => setMaxParticipants(event.target.value)} className="border border-white/15 bg-[#17191c]" /></label>
          <label className="grid gap-1.5 text-sm">Joining permission<select value={joinPolicy} onChange={(event) => setJoinPolicy(event.target.value as "automatic" | "approval")} className="h-10 rounded-md border border-white/15 bg-[#17191c] px-3"><option value="automatic">Anyone with the classroom code</option><option value="approval">Teacher approval required</option></select></label>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-white/10 bg-[#191b1e] p-3 text-sm"><input type="checkbox" checked={allowStudentMessages} onChange={(event) => setAllowStudentMessages(event.target.checked)} className="h-4 w-4 accent-green-400" /><span><span className="block font-medium">Allow student messages</span><span className="mt-0.5 block text-xs text-gray-400">Teachers can always message the class.</span></span></label>
          <label className="flex cursor-pointer items-center gap-3 rounded-lg border border-white/10 bg-[#191b1e] p-3 text-sm"><input type="checkbox" checked={isLocked} onChange={(event) => setIsLocked(event.target.checked)} className="h-4 w-4 accent-green-400" />{isLocked ? <LockKeyhole className="h-4 w-4 text-amber-300" /> : <LockKeyholeOpen className="h-4 w-4 text-green-300" />}<span><span className="block font-medium">Lock new classroom joins</span><span className="mt-0.5 block text-xs text-gray-400">Existing participants keep access.</span></span></label>
        </form>}
        {isTeacher && !isEnded && <DialogFooter><Button variant="outline" className="border-white/15" onClick={() => setIsSettingsOpen(false)}>Cancel</Button><Button type="submit" form="classroom-settings" disabled={updateSettings.isPending}>{updateSettings.isPending ? "Saving…" : "Save settings"}</Button></DialogFooter>}
      </DialogContent>
    </Dialog>
  </div>;
}
