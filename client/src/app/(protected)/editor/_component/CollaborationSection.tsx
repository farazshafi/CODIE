"use client"
import React, { useEffect, useState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Handshake, UserRoundPlus } from "lucide-react";
import { useMutationHook } from "@/hooks/useMutationHook";
import { ensureProjectRoomApi, getRoomByProjectIdApi } from "@/apis/roomApi";
import { useParams } from "next/navigation";
import { useEditorStore } from "@/stores/editorStore";
import { useUserStore } from "@/stores/userStore";
import { useSocket } from "@/context/SocketContext";
import { toast } from "sonner";
import {
    Tooltip,
    TooltipContent,
    TooltipTrigger,
} from "@/components/ui/tooltip"
import { setProjectCollaborationApi } from "@/apis/projectApi";
import { flushProjectEdits } from "../_hooks/projectEditFlush";
import InvitationModal from "./InvitationModal";
import RoomRequests from "./RoomRequests";

const CollaborationSection = () => {
    const [hasRoom, setHasRoom] = useState(false);
    const [isChanging, setIsChanging] = useState(false);
    const live = useEditorStore((state) => state.collaborationEnabled);
    const paused = useEditorStore((state) => state.collaborationPaused);
    const [showInvitationModal, setShowInvitationModal] = useState(false);
    const [copyMessage, setCopyMessage] = useState("Click to copy");
    const [tooltipOpen, setTooltipOpen] = useState(false);
    const timeoutRef = useRef<NodeJS.Timeout | null>(null);

    const roomId = useEditorStore((state) => state.roomId);
    const setRoomId = useEditorStore((state) => state.setRoomId);
    const user = useUserStore((state) => state.user);
    const setOwnerIdInStore = useEditorStore((state) => state.setOwnerId);
    const ownerId = useEditorStore((state) => state.ownerId);
    const setContributionEnabled = useEditorStore((state) => state.setContributionEnabled);
    const { socket } = useSocket();

    const params = useParams();
    const { id } = params;

    const { mutate: getRoomByProjectId } = useMutationHook(getRoomByProjectIdApi, {
        onSuccess(res) {
            setRoomId(res.data.roomId);
            setHasRoom(true);
            setOwnerIdInStore(res.data.owner);
            setContributionEnabled(!paused);
        },
        onError() {
            setHasRoom(false);
            setContributionEnabled(false);
            setRoomId(null);
        },
    });

    const handleCollaboration = async (enabled: boolean) => {
        if (typeof id !== "string" || isChanging) return;
        setIsChanging(true);
        try {
            await flushProjectEdits(id);
            if (enabled && !hasRoom) await ensureProjectRoomApi(id);
            await setProjectCollaborationApi({ projectId: id, enabled });
            window.location.reload();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Could not change collaboration");
        } finally { setIsChanging(false); }
    };

    const handleInvitation = () => {
        setShowInvitationModal(true);
    };

    const handleModalClose = () => {
        setShowInvitationModal(false);
    };

    const copyRoomId = async () => {
        if (!roomId) return;
        try {
            await navigator.clipboard.writeText(roomId);
            setCopyMessage("Copied!");
        } catch {
            setCopyMessage("Failed to copy!");
        }

        setTooltipOpen(false);
        setTimeout(() => setTooltipOpen(true), 0);

        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => {
            setCopyMessage("Click to copy");
            setTooltipOpen(false);
        }, 2000);
    };

    useEffect(() => {
        if (id) {
            getRoomByProjectId(id as string);
        }
    }, [id, paused]);

    useEffect(() => {
        if (!socket || !id) return;
        const refetchCollaborators = () => getRoomByProjectId(id as string);
        socket.on("update-request", refetchCollaborators);
        return () => {
            socket.off("update-request", refetchCollaborators);
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
        };
    }, [socket, id]);

    return (
        <div className="flex flex-row items-center justify-between w-full md:w-auto md:justify-start gap-x-3">
            {hasRoom && !paused ? (
                <div className="flex flex-row items-center justify-between w-full md:w-auto md:justify-start gap-x-3">
                    <div className="flex p-2 px-3 rounded-md bg-tertiary border border-white/10">
                        <p className="text-sm text-white font-medium">
                            Room:
                            {roomId && (
                                <Tooltip open={tooltipOpen}>
                                    <TooltipTrigger asChild>
                                        <span
                                            onClick={copyRoomId}
                                            className="ml-2 px-2 cursor-pointer hover:bg-green-500 hover:text-white transition-colors font-mono font-bold py-0.5 bg-white text-black rounded"
                                        >
                                            #{roomId}
                                        </span>
                                    </TooltipTrigger>
                                    <TooltipContent>
                                        <p>{copyMessage}</p>
                                    </TooltipContent>
                                </Tooltip>
                            )}
                        </p>
                    </div>
                    {user?.id === ownerId && (
                        <div className="flex items-center gap-x-3">
                            <Button
                                onClick={handleInvitation}
                                size="sm"
                                className="bg-gradient-to-r from-green-500 to-blue-600 hover:from-green-600 hover:to-blue-700 text-white shadow-lg shadow-blue-500/20"
                            >
                                <UserRoundPlus className="w-4 h-4 mr-2" />
                                Invite
                            </Button>
                            <RoomRequests roomID={roomId as string} />
                            {!live && <Button size="sm" disabled={isChanging} onClick={() => handleCollaboration(true)}>Enable live editing</Button>}
                            <Button size="sm" disabled={isChanging} onClick={() => handleCollaboration(false)}>Disable collaboration</Button>
                        </div>
                    )}
                </div>
            ) : user?.id && user.id === ownerId ? (
                <Button
                    disabled={isChanging}
                    onClick={() => handleCollaboration(true)}
                    size="sm"
                    className="bg-gradient-to-r from-green-400 to-blue-500 hover:from-green-500 hover:to-blue-600 text-white shadow-lg shadow-green-500/20 transition-all active:scale-95"
                >
                    <Handshake className="w-4 h-4 mr-2" />
                    Enable Collaboration
                </Button>
            ) : null}

            {showInvitationModal && roomId && (
                <InvitationModal hanldeModalClose={handleModalClose} roomId={roomId} />
            )}
        </div>
    );
};

export default CollaborationSection;
