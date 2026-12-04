import { createContext, useContext, useEffect, useState } from "react";
import { refreshAuthentication } from "@/lib/axiosInstance";
import { io, Socket } from "socket.io-client";

const rawSocketUrl =
    process.env.NEXT_PUBLIC_SOCKET_URL ||
    (process.env.NEXT_PUBLIC_API_BASE_URL || process.env.NEXT_PUBLIC_API_URL)?.replace(/\/api\/?$/, "") ||
    "";

const SOCKET_URL =
    typeof window !== "undefined" && window.location.hostname !== "localhost" && rawSocketUrl.includes("localhost")
        ? ""
        : rawSocketUrl;

type SocketContextType = {
    socket: Socket | null;
    isConnected: boolean;
};

const SocketContext = createContext<SocketContextType>({
    socket: null,
    isConnected: false,
});

export function SocketProvider({ userId, token, children }: { userId?: string; token?: string; children: React.ReactNode }) {
    const [socket, setSocket] = useState<Socket | null>(null);
    const [isConnected, setIsConnected] = useState(false);

    useEffect(() => {
        if (!userId || !token) return;
        setIsConnected(false);

        const connection = io(SOCKET_URL, {
            transports: ["websocket", "polling"],
            reconnectionAttempts: 10,
            autoConnect: true,
            auth: { token },
        });

        setSocket(connection);
        const socket = connection;

        socket.on("connect", () => {
            setIsConnected(true);
        });

        const refresh = () => { void refreshAuthentication(token).catch(() => undefined); };
        socket.on("auth:expired", refresh);
        socket.on("connect_error", (error) => {
            if (error.message === "Invalid or expired access token") refresh();
        });
        socket.on("disconnect", () => {
            setIsConnected(false);
        });


        return () => {
            socket.off();
            socket.disconnect();
            setSocket(null);
        };

    }, [userId, token]);

    return (
        <SocketContext.Provider value={{ socket, isConnected }}>
            {children}
        </SocketContext.Provider>
    )
}

export function useSocket() {
    return useContext(SocketContext);
}
