"use client";

import { useEffect, useRef, useState } from "react";
import {
  ConnectionState, createLocalAudioTrack, createLocalScreenTracks, createLocalVideoTrack,
  DisconnectReason, LocalTrack, Participant, Room, RoomEvent, Track,
} from "livekit-client";
import { Camera, CameraOff, Mic, MicOff, MonitorUp, PhoneOff, Video, VideoOff, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useSocket } from "@/context/SocketContext";
import { toast } from "sonner";
import type { ClassroomMediaPermissions } from "@/apis/classroomApi";

type JoinResult = { ok: boolean; url?: string; token?: string; error?: string };
type MediaSource = Track.Source.Microphone | Track.Source.Camera | Track.Source.ScreenShare;
const changes = [
  RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected, RoomEvent.TrackSubscribed,
  RoomEvent.TrackUnsubscribed, RoomEvent.TrackMuted, RoomEvent.TrackUnmuted,
  RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished, RoomEvent.AudioPlaybackStatusChanged,
  RoomEvent.ConnectionStateChanged,
] as const;
const grantAllowsSource = (active: Room | null, source: MediaSource) => {
  const grants = active?.localParticipant.permissions;
  return !active || Boolean(grants?.canPublish && (!grants.canPublishSources?.length || grants.canPublishSources.some(allowed => Track.sourceFromProto(allowed) === source)));
};
const labels = { microphone: "microphone", camera: "camera", screen_share: "screen sharing" };

export default function ClassroomMediaPanel({ classroomId, userId, isTeacher, isEnded, permissions }: {
  classroomId: string; userId?: string; isTeacher: boolean; isEnded: boolean; permissions?: ClassroomMediaPermissions;
}) {
  const { socket, isConnected } = useSocket();
  const [room, setRoom] = useState<Room | null>(null);
  const [status, setStatus] = useState("Ready to join");
  const [joining, setJoining] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [videoVisible, setVideoVisible] = useState(true);
  const [, render] = useState(0);
  const currentRoom = useRef<Room | null>(null);
  const controls = useRef<{ join(): void; leave(status: string): void } | null>(null);
  const captureInProgress = useRef(false);
  const previews = useRef(new Map<MediaSource, LocalTrack>());
  const captureVersion = useRef(0);
  const sourceAllowed = (source: MediaSource) => isTeacher || permissions?.[source === Track.Source.Microphone ? 'microphone' : source === Track.Source.Camera ? 'camera' : 'screenShare'] !== false;
  const latestAllowed = useRef(sourceAllowed);
  latestAllowed.current = sourceAllowed;
  const canUseSource = (active: Room | null, source: MediaSource) => latestAllowed.current(source) && grantAllowsSource(active, source);
  const ended = useRef(isEnded);
  ended.current = isEnded;

  useEffect(() => {
    if (!socket) return;
    let wanted = false;
    let pending = false;
    let generation = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    const update = () => render((count) => count + 1);
    const announce = (sid: string, joined: boolean) => {
      if (sid && socket.connected) socket.emit("classroom:media:changed", { classroomId, sid, joined });
    };
    const detach = (active: Room) => {
      const sid = active.localParticipant.sid;
      active.removeAllListeners();
      void active.disconnect().then(() => announce(sid, false)).catch(() => undefined);
    };
    const leave = (message: string) => {
      wanted = false;
      pending = false;
      ++captureVersion.current;
      previews.current.forEach((track) => track.stop());
      previews.current.clear();
      ++generation;
      clearTimeout(retryTimer);
      const previous = currentRoom.current;
      currentRoom.current = null;
      if (previous) detach(previous);
      setRoom(null);
      setJoining(false);
      setStatus(message);
    };
    const scheduleRetry = (delay = 1000 * (retries + 1)) => {
      if (!wanted || ended.current || pending || !socket.connected) return;
      if (retries >= 3) { leave("Call disconnected. Join again to retry."); return; }
      clearTimeout(retryTimer);
      setStatus("Reconnecting call...");
      retryTimer = setTimeout(() => { retries++; void connect(); }, delay);
    };
    const connect = async () => {
      if (!wanted || pending || currentRoom.current || ended.current || !socket.connected) return;
      pending = true;
      const attempt = ++generation;
      setJoining(true);
      setStatus(retries ? "Reconnecting call..." : "Joining call...");
      let active: Room | undefined;
      try {
        const session: JoinResult = await socket.timeout(10000).emitWithAck("classroom:media:join", { classroomId });
        if (attempt !== generation) return;
        if (!session.ok || !session.url || !session.token) {
          leave(session.error || "Could not join the call.");
          return;
        }
        active = new Room({ adaptiveStream: true, dynacast: true });
        const joiningRoom = active;
        currentRoom.current = joiningRoom;
        await joiningRoom.connect(session.url, session.token);
        if (attempt !== generation) { detach(joiningRoom); return; }
        let sid = joiningRoom.localParticipant.sid;
        announce(sid, true);
        for (const event of changes) joiningRoom.on(event, update);
        joiningRoom.on(RoomEvent.ParticipantPermissionsChanged, (_previous, participant) => {
          if (participant === joiningRoom.localParticipant) {
            for (const publication of participant.trackPublications.values()) {
              if (publication.track && !canUseSource(joiningRoom, publication.source as MediaSource)) {
                publication.track.stop();
                void participant.unpublishTrack(publication.track, true).catch(() => undefined);
              }
            }
          }
          update();
        });
        joiningRoom.on(RoomEvent.Reconnecting, () => { setStatus("Reconnecting call..."); update(); });
        joiningRoom.on(RoomEvent.Reconnected, () => {
          sid = joiningRoom.localParticipant.sid;
          announce(sid, true);
          setStatus("Call joined");
          update();
        });
        joiningRoom.on(RoomEvent.Disconnected, (reason) => {
          if (currentRoom.current !== joiningRoom) return;
          currentRoom.current = null;
          joiningRoom.removeAllListeners();
          announce(sid, false);
          setRoom(null);
          if (reason === DisconnectReason.ROOM_DELETED || reason === DisconnectReason.DUPLICATE_IDENTITY || reason === DisconnectReason.CLIENT_INITIATED) {
            leave("Call disconnected.");
            return;
          }
          // A Cloud eviction can be a publishing downgrade. A fresh request checks CODIE membership.
          if (reason === DisconnectReason.PARTICIPANT_REMOVED) scheduleRetry(6000);
          else scheduleRetry();
        });
        const stagedTracks = Array.from(previews.current.values());
        previews.current.clear();
        for (const track of stagedTracks) {
          if (currentRoom.current !== joiningRoom || !canUseSource(joiningRoom, track.source as MediaSource)) {
            track.stop();
            continue;
          }
          try { await joiningRoom.localParticipant.publishTrack(track); }
          catch { track.stop(); toast.error("Could not publish a preview device."); }
        }
        if (attempt !== generation || currentRoom.current !== joiningRoom) return;
        retries = 0;
        setRoom(joiningRoom);
        setStatus("Call joined");
      } catch {
        if (attempt !== generation) return;
        currentRoom.current = null;
        if (active) detach(active);
        pending = false;
        if (retries) scheduleRetry();
        else leave("Could not connect to classroom media. Try joining again.");
      } finally {
        if (attempt === generation) {
          pending = false;
          setJoining(false);
          if (!currentRoom.current) scheduleRetry();
        }
      }
    };
    const onEnded = (event: { classroom?: { _id?: string } }) => {
      if (event.classroom?._id === classroomId) leave("Classroom ended");
    };
    const onRemoved = (event: { classroomId: string; participant?: { userId?: string | { _id: string } } }) => {
      const id = event.participant?.userId;
      if (event.classroomId === classroomId && (typeof id === "string" ? id : id?._id) === userId) leave("Removed from classroom");
    };
    const onConnected = () => {
      const active = currentRoom.current;
      if (active?.state === ConnectionState.Connected) announce(active.localParticipant.sid, true);
      else if (!active) scheduleRetry();
    };
    controls.current = { join: () => { wanted = true; retries = 0; void connect(); }, leave };
    socket.on("classroom:ended", onEnded);
    socket.on("classroom:participant-removed", onRemoved);
    socket.on("connect", onConnected);
    return () => {
      controls.current = null;
      leave("Ready to join");
      socket.off("classroom:ended", onEnded);
      socket.off("classroom:participant-removed", onRemoved);
      socket.off("connect", onConnected);
    };
  }, [socket, classroomId, userId]);

  useEffect(() => { if (isEnded) controls.current?.leave("Classroom ended"); }, [isEnded]);

  useEffect(() => {
    for (const [source, track] of previews.current) {
      if (!latestAllowed.current(source)) { track.stop(); previews.current.delete(source); }
    }
    const active = currentRoom.current;
    if (active) for (const publication of active.localParticipant.trackPublications.values()) {
      if (publication.track && !latestAllowed.current(publication.source as MediaSource)) {
        publication.track.stop();
        void active.localParticipant.unpublishTrack(publication.track, true).catch(() => undefined);
      }
    }
    render((count) => count + 1);
  }, [isTeacher, permissions?.microphone, permissions?.camera, permissions?.screenShare]);

  const local = room?.localParticipant;
  const joined = Boolean(room);
  const connected = room?.state === ConnectionState.Connected;

  async function toggle(source: MediaSource) {
    const active = currentRoom.current;
    if (!canUseSource(active, source) || ended.current || joining || captureInProgress.current || (active && !connected)) return;
    if (!active && source === Track.Source.ScreenShare) return;
    const version = captureVersion.current;
    const participant = active?.localParticipant;
    const existing = participant?.getTrackPublication(source)?.track || previews.current.get(source);
    captureInProgress.current = true;
    setCapturing(true);
    let tracks: LocalTrack[] = [];
    try {
      if (existing) {
        if (participant) await participant.unpublishTrack(existing, true);
        else { existing.stop(); previews.current.delete(source); }
        return;
      }
      tracks = source === Track.Source.Camera ? [await createLocalVideoTrack({ resolution: { width: 640, height: 360 } })]
        : source === Track.Source.Microphone ? [await createLocalAudioTrack()]
          : await createLocalScreenTracks({ audio: false });
      if (captureVersion.current !== version || currentRoom.current !== active || ended.current ||
        !canUseSource(active, source)) {
        tracks.forEach((track) => track.stop());
        return;
      }
      for (const track of tracks) {
        if (participant) await participant.publishTrack(track);
        else previews.current.set(source, track);
      }
    } catch {
      tracks.forEach((track) => track.stop());
      toast.error("Could not start or stop " + labels[source] + ". Check browser permissions and try again.");
    } finally {
      captureInProgress.current = false;
      setCapturing(false);
    }
  }

  const micOn = Boolean(local?.isMicrophoneEnabled || previews.current.has(Track.Source.Microphone));
  const preview = previews.current.get(Track.Source.Camera);
  const cameraOn = Boolean(local?.isCameraEnabled || preview);
  const sharing = Boolean(local?.isScreenShareEnabled);
  const disabled = isEnded || capturing || joining || (joined ? !connected : !isConnected);
  return <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
    <p className="text-xs text-gray-400" role="status">{isEnded ? "Classroom ended" : status}</p>
    {local ? <ParticipantMedia participant={local} local videoVisible /> : preview ? <MediaElement track={preview} /> : <p className="text-xs text-gray-400">Your camera is off</p>}
    {Array.from(room?.remoteParticipants.values() ?? []).map((participant) =>
      <ParticipantMedia key={participant.sid} participant={participant} videoVisible={videoVisible} />)}
    {room && !room.canPlaybackAudio && <Button size="sm" onClick={() => void room.startAudio().catch(() => toast.error("Audio playback is blocked."))}><Volume2 />Enable sound</Button>}
    <div className="flex flex-wrap justify-center gap-2 border-t border-white/10 pt-3">
      <Button size="icon" variant={micOn ? "default" : "outline"} aria-label={micOn ? "Turn microphone off" : "Turn microphone on"} disabled={disabled || (!sourceAllowed(Track.Source.Microphone) || !grantAllowsSource(room, Track.Source.Microphone))} title={sourceAllowed(Track.Source.Microphone) ? undefined : "Microphone blocked by teacher"} onClick={() => void toggle(Track.Source.Microphone)}>{micOn ? <Mic /> : <MicOff />}</Button>
      <Button size="icon" variant={cameraOn ? "default" : "outline"} aria-label={cameraOn ? "Turn camera off" : "Turn camera on"} disabled={disabled || (!sourceAllowed(Track.Source.Camera) || !grantAllowsSource(room, Track.Source.Camera))} title={sourceAllowed(Track.Source.Camera) ? undefined : "Camera blocked by teacher"} onClick={() => void toggle(Track.Source.Camera)}>{cameraOn ? <Camera /> : <CameraOff />}</Button>
      <Button size="icon" variant="outline" aria-label={videoVisible ? "Hide incoming video" : "Show incoming video"} onClick={() => setVideoVisible((show) => !show)}>{videoVisible ? <Video /> : <VideoOff />}</Button>
      <Button size="icon" variant={sharing ? "default" : "outline"} aria-label={sharing ? "Stop sharing screen" : "Share screen"} disabled={disabled || !joined || (!sourceAllowed(Track.Source.ScreenShare) || !grantAllowsSource(room, Track.Source.ScreenShare))} title={sourceAllowed(Track.Source.ScreenShare) ? undefined : "Screen sharing blocked by teacher"} onClick={() => void toggle(Track.Source.ScreenShare)}><MonitorUp /></Button>
    </div>
    {joined || joining ? <Button variant="destructive" onClick={() => controls.current?.leave("Call left")}><PhoneOff />{joining ? "Cancel" : "Leave call"}</Button>
      : <Button className="bg-emerald-500 text-slate-950 hover:bg-emerald-400" disabled={!isConnected || isEnded || capturing} onClick={() => controls.current?.join()}><Video />{isTeacher ? "Start or join call" : "Join call"}</Button>}
    {!isTeacher && ([['microphone', 'Microphone'], ['camera', 'Camera'], ['screenShare', 'Screen sharing']] as const).filter(([source]) => permissions?.[source] === false).map(([source, label]) => <p key={source} className="text-xs text-amber-200">{label} is blocked by your teacher.</p>)}
  </div>;
}

function ParticipantMedia({ participant, local = false, videoVisible }: { participant: Participant; local?: boolean; videoVisible: boolean }) {
  const videos = [Track.Source.ScreenShare, Track.Source.Camera].flatMap((source) => {
    const publication = participant.getTrackPublication(source);
    return publication?.track && !publication.isMuted ? [publication.track] : [];
  });
  const audio = local ? [] : Array.from(participant.audioTrackPublications.values());
  return <div data-media-peer={local ? undefined : participant.identity} className="shrink-0 rounded-lg bg-[#121416] p-2">
    {audio.map((publication) => publication.track && <MediaElement key={publication.trackSid} track={publication.track} />)}
    {videoVisible && videos.map((track) => <MediaElement key={track.source} track={track} />)}
    <p className="text-xs text-gray-400">
      {local ? "You" : participant.name || "Participant"} · {videoVisible ? (videos.length ? (participant.isScreenShareEnabled ? "Screen sharing" : "Camera on") : "Camera off") : "Video hidden"}
    </p>
  </div>;
}

function MediaElement({ track }: { track: Track }) {
  const ref = useRef<HTMLMediaElement | null>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    track.attach(element);
    return () => { track.detach(element); };
  }, [track]);
  return track.kind === Track.Kind.Video
    ? <video ref={(element) => { ref.current = element; }} muted autoPlay playsInline className="mx-auto max-h-64 w-full object-contain" />
    : <audio ref={(element) => { ref.current = element; }} autoPlay />;
}
