import { registerProjectFlush } from "./projectEditFlush";
import { useEffect, useRef, useState, type RefObject } from "react";
import type { Socket } from "socket.io-client";
import * as monaco from "monaco-editor";
import * as Y from "yjs";
import { MonacoBinding } from "y-monaco";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";
import throttle from "lodash/throttle";
import { toast } from "sonner";

export type ProjectCursors = Record<string, { line: number; column: number; name: string; color: string }>;

type Options = {
  collaborationEnabled: boolean; socket: Socket | null; projectId: string;
  userId?: string; userName?: string; editorReady: boolean;
  editorRef: RefObject<monaco.editor.IStandaloneCodeEditor | null>;
  isEditable: boolean; isEditableRef: RefObject<boolean>;
  setLanguage: (language: string) => void;
  setRemoteCursors: (cursors: ProjectCursors) => void;
};

export function useProjectYjs({ collaborationEnabled, socket, projectId, userId, userName, editorReady,
  editorRef, isEditable, isEditableRef, setLanguage, setRemoteCursors }: Options) {
  const [collaborationSynced, setCollaborationSynced] = useState(false);
  const collaborationDocRef = useRef<Y.Doc | null>(null);
  const awarenessRef = useRef<Awareness | null>(null);
  const collaborationBindingRef = useRef<MonacoBinding | null>(null);
  const pending = useRef<Uint8Array[]>([]);

  useEffect(() => {
    if (!collaborationEnabled || !socket || !projectId || !userId || !editorReady || !editorRef.current) return;
    const doc = collaborationDocRef.current || new Y.Doc();
    collaborationDocRef.current = doc;
    const awareness = new Awareness(doc);
    awarenessRef.current = awareness;
    const remoteOrigin = "remote-yjs-update";
    const remoteAwarenessOrigin = "remote-yjs-awareness";
    let joined = false;
    let synced = false;
    let disposed = false;
    let inFlight = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const flush = () => {
      if (disposed || !joined || !synced || inFlight || !socket.connected || !isEditableRef.current || !pending.current.length) return;
      inFlight = true;
      const count = pending.current.length;
      const update = Y.mergeUpdates(pending.current.slice(0, count));
      socket.timeout(8000).emit("collab:update", { projectId, update }, (error: Error | null, ack?: { ok: boolean; retryable?: boolean }) => {
        if (disposed) return;
        inFlight = false;
        if (ack?.ok) pending.current.splice(0, count);
        else if (!error && ack?.retryable !== true) {
          toast.error("Your latest edit could not be saved. Copy it before leaving.");
          return;
        }
        if (pending.current.length) {
          if (timer) clearTimeout(timer);
          timer = setTimeout(() => { timer = undefined; flush(); }, ack?.ok ? 120 : 1000);
        }
      });
    };

    const unregister = registerProjectFlush(projectId, async () => {
      const deadline = Date.now() + 5000;
      while (pending.current.length && Date.now() < deadline && socket.connected) {
        flush();
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      if (pending.current.length) throw new Error("Code is still unsaved. Copy it or reconnect before changing collaboration.");
    });
    const warnIfUnsaved = (event: BeforeUnloadEvent) => {
      if (pending.current.length) { event.preventDefault(); event.returnValue = ""; }
    };
    window.addEventListener("beforeunload", warnIfUnsaved);
    setCollaborationSynced(false);
    editorRef.current?.updateOptions({ readOnly: true });

    const handleLocalUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === remoteOrigin || !isEditableRef.current) return;
      pending.current.push(update);
      if (!timer) timer = setTimeout(() => { timer = undefined; flush(); }, 120);
    };
    const sendLocalAwareness = throttle(() => {
      if (!joined || !socket.connected || !isEditableRef.current || !awareness.getLocalState()) return;
      socket.emit("collab:awareness-update", {
        projectId,
        clientId: doc.clientID,
        update: encodeAwarenessUpdate(awareness, [doc.clientID]),
      });
    }, 60, { leading: true, trailing: true });
    const handleAwarenessUpdate = ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === remoteAwarenessOrigin || ![...added, ...updated, ...removed].includes(doc.clientID)) return;
      sendLocalAwareness();
    };
    const updateRemoteCursors = () => {
      const model = editorRef.current?.getModel();
      if (!model) return;
      const cursors: ProjectCursors = {};
      awareness.getStates().forEach((state, clientId) => {
        if (clientId === doc.clientID || !state.selection?.head) return;
        const position = Y.createAbsolutePositionFromRelativePosition(state.selection.head, doc);
        if (!position || position.type !== doc.getText("code")) return;
        const point = model.getPositionAt(position.index);
        const profile = state.user || {};
        cursors[String(clientId)] = {
          line: point.lineNumber,
          column: point.column,
          name: typeof profile.name === "string" ? profile.name : "Editor",
          color: typeof profile.color === "string" ? profile.color : "#4f8cff",
        };
      });
      setRemoteCursors(cursors);
    };
    const handleSync = (data: { projectId: string; state: Uint8Array | ArrayBuffer | number[]; language: string }) => {
      if (data.projectId !== projectId) return;
      const update = data.state instanceof Uint8Array ? data.state
        : data.state instanceof ArrayBuffer ? new Uint8Array(data.state) : Uint8Array.from(data.state);
      Y.applyUpdate(doc, update, remoteOrigin);
      if (pending.current.length) Y.applyUpdate(doc, Y.mergeUpdates(pending.current), remoteOrigin);
      synced = true;
      flush();
      if (data.language) setLanguage(data.language);
      collaborationBindingRef.current?.destroy();
      const model = editorRef.current?.getModel();
      if (model && editorRef.current) {
        collaborationBindingRef.current = new MonacoBinding(doc.getText("code"), model, new Set([editorRef.current]), awareness);
        if (isEditableRef.current) {
          const selection = editorRef.current.getSelection();
          if (selection) {
            let anchorIndex = model.getOffsetAt(selection.getStartPosition());
            let headIndex = model.getOffsetAt(selection.getEndPosition());
            if (selection.getDirection() === monaco.SelectionDirection.RTL) {
              [anchorIndex, headIndex] = [headIndex, anchorIndex];
            }
            const text = doc.getText("code");
            awareness.setLocalStateField("selection", {
              anchor: Y.createRelativePositionFromTypeIndex(text, anchorIndex),
              head: Y.createRelativePositionFromTypeIndex(text, headIndex),
            });
          }
        }
      }
      if (isEditableRef.current) awareness.setLocalStateField("user", { name: userName });
      setCollaborationSynced(true);
      editorRef.current?.updateOptions({ readOnly: !isEditableRef.current });
      if (isEditableRef.current) sendLocalAwareness();
    };
    const handleRemoteUpdate = (data: { projectId: string; update: Uint8Array | ArrayBuffer | number[] }) => {
      if (data.projectId !== projectId) return;
      const update = data.update instanceof Uint8Array ? data.update
        : data.update instanceof ArrayBuffer ? new Uint8Array(data.update) : Uint8Array.from(data.update);
      Y.applyUpdate(doc, update, remoteOrigin);
    };
    const handleAwareness = (data: { projectId: string; update: Uint8Array | ArrayBuffer | number[] }) => {
      if (data.projectId !== projectId) return;
      const update = data.update instanceof Uint8Array ? data.update
        : data.update instanceof ArrayBuffer ? new Uint8Array(data.update) : Uint8Array.from(data.update);
      applyAwarenessUpdate(awareness, update, remoteAwarenessOrigin);
    };
    const handleAwarenessSync = (data: { projectId: string; update: Uint8Array | ArrayBuffer | number[] }) => {
      if (data.projectId === projectId) handleAwareness({ ...data, update: data.update });
    };
    const handlePermissionChanged = (data: { projectId: string; role: "owner" | "editor" | "viewer" | null }) => {
      if (data.projectId !== projectId) return;
      if (data.role === "owner" || data.role === "editor") {
        awareness.setLocalStateField("user", { name: userName });
        return;
      }
      socket.emit("collab:awareness-remove", { projectId, clientId: doc.clientID });
      awareness.setLocalState(null);
    };
    const handleJoin = (result: { ok: boolean; role?: string; error?: string }) => {
      if (disposed) return;
      if (!result?.ok) {
        toast.error(result?.error || "Could not join collaborative editing");
        return;
      }
      joined = true;
      socket.emit("collab:request-sync", { projectId });
    };
    const join = () => socket.timeout(8000).emit("join-project", { projectId }, (error: Error | null, result: { ok: boolean; role?: string; error?: string }) => {
      if (!disposed && error) toast.error("Could not join collaborative editing. Reconnect to try again.");
      if (!error) handleJoin(result);
    });
    const handleDisconnect = () => {
      joined = false;
      synced = false;
      editorRef.current?.updateOptions({ readOnly: true });
      setCollaborationSynced(false);
      collaborationBindingRef.current?.destroy();
      collaborationBindingRef.current = null;
    };

    doc.on("update", handleLocalUpdate);
    awareness.on("update", handleAwarenessUpdate);
    awareness.on("change", updateRemoteCursors);
    socket.on("collab:sync-state", handleSync);
    socket.on("collab:update", handleRemoteUpdate);
    socket.on("collab:awareness-update", handleAwareness);
    socket.on("collab:awareness-sync", handleAwarenessSync);
    socket.on("collaboration-permission-changed", handlePermissionChanged);
    socket.on("disconnect", handleDisconnect);
    socket.on("connect", join);
    if (socket.connected) join();

    return () => {
      disposed = true;
      unregister();
      window.removeEventListener("beforeunload", warnIfUnsaved);
      if (timer) clearTimeout(timer);
      doc.off("update", handleLocalUpdate);
      awareness.off("update", handleAwarenessUpdate);
      awareness.off("change", updateRemoteCursors);
      socket.off("collab:sync-state", handleSync);
      socket.off("collab:update", handleRemoteUpdate);
      socket.off("collab:awareness-update", handleAwareness);
      socket.off("collab:awareness-sync", handleAwarenessSync);
      socket.off("collaboration-permission-changed", handlePermissionChanged);
      socket.off("disconnect", handleDisconnect);
      socket.off("connect", join);
      collaborationBindingRef.current?.destroy();
      collaborationBindingRef.current = null;
      if (socket.connected && isEditableRef.current) {
        socket.emit("collab:awareness-remove", { projectId, clientId: doc.clientID });
      }
      sendLocalAwareness.cancel();
      awareness.destroy();
      awarenessRef.current = null;
      collaborationDocRef.current = null;
      doc.destroy();
    };
  }, [collaborationEnabled, socket, projectId, userId, userName, editorReady, setLanguage]);

  useEffect(() => {
    const doc = collaborationDocRef.current;
    const awareness = awarenessRef.current;
    const editor = editorRef.current;
    const model = editor?.getModel();
    if (!collaborationEnabled || !collaborationSynced || !socket?.connected || !doc || !awareness || !editor || !model) return;

    if (!isEditable) {
      if (awareness.getLocalState()?.user) {
        socket.emit("collab:awareness-remove", { projectId, clientId: doc.clientID });
        awareness.setLocalState(null);
      }
      return;
    }

    awareness.setLocalStateField("user", { name: userName || "Editor" });
    const selection = editor.getSelection();
    if (selection) {
      let anchorIndex = model.getOffsetAt(selection.getStartPosition());
      let headIndex = model.getOffsetAt(selection.getEndPosition());
      if (selection.getDirection() === monaco.SelectionDirection.RTL) [anchorIndex, headIndex] = [headIndex, anchorIndex];
      const text = doc.getText("code");
      awareness.setLocalStateField("selection", {
        anchor: Y.createRelativePositionFromTypeIndex(text, anchorIndex),
        head: Y.createRelativePositionFromTypeIndex(text, headIndex),
      });
    }
    socket.emit("collab:awareness-update", {
      projectId,
      clientId: doc.clientID,
      update: encodeAwarenessUpdate(awareness, [doc.clientID]),
    });
  }, [collaborationEnabled, collaborationSynced, isEditable, socket, projectId, userName]);


  return collaborationSynced;
}
