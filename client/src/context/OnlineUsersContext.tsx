"use client";

import React, { createContext, useContext, useCallback, useEffect, useState } from "react";
import { useSocket } from "@/context/SocketContext";
import { useEditorStore } from "@/stores/editorStore";
import { toast } from "sonner";

interface OnlineUsersContextType {
    onlineUsers: string[];
    isConnected: boolean;
}

const OnlineUsersContext = createContext<OnlineUsersContextType>({
    onlineUsers: [],
    isConnected: false,
});

export const OnlineUsersProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const { socket, isConnected } = useSocket();
    const projectId = useEditorStore((state) => state.projectId);
    const [onlineUsers, setOnlineUsers] = useState<string[]>([]);

    const handleOnlineUsers = useCallback((users: string[]) => {
        setOnlineUsers(users);
    }, []);

    const handleUserJoin = useCallback(({ message }: { message: string }) => {
        toast.success(message);
    }, []);

    const handleUserLeft = useCallback(({ message }: { message: string }) => {
        toast.info(message);
    }, []);

    useEffect(() => {
        if (!socket || !projectId) return;

        const join = () => socket.emit("join-project", { projectId });
        const offline = () => setOnlineUsers([]);

        socket.off("online-users", handleOnlineUsers);
        socket.off("user-joined", handleUserJoin);
        socket.off("user-left", handleUserLeft);

        socket.on("online-users", handleOnlineUsers);
        socket.on("user-joined", handleUserJoin);
        socket.on("user-left", handleUserLeft);

        socket.on("connect", join);
        socket.on("disconnect", offline);
        if (socket.connected) join();
        return () => {
            socket.off("connect", join);
            socket.off("disconnect", offline);
            if (socket.connected) socket.emit("leave-project");
            socket.off("online-users", handleOnlineUsers);
            socket.off("user-joined", handleUserJoin);
            socket.off("user-left", handleUserLeft);
        };
    }, [socket, projectId, handleOnlineUsers, handleUserJoin, handleUserLeft]);

    return (
        <OnlineUsersContext.Provider value={{ onlineUsers, isConnected }}>
            {children}
        </OnlineUsersContext.Provider>
    );
};

export const useOnlineUsersContext = () => {
    return useContext(OnlineUsersContext);
};
