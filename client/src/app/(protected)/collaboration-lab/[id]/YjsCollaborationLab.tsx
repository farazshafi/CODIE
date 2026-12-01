"use client";

import Editor, { OnMount } from "@monaco-editor/react";
import { MonacoBinding } from "y-monaco";
import * as Y from "yjs";
import { useEffect, useRef, useState } from "react";
import { useSocket } from "@/context/SocketContext";
import { useUserStore } from "@/stores/userStore";

interface JoinResult {
    ok: boolean;
    role?: "owner" | "editor" | "viewer";
    error?: string;
}

interface SyncState {
    projectId: string;
    state: Uint8Array | ArrayBuffer | number[];
    language: string;
}

interface RemoteUpdate {
    projectId: string;
    update: Uint8Array | ArrayBuffer | number[];
}

const remoteOrigin = Symbol("remote-yjs-update");

function toUint8Array(value: Uint8Array | ArrayBuffer | number[]): Uint8Array {
    if (value instanceof Uint8Array) return value;
    if (value instanceof ArrayBuffer) return new Uint8Array(value);
    return Uint8Array.from(value);
}

export default function YjsCollaborationLab({ projectId }: { projectId: string }) {
    const { socket, isConnected } = useSocket();
    const user = useUserStore((state) => state.user);
    const editorRef = useRef<Parameters<OnMount>[0] | null>(null);
    const documentRef = useRef<Y.Doc | null>(null);
    const bindingRef = useRef<MonacoBinding | null>(null);
    const joinedRef = useRef(false);
    const canEditRef = useRef(false);
    const [editorReady, setEditorReady] = useState(false);
    const [synced, setSynced] = useState(false);
    const [canEdit, setCanEdit] = useState(false);
    const [language, setLanguage] = useState("javascript");
    const [error, setError] = useState<string | null>(null);

    const handleEditorMount: OnMount = (editor) => {
        editorRef.current = editor;
        setEditorReady(true);
    };

    useEffect(() => {
        if (!socket || !user || !projectId) return;

        const doc = new Y.Doc();
        documentRef.current = doc;
        joinedRef.current = false;
        canEditRef.current = false;
        setSynced(false);
        setError(null);

        const handleSyncState = (data: SyncState) => {
            if (data.projectId !== projectId) return;
            Y.applyUpdate(doc, toUint8Array(data.state), remoteOrigin);
            setLanguage(data.language || "javascript");
            setSynced(true);

            // Send any local edits made while disconnected back to the server.
            if (canEditRef.current) {
                socket.emit("collab:update", {
                    projectId,
                    update: Y.encodeStateAsUpdate(doc),
                });
            }
        };

        const handleRemoteUpdate = (data: RemoteUpdate) => {
            if (data.projectId !== projectId) return;
            Y.applyUpdate(doc, toUint8Array(data.update), remoteOrigin);
        };

        const handleLocalUpdate = (update: Uint8Array, origin: unknown) => {
            if (origin === remoteOrigin || !joinedRef.current || !canEditRef.current || !socket.connected) return;
            socket.emit("collab:update", { projectId, update });
        };

        const handleCollaborationError = (data: { message?: string }) => {
            setError(data.message || "The collaboration update was rejected");
        };

        const handlePermissionChange = (data: { projectId: string; role: "owner" | "editor" | "viewer" | null }) => {
            if (data.projectId !== projectId) return;
            const allowed = data.role === "owner" || data.role === "editor";
            canEditRef.current = allowed;
            setCanEdit(allowed);
            if (!data.role) setError("Your access to this project was removed");
        };

        const handleDisconnect = () => {
            joinedRef.current = false;
            setSynced(false);
        };

        const joinProject = () => {
            socket.emit("join-project", { projectId }, (result: JoinResult) => {
                if (!result?.ok) {
                    setError(result?.error || "Could not join this project");
                    return;
                }
                joinedRef.current = true;
                const allowed = result.role === "owner" || result.role === "editor";
                canEditRef.current = allowed;
                setCanEdit(allowed);
                socket.emit("collab:request-sync", { projectId });
            });
        };

        doc.on("update", handleLocalUpdate);
        socket.on("collab:sync-state", handleSyncState);
        socket.on("collab:update", handleRemoteUpdate);
        socket.on("collaboration-error", handleCollaborationError);
        socket.on("collaboration-permission-changed", handlePermissionChange);
        socket.on("disconnect", handleDisconnect);
        socket.on("connect", joinProject);

        if (socket.connected) joinProject();

        return () => {
            doc.off("update", handleLocalUpdate);
            socket.off("collab:sync-state", handleSyncState);
            socket.off("collab:update", handleRemoteUpdate);
            socket.off("collaboration-error", handleCollaborationError);
            socket.off("collaboration-permission-changed", handlePermissionChange);
            socket.off("disconnect", handleDisconnect);
            socket.off("connect", joinProject);
            if (joinedRef.current && socket.connected) socket.emit("leave-project");
            bindingRef.current?.destroy();
            bindingRef.current = null;
            editorRef.current = null;
            documentRef.current = null;
            doc.destroy();
        };
    }, [socket, projectId, user]);

    useEffect(() => {
        const editor = editorRef.current;
        const doc = documentRef.current;
        if (!editorReady || !synced || !editor || !doc || bindingRef.current) return;

        const model = editor.getModel();
        if (!model) return;
        bindingRef.current = new MonacoBinding(doc.getText("code"), model, new Set([editor]));

        return () => {
            bindingRef.current?.destroy();
            bindingRef.current = null;
        };
    }, [editorReady, synced]);

    return (
        <main className="flex h-screen flex-col bg-[#0a0b10] text-white">
            <header className="flex items-center justify-between border-b border-white/10 px-5 py-3">
                <div>
                    <h1 className="text-sm font-semibold">Yjs collaboration lab</h1>
                    <p className="text-xs text-gray-400">Experimental, in-memory shared document</p>
                </div>
                <div className="text-xs text-gray-300">
                    {!isConnected ? "Socket disconnected" : !synced ? "Syncing document…" : canEdit ? "Editor" : "Viewer"}
                </div>
            </header>
            {error && <p role="alert" className="border-b border-red-400/20 bg-red-950/40 px-5 py-2 text-sm text-red-200">{error}</p>}
            <section className="min-h-0 flex-1">
                <Editor
                    height="100%"
                    language={language}
                    theme="vs-dark"
                    onMount={handleEditorMount}
                    options={{
                        readOnly: !synced || !canEdit,
                        minimap: { enabled: false },
                        scrollBeyondLastLine: false,
                        fontSize: 15,
                    }}
                />
            </section>
        </main>
    );
}
