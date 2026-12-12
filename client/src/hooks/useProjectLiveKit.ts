import { useCallback, useEffect, useRef, useState } from "react";
import { Room, RoomEvent, Track, RemoteTrack } from "livekit-client";
import { useSocket } from "@/context/SocketContext";
import { toast } from "sonner";
import { playBellSound } from "@/utils/audioUtils";

export type HuddleParticipant = {
    userId: string; socketId: string; userName: string; isMuted?: boolean;
    isSpeaking?: boolean; hasHandRaised?: boolean; isVideoOn?: boolean;
};
type Options = { projectId?: string; userId?: string; userName?: string; userRole?: string };
type Session = { ok: boolean; url?: string; token?: string; error?: string };

export function useProjectLiveKit({ projectId, userId, userRole }: Options) {
    const { socket } = useSocket();
    const roomRef = useRef<Room | null>(null);
    const pending = useRef(false);
    const generation = useRef(0);
    const audioElements = useRef(new Map<string, HTMLAudioElement>());
    const [isInHuddle, setIsInHuddle] = useState(false);
    const [isMuted, setIsMuted] = useState(true);
    const [isVideoOn, setIsVideoOn] = useState(false);
    const [isSpeaking, setIsSpeaking] = useState(false);
    const [isHandRaised, setIsHandRaised] = useState(false);
    const [huddleParticipants, setHuddleParticipants] = useState<HuddleParticipant[]>([]);
    const [raisedHandUserIds, setRaisedHandUserIds] = useState<string[]>([]);
    const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});
    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [hasRecentHuddleJoin, setHasRecentHuddleJoin] = useState(false);

    const sync = useCallback(() => {
        const room = roomRef.current;
        if (!room) return;
        const people: HuddleParticipant[] = [];
        const streams: Record<string, MediaStream> = {};
        for (const peer of room.remoteParticipants.values()) {
            const camera = peer.getTrackPublication(Track.Source.Camera)?.track;
            const microphone = peer.getTrackPublication(Track.Source.Microphone);
            people.push({ userId: peer.identity, socketId: peer.sid, userName: peer.name || "Developer",
                isMuted: !microphone || microphone.isMuted, isSpeaking: peer.isSpeaking,
                isVideoOn: Boolean(camera && !camera.isMuted) });
            if (camera?.mediaStreamTrack) streams[peer.identity] = new MediaStream([camera.mediaStreamTrack]);
        }
        const camera = room.localParticipant.getTrackPublication(Track.Source.Camera)?.track;
        setHuddleParticipants(people);
        setRemoteStreams(streams);
        setLocalStream(camera?.mediaStreamTrack ? new MediaStream([camera.mediaStreamTrack]) : null);
        setIsMuted(!room.localParticipant.isMicrophoneEnabled);
        setIsVideoOn(room.localParticipant.isCameraEnabled);
        setIsSpeaking(room.localParticipant.isSpeaking);
    }, []);

    const leaveHuddle = useCallback(() => {
        ++generation.current;
        pending.current = false;
        const room = roomRef.current;
        roomRef.current = null;
        room?.removeAllListeners();
        void room?.disconnect();
        audioElements.current.forEach(audio => { audio.pause(); audio.srcObject = null; });
        audioElements.current.clear();
        if (socket && projectId) socket.emit("webrtc:leave-huddle", { projectId });
        setIsInHuddle(false); setIsMuted(true); setIsVideoOn(false); setIsSpeaking(false);
        setIsHandRaised(false); setHuddleParticipants([]); setRaisedHandUserIds([]);
        setRemoteStreams({}); setLocalStream(null);
    }, [socket, projectId]);

    const joinHuddle = useCallback(async () => {
        if (!socket?.connected || !projectId || !userId || roomRef.current || pending.current) return;
        pending.current = true;
        const attempt = ++generation.current;
        let room: Room | undefined;
        try {
            const session: Session = await socket.timeout(10000).emitWithAck("project:media:join", { projectId });
            if (!session.ok || !session.url || !session.token) throw new Error(session.error || "Could not join project media");
            if (attempt !== generation.current) return;
            room = new Room({ adaptiveStream: true, dynacast: true });
            roomRef.current = room;
            const active = room;
            active.on(RoomEvent.TrackSubscribed, (track: RemoteTrack, _publication, peer) => {
                if (track.kind === Track.Kind.Audio) {
                    const audio = track.attach() as HTMLAudioElement;
                    audio.autoplay = true;
                    audioElements.current.set(peer.identity, audio);
                    void audio.play().catch(() => toast.error("Click the call to enable audio playback"));
                }
                sync();
            });
            active.on(RoomEvent.TrackUnsubscribed, (track: RemoteTrack, _publication, peer) => {
                if (track.kind === Track.Kind.Audio) {
                    track.detach();
                    audioElements.current.get(peer.identity)?.pause();
                    audioElements.current.delete(peer.identity);
                }
                sync();
            });
            for (const event of [RoomEvent.ParticipantConnected, RoomEvent.ParticipantDisconnected,
                RoomEvent.TrackMuted, RoomEvent.TrackUnmuted, RoomEvent.ActiveSpeakersChanged,
                RoomEvent.LocalTrackPublished, RoomEvent.LocalTrackUnpublished]) active.on(event, sync);
            active.on(RoomEvent.Disconnected, () => { if (roomRef.current === active) leaveHuddle(); });
            await active.connect(session.url, session.token);
            if (attempt !== generation.current) { void active.disconnect(); return; }
            if (userRole !== "viewer") await active.localParticipant.setMicrophoneEnabled(true);
            if (attempt !== generation.current) { void active.disconnect(); return; }
            setIsInHuddle(true);
            sync();
            socket.emit("webrtc:join-huddle", { projectId });
        } catch (error) {
            if (attempt === generation.current) {
                toast.error(error instanceof Error ? error.message : "Could not join project media");
                leaveHuddle();
            } else if (room) void room.disconnect();
        } finally { if (attempt === generation.current) pending.current = false; }
    }, [socket, projectId, userId, userRole, sync, leaveHuddle]);

    const toggleMute = useCallback(() => {
        const room = roomRef.current;
        if (!room) return;
        void room.localParticipant.setMicrophoneEnabled(!room.localParticipant.isMicrophoneEnabled)
            .then(sync).catch(() => toast.error("Could not change microphone"));
    }, [sync]);
    const toggleVideo = useCallback(async () => {
        const room = roomRef.current;
        if (!room) return;
        try { await room.localParticipant.setCameraEnabled(!room.localParticipant.isCameraEnabled); sync(); }
        catch { toast.error("Could not change camera"); }
    }, [sync]);
    const toggleRaiseHand = useCallback(() => {
        if (!socket || !projectId || !roomRef.current) return;
        setIsHandRaised(previous => {
            socket.emit(previous ? "webrtc:lower-hand" : "webrtc:raise-hand", { projectId });
            return !previous;
        });
    }, [socket, projectId]);
    const hostMutePeer = useCallback((targetUserId: string, targetSocketId?: string) => {
        if (socket && projectId) socket.emit("webrtc:mute-peer", { projectId, targetUserId, targetSocketId });
    }, [socket, projectId]);
    const hostMuteAll = useCallback(() => {
        if (socket && projectId) socket.emit("webrtc:mute-all", { projectId });
    }, [socket, projectId]);

    useEffect(() => {
        if (!socket) return;
        let pulse: ReturnType<typeof setTimeout> | undefined;
        const joined = (data: { userId: string; userName: string }) => {
            if (data.userId === userId) return;
            playBellSound(); toast.info(`${data.userName || "Collaborator"} joined the huddle 🎙️`);
            setHasRecentHuddleJoin(true); clearTimeout(pulse);
            pulse = setTimeout(() => setHasRecentHuddleJoin(false), 6000);
        };
        const left = (data: { userId: string; userName: string }) => {
            if (data.userId !== userId) toast.info(`${data.userName || "Collaborator"} left the huddle`);
        };
        const raised = (data: { userId: string }) => setRaisedHandUserIds(previous => previous.includes(data.userId) ? previous : [...previous, data.userId]);
        const lowered = (data: { userId: string }) => setRaisedHandUserIds(previous => previous.filter(id => id !== data.userId));
        const forceMute = (data?: { targetUserId?: string }) => {
            if (data?.targetUserId && data.targetUserId !== userId) return;
            const room = roomRef.current;
            if (room) void room.localParticipant.setMicrophoneEnabled(false).then(sync);
        };
        const forceMuteAll = () => { if (userRole !== "owner") forceMute(); };
        const reset = (data: { projectId: string; role?: string | null }) => {
            if (data.projectId === projectId && data.role == null) leaveHuddle();
        };
        socket.on("webrtc:user-joined-huddle", joined); socket.on("webrtc:user-left-huddle", left);
        socket.on("webrtc:hand-raised", raised); socket.on("webrtc:hand-lowered", lowered);
        socket.on("webrtc:force-muted", forceMute); socket.on("webrtc:force-muted-all", forceMuteAll);
        socket.on("disconnect", leaveHuddle); socket.on("project:mode-changed", reset);
        socket.on("project:deleted", reset); socket.on("collaboration-permission-changed", reset);
        return () => {
            clearTimeout(pulse);
            socket.off("webrtc:user-joined-huddle", joined); socket.off("webrtc:user-left-huddle", left);
            socket.off("webrtc:hand-raised", raised); socket.off("webrtc:hand-lowered", lowered);
            socket.off("webrtc:force-muted", forceMute); socket.off("webrtc:force-muted-all", forceMuteAll);
            socket.off("disconnect", leaveHuddle); socket.off("project:mode-changed", reset);
            socket.off("project:deleted", reset); socket.off("collaboration-permission-changed", reset);
            leaveHuddle();
        };
    }, [socket, projectId, userId, userRole, leaveHuddle, sync]);

    return { isInHuddle, isMuted, isVideoOn, isSpeaking, isHandRaised, huddleParticipants,
        raisedHandUserIds, remoteStreams, localStream, hasRecentHuddleJoin, joinHuddle,
        leaveHuddle, toggleMute, toggleVideo, toggleRaiseHand, hostMutePeer, hostMuteAll };
}
