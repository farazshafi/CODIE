import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Input } from '@/components/ui/input';
import { CircleStop, Mic, MicOff, Send, SmilePlus, Trash2 } from 'lucide-react';
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useSocket } from '@/context/SocketContext';
import { useUserStore } from '@/stores/userStore';
import { useEditorStore } from '@/stores/editorStore';
import { getChatMessagesApi } from '@/apis/messageApi';
import { toast } from 'sonner';
import AudioPlayer from 'react-h5-audio-player';
import AudioWaveform from './AudioWaveform';
import EmojiPicker from 'emoji-picker-react';

interface Message {
    _id?: string;
    senderId: string;
    senderName: string;
    senderRole: 'owner' | 'editor' | 'viewer';
    content: string;
    roomId: string;
    projectId?: string;
    contentType: "text" | "audio";
    createdAt: string;
}

interface ChatProps {
    userRole: 'owner' | 'editor' | 'viewer';
    chatSupport: { text: boolean; voice: boolean };
    isModal?: boolean;
}
const roles = ["owner", "editor", "viewer"] as const;
type Role = typeof roles[number];

const roleColors: Record<Role, string> = {
    owner: 'bg-yellow-300 text-black',
    editor: 'bg-blue-400 text-white',
    viewer: 'bg-gray-500 text-white',
};
const ChatArea: React.FC<ChatProps> = ({ userRole, chatSupport, isModal = false }) => {
    const { socket } = useSocket();
    const user = useUserStore((state) => state.user);
    const { roomId, projectId, ownerId } = useEditorStore();

    const [messages, setMessages] = useState<Message[]>([]);
    const [messageText, setMessageText] = useState("");
    const [enableEmoji, setEnableEmoji] = useState(false);

    const bottomRef = useRef<HTMLDivElement | null>(null);
    const emojiRef = useRef<HTMLDivElement>(null);

    // Audio recording state
    const mediaRecorderRef = useRef<MediaRecorder | null>(null);
    const mediaStreamRef = useRef<MediaStream | null>(null);
    const isCancelledRef = useRef(false);
    const [isRecording, setIsRecording] = useState(false);
    const [audioContext, setAudioContext] = useState<AudioContext | null>(null);
    const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);
    const [recordingTime, setRecordingTime] = useState(0);

    const timerRef = useRef<NodeJS.Timeout | null>(null);

    // Convert Blob to Base64
    const blobToBase64 = (blob: Blob): Promise<string> =>
        new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                if (typeof reader.result === "string") {
                    resolve(reader.result)
                } else {
                    reject("Failed to convert blob to base64");
                }
            };
            reader.onerror = reject;
            reader.readAsDataURL(blob);
        });

    const sendVoiceMessage = useCallback(async (blob: Blob) => {
        if (!roomId || !user || !projectId || !socket) return;
        const base64Audio = await blobToBase64(blob);
        socket.emit("send-voice-message", {
            base64: base64Audio,
            roomId,
            senderId: user.id,
            senderName: user.name,
            senderRole: userRole,
            projectId,
            contentType: "audio",
        });
    }, [roomId, user, projectId, socket, userRole]);

    const activeRef = useRef(false);
    const startRecorder = useCallback(async () => {
        try {
            isCancelledRef.current = false;
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (!activeRef.current) { stream.getTracks().forEach(track => track.stop()); return; }
            mediaStreamRef.current = stream;

            const audioCtx = new AudioContext();
            const analyserNode = audioCtx.createAnalyser();
            const source = audioCtx.createMediaStreamSource(stream);
            source.connect(analyserNode);

            setAudioContext(audioCtx);
            setAnalyser(analyserNode);

            const recorder = new MediaRecorder(stream);
            const chunks: Blob[] = [];

            recorder.ondataavailable = (e) => e.data.size > 0 && chunks.push(e.data);
            recorder.onstop = () => {
                if (!isCancelledRef.current) {
                    void sendVoiceMessage(new Blob(chunks, { type: recorder.mimeType || "audio/webm" })).catch(() => toast.error("Could not send recording"));
                }
                stream.getTracks().forEach((t) => t.stop());
                audioCtx.close();
                setAnalyser(null);
                setAudioContext(null);
                setRecordingTime(0);
                if (timerRef.current) {
                    clearInterval(timerRef.current)
                }
            };

            recorder.start();
            mediaRecorderRef.current = recorder;
            setIsRecording(true);
            setRecordingTime(0);
            timerRef.current = setInterval(() => setRecordingTime((t) => t + 1), 1000);
        } catch {
            mediaStreamRef.current?.getTracks().forEach(track => track.stop());
            toast.error("Failed to access microphone");
        }
    }, [sendVoiceMessage]);

    const cancelRecording = useCallback(() => {
        isCancelledRef.current = true;
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
        }
        if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        }
        setIsRecording(false);
        // toast.info("Voice recording cancelled");
    }, []);

    const stopAndSendRecording = useCallback(() => {
        isCancelledRef.current = false;
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
        }
        if (mediaStreamRef.current) {
            mediaStreamRef.current.getTracks().forEach((t) => t.stop());
        }
        setIsRecording(false);
    }, []);

    const handleSend = useCallback(() => {
        if (!socket || !user || !roomId || !projectId || !messageText.trim()) return;
        socket.emit("send-message", {
            roomId,
            senderId: user.id,
            senderName: user.name,
            senderRole: userRole,
            content: messageText,
            projectId,
            contentType: "text",
        });
        setMessageText("");
        console.log("audio contects", audioContext)
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [socket, user, roomId, projectId, messageText, userRole]);

    const handleVoiceWarning = useCallback(() => {
        toast.info(
            user?.id === ownerId
                ? "Please upgrade your plan"
                : "Owner does not have access. Contact the owner for an upgrade."
        );
    }, [user, ownerId]);

    const handleEmojiClick = useCallback((emojiData: { emoji: string }) => {
        setMessageText((prev) => prev + emojiData.emoji);
    }, []);

    useEffect(() => {
        activeRef.current = true;
        return () => {
            activeRef.current = false;
            isCancelledRef.current = true;
            const recorder = mediaRecorderRef.current;
            if (recorder && recorder.state !== "inactive") recorder.stop();
            mediaStreamRef.current?.getTracks().forEach(track => track.stop());
            if (timerRef.current) clearInterval(timerRef.current);
        };
    }, []);

    useEffect(() => {
        setMessages([]);
        if (!roomId) return;
        let active = true;
        const merge = (incoming: Message[]) => {
            if (!active) return;
            setMessages(previous => {
                const byId = new Map(previous.map(message => [message._id, message]));
                for (const message of incoming) if (message.roomId === roomId && message._id) byId.set(message._id, message);
                return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(-200);
            });
        };
        const load = () => { void getChatMessagesApi(roomId).then(result => merge(result.data)).catch(() => {
            if (active) toast.error("Could not load chat history");
        }); };
        const onMessage = (message: Message) => merge([message]);
        const onError = (error: { message: string }) => toast.error(error.message);
        socket?.on("recived-message", onMessage);
        socket?.on("project:chat-error", onError);
        socket?.on("connect", load);
        load();
        return () => {
            active = false;
            socket?.off("recived-message", onMessage);
            socket?.off("project:chat-error", onError);
            socket?.off("connect", load);
        };
    }, [socket, roomId]);

    useEffect(() => { bottomRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

    useEffect(() => {
        if (!enableEmoji) return;
        const handleClickOutside = (e: MouseEvent) => {
            if (emojiRef.current && !emojiRef.current.contains(e.target as Node)) {
                setEnableEmoji(false);
            }
        };
        document.addEventListener("mousedown", handleClickOutside);
        return () => document.removeEventListener("mousedown", handleClickOutside);
    }, [enableEmoji]);

    return (
        <div className={`bg-tertiary text-center overflow-hidden py-5 flex flex-col justify-between gap-y-4 h-full ${isModal ? 'px-4 py-2' : 'px-5'}`}>
            {!isModal && <p className="text-white text-center text-3xl font-semibold">Chat With Collaborators</p>}

            {/* Role Legend */}
            <div className="flex justify-center items-center gap-x-4 text-white text-[10px] md:text-sm">
                {roles.map((role) => (
                    <div key={role} className="flex items-center gap-2">
                        <div className={`w-2 h-2 md:w-4 md:h-4 rounded-full ${roleColors[role].split(" ")[0]}`}></div>
                        <span className="capitalize">{role}</span>
                    </div>
                ))}
            </div>

            {/* Chat Messages */}
            <div className={`flex-1 min-h-0 w-full bg-primary rounded-lg px-4 py-3 flex flex-col`}>
                <div className="flex-1 flex flex-col gap-y-4 overflow-y-auto pr-2 relative custom-scrollbar">
                    {messages.map((msg, idx) => {
                        const isMe = msg.senderId === user?.id;
                        const showAvatar = idx === 0 || messages[idx - 1].senderId !== msg.senderId;

                        return (
                            <div
                                key={idx}
                                className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                            >
                                <div className="flex max-w-[80%] items-start gap-3">
                                    {showAvatar && (
                                        <Avatar title={msg.senderName}>
                                            <AvatarImage src={isMe ? user?.avatar : "https://github.com/shadcn.png"} />
                                            <AvatarFallback>{msg.senderName.slice(0, 2)}</AvatarFallback>
                                        </Avatar>
                                    )}

                                    <div className="flex flex-col">
                                        {/* ✅ Sender Name, always left-aligned */}
                                        {showAvatar && (
                                            <span className="text-xs font-semibold text-white mb-1 text-left">
                                                {isMe ? "You" : msg.senderName}
                                            </span>
                                        )}

                                        {/* Message bubble */}
                                        {msg.contentType === "audio" ? (
                                            <div className={`rounded w-[300px] ${roleColors[msg.senderRole]}`}>
                                                <AudioPlayer
                                                    src={msg.content}
                                                    showJumpControls={false}
                                                    customAdditionalControls={[]}
                                                    customVolumeControls={[]}
                                                    layout="horizontal-reverse"
                                                    style={{ borderRadius: "10px", background: "transparent" }}
                                                />
                                                <span className="text-xs text-black block mt-1 text-right">
                                                    {new Date(msg.createdAt).toLocaleTimeString([], {
                                                        hour: "2-digit",
                                                        minute: "2-digit",
                                                    })}
                                                </span>
                                            </div>
                                        ) : (
                                            <div
                                                className={`rounded px-4 py-2 whitespace-pre-wrap w-fit max-w-full ${roleColors[msg.senderRole]}`}
                                            >
                                                <p>{msg.content}</p>
                                                <span className="text-xs text-black block mt-1 text-right">
                                                    {new Date(msg.createdAt).toLocaleTimeString([], {
                                                        hour: "2-digit",
                                                        minute: "2-digit",
                                                    })}
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}


                    <div ref={bottomRef} />
                </div>

                {/* Chat Input */}
                <div className="h-fit gap-x-2 md:gap-x-3 px-2 md:px-5 py-3 bg-white flex items-center justify-between rounded-md relative">
                    <SmilePlus
                        size={32}
                        className={`${enableEmoji ? "bg-gray-700 text-white" : ""} hover:bg-gray-600 transition p-1 cursor-pointer rounded-full text-black flex-shrink-0`}
                        onClick={() => setEnableEmoji((p) => !p)}
                    />
                    <div className="flex-1 min-w-0">
                        {isRecording ? (
                            <div className="flex flex-col items-center gap-1">
                                <AudioWaveform analyser={analyser} />
                                <span className="text-[10px] md:text-sm text-black font-mono whitespace-nowrap">
                                    ⏺ {Math.floor(recordingTime / 60)}:{(recordingTime % 60).toString().padStart(2, "0")}
                                </span>
                            </div>
                        ) : (
                            <Input
                                placeholder="Message..."
                                value={messageText}
                                onChange={(e) => setMessageText(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                                disabled={isRecording}
                                className="w-full h-9 md:h-10"
                            />
                        )}
                    </div>
                    <div className="flex gap-x-2 md:gap-x-3 items-center shrink-0">
                        {isRecording ? (
                            <>
                                <div
                                    onClick={cancelRecording}
                                    title="Cancel Voice Recording"
                                    className="bg-red-500 hover:bg-red-600 text-white px-2 md:px-3 py-1.5 md:py-2 rounded-md cursor-pointer transition flex items-center gap-1"
                                >
                                    <Trash2 size={20} />
                                    <span className="hidden md:inline text-xs font-medium">Cancel</span>
                                </div>
                                <div
                                    onClick={stopAndSendRecording}
                                    title="Send Voice Message"
                                    className="bg-green hover:bg-green-600 text-black font-bold px-2 md:px-3 py-1.5 md:py-2 rounded-md cursor-pointer transition flex items-center gap-1"
                                >
                                    <Send size={20} />
                                    <span className="hidden md:inline text-xs font-semibold">Send</span>
                                </div>
                            </>
                        ) : (
                            <>
                                <div
                                    onClick={!chatSupport.voice ? handleVoiceWarning : startRecorder}
                                    className={`px-2 md:px-3 py-1.5 md:py-2 rounded-md transition ${chatSupport.voice ? 'bg-green hover:bg-green-600 cursor-pointer' : 'bg-gray-400 cursor-not-allowed'}`}
                                >
                                    {chatSupport.voice ? <Mic size={20} /> : <MicOff size={20} />}
                                </div>
                                <div
                                    onClick={handleSend}
                                    className="bg-primary text-white px-2 md:px-3 py-1.5 md:py-2 rounded-md cursor-pointer"
                                >
                                    <Send size={20} />
                                </div>
                            </>
                        )}
                    </div>
                    {enableEmoji && (
                        <div ref={emojiRef} className="absolute bottom-[130px] right-[20%] z-50">
                            <EmojiPicker onEmojiClick={handleEmojiClick} open={enableEmoji} />
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
};

export default ChatArea;
