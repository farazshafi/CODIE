import { useEffect, useRef, useCallback, useState, useMemo } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import * as monaco from 'monaco-editor';
import { useCodeEditorStore } from "@/stores/useCodeEditorStore";
import debounce from "lodash.debounce";
import throttle from "lodash/throttle";
import { useUserStore } from "@/stores/userStore";
import { useEditorStore } from "@/stores/editorStore";
import { useSocket } from "@/context/SocketContext";
import { useMutationHook } from "@/hooks/useMutationHook";
import { getCodeApi, saveCodeApi } from "@/apis/projectApi";
import { checkIsEligibleToEditApi } from "@/apis/roomApi";
import { toast } from "sonner";
import { AxiosError } from "axios";
import { defineMonacoThemes } from "../_constants";
import { MonacoBinding } from "y-monaco";
import * as Y from "yjs";
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate } from "y-protocols/awareness";

export default function EditorPanel({ id: projectId }: { id: string }) {
  const { language, theme, fontSize, setLanguage, reset } = useCodeEditorStore();
  const user = useUserStore((state) => state.user);
  const ownerId = useEditorStore((state) => state.ownerId);
  const roomId = useEditorStore((state) => state.roomId);
  // const projectId = useEditorStore((state) => state.projectId);
  const setContributionEnabled = useEditorStore((state) => state.setContributionEnabled)
  const setEditor = useCodeEditorStore(state => state.setEditor);

  const isContributionEnabled = useEditorStore((state) => state.isContributionEnabled)
  const { socket } = useSocket();

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorationIdsRef = useRef<string[]>([]);
  const awarenessStylesRef = useRef<HTMLStyleElement | null>(null);
  const addedWidgetIdsRef = useRef<Set<string>>(new Set());
  const initialCodeRef = useRef<string | null>(null);
  const [lastValidCode, setLastValidCode] = useState<string>("");
  const [isEditable, setIsEditable] = useState<boolean>(false);
  const [projectLoaded, setProjectLoaded] = useState(false);
  const [collaborationEnabled, setCollaborationEnabled] = useState(false);
  const [collaborationSynced, setCollaborationSynced] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const collaborationEnabledRef = useRef(false);
  const collaborationDocRef = useRef<Y.Doc | null>(null);
  const awarenessRef = useRef<Awareness | null>(null);
  const collaborationBindingRef = useRef<MonacoBinding | null>(null);

  const [remoteCursors, setRemoteCursors] = useState<{ [userId: string]: { line: number, column: number, name: string, color: string } }>({});
  const isEditableRef = useRef(isEditable);
  const isApplyingRemoteEdit = useRef(false);
  const isInitialLoading = useRef(false);

  /** ✅ API mutations */
  const { mutate: getCode } = useMutationHook(getCodeApi, {
    onSuccess(data) {
      const projectData = data.data.data;
      setProjectLoaded(true);
      console.log("project Data: ", projectData)
      const initialCode = projectData.projectCode || "";
      collaborationEnabledRef.current = Boolean(projectData.collaborationEnabled);
      setCollaborationEnabled(Boolean(projectData.collaborationEnabled));
      setCollaborationSynced(false);
      initialCodeRef.current = initialCode;
      setLastValidCode(initialCode);

      if (editorRef.current) {
        isInitialLoading.current = true;
        editorRef.current.setValue(initialCode);
        isInitialLoading.current = false;
      }

      if (projectData.projectLanguage) {
        setLanguage(projectData.projectLanguage);
      }

    },
  });

  const { mutate: checkPermission } = useMutationHook(checkIsEligibleToEditApi, {
    onSuccess(data) {
      setIsEditable(data.data.isAllowed || false);
      setContributionEnabled(true);
    },
    onError(error: unknown) {
      const err = error as AxiosError<{ message: string }>;
      if (err.response?.data?.message === "Room Not found!") {
        setIsEditable(true);
        setContributionEnabled(false);
      } else {
        setIsEditable(false);
        setContributionEnabled(false);
      }
    }
  });

  const { mutate: saveCode } = useMutationHook(saveCodeApi, {
    onSuccess() {
      console.log("Code saved successfully");
    },
  });

  /** ✅ Fetch initial code and permission */
  const fetchInitialData = useCallback(() => {
    if (!projectId || !user) return;

    getCode(projectId);

    if (roomId && user?.id) {
      checkPermission({ roomId });
    } else {
      setIsEditable(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, roomId, user?.id]);


  /** ✅ Save full code (debounced for DB persistence) */
  const debouncedSaveCode = useMemo(
    () =>
      debounce((updatedCode: string) => {
        if (isContributionEnabled) {
          if (!projectId || user?.id !== ownerId) return;
          saveCode({ code: updatedCode, projectId });
          setLastValidCode(updatedCode);
        } else {
          if (projectId) {
            saveCode({ code: updatedCode, projectId });
          }
          setLastValidCode(updatedCode);
        }
      }, 3000),
    [projectId, saveCode, isContributionEnabled, ownerId, user?.id])

  /** ✅ Handle error from backend */
  useEffect(() => {
    if (!socket) return;
    socket.on("error", (err: any) => {
      const msg = typeof err === "string" ? err : err?.message || "An error occurred";
      toast.error(msg, { id: "socket-error" });
      if (editorRef.current) {
        editorRef.current.setValue(lastValidCode); // revert to previous valid code
      }
    });
    const handleCollaborationError = (err: { message?: string }) => {
      toast.error(err?.message || "Collaboration update was rejected", { id: "collaboration-error" });
    };
    socket.on("collaboration-error", handleCollaborationError);
    return () => {
      socket.off("error");
      socket.off("collaboration-error", handleCollaborationError);
    };
  }, [socket, lastValidCode]);

  useEffect(() => {
    isEditableRef.current = isEditable;
  }, [isEditable]);

  /** ✅ On editor mount */
  const handleEditorMount: OnMount = (editor) => {
    editorRef.current = editor;
    setEditorReady(true);
    setEditor(editor);

    if (initialCodeRef.current !== null) {
      editor.setValue(initialCodeRef.current);
    }

    /** ✅ Handle real-time content changes via code-delta */
    editor.onDidChangeModelContent((e) => {
      // Ignore programmatic remote changes or initial load to prevent loops/duplications
      if (isApplyingRemoteEdit.current || isInitialLoading.current) return;
      // YjsBinding translates Monaco model changes into CRDT updates; do not send
      // the legacy range events or full-text REST save for this project.
      if (collaborationEnabledRef.current) return;

      const changes = e.changes;
      for (const change of changes) {
        const { range, text } = change;

        // Emit real-time delta change if in a project
        if (socket && projectId && isEditableRef.current) {
          socket.emit("code-delta", {
            projectId,
            range: {
              startLineNumber: range.startLineNumber,
              startColumn: range.startColumn,
              endLineNumber: range.endLineNumber,
              endColumn: range.endColumn,
            },
            text,
          });
        }
      }

      // Save code to DB (debounced)
      debouncedSaveCode(editor.getValue());
    });

    const sendCursorUpdate = throttle((position: monaco.Position) => {
      if (!socket || !user?.id || !isEditableRef.current || collaborationEnabledRef.current) return;
      socket.emit("cursor-update", {
        projectId,
        position: { lineNumber: position.lineNumber, column: position.column },
      });
    }, 60, { leading: true, trailing: true });

    const cursorListener = editor.onDidChangeCursorPosition((e) => sendCursorUpdate(e.position));

    return () => {
      cursorListener.dispose();
      sendCursorUpdate.cancel();
    };
  };

  /** ✅ Remote cursor updates */
  useEffect(() => {
    if (!socket) return;

    socket.on("cursor-update", ({ userId, userName, color, position, line }) => {
      if (collaborationEnabledRef.current) return;
      if (collaborationEnabledRef.current) return;
      if (userId === user?.id) return;
      const lineNumber = position?.lineNumber ?? line ?? 1;
      const column = position?.column ?? 1;

      setRemoteCursors(prev => ({
        ...prev,
        [userId]: { line: lineNumber, column, name: userName, color }
      }));
    });

    socket.on("cursor-remove", ({ userId }: { userId: string }) => {
      setRemoteCursors(prev => {
        const updated = { ...prev };
        delete updated[userId];
        return updated;
      });
    });

    return () => {
      socket.off("cursor-update");
      socket.off("cursor-remove");
    };
  }, [socket, user?.id]);

  useEffect(() => {
    if (!editorRef.current || !monaco) return;
    const editor = editorRef.current;

    const decorations = Object.entries(remoteCursors).map(([clientId, { line, column }]) => ({
      range: new monaco.Range(line, column, line, column + 1),
      options: {
        className: `remote-cursor remote-cursor-${clientId}`,
      }
    }));

    decorationIdsRef.current = editor.deltaDecorations(decorationIdsRef.current, decorations);
  }, [remoteCursors]);

  useEffect(() => {
    if (!awarenessStylesRef.current) {
      awarenessStylesRef.current = document.createElement("style");
      awarenessStylesRef.current.dataset.collaborationAwareness = "true";
      document.head.appendChild(awarenessStylesRef.current);
    }
    awarenessStylesRef.current.textContent = Object.entries(remoteCursors).map(([clientId, cursor]) => {
      if (!/^\d+$/.test(clientId) || !/^#[\da-f]{6}$/i.test(cursor.color)) return "";
      return `
        .yRemoteSelection-${clientId} { background-color: ${cursor.color}40; }
        .yRemoteSelectionHead-${clientId} { border-left: 2px solid ${cursor.color}; }
        .remote-cursor-${clientId} { border-left: 2px solid ${cursor.color}; }
      `;
    }).join("\n");
  }, [remoteCursors]);

  useEffect(() => () => {
    awarenessStylesRef.current?.remove();
    awarenessStylesRef.current = null;
  }, []);

  useEffect(() => {
    if (!editorRef.current || !monaco) return;
    const editor = editorRef.current;

    // Remove all previously rendered content widgets
    addedWidgetIdsRef.current.forEach(widgetId => {
      try {
        editor.removeContentWidget({
          getId: () => widgetId,
          getDomNode: () => document.createElement('div'),
          getPosition: () => null
        });
      } catch { }
    });
    addedWidgetIdsRef.current.clear();

    // Add widgets for each current remote cursor
    Object.entries(remoteCursors).forEach(([uid, { line, column, name, color }]) => {
      const widgetId = `cursor-label-${uid}`;
      editor.addContentWidget({
        getId: () => widgetId,
        getDomNode: () => {
          const node = document.createElement('div');
          node.style.background = color;
          node.style.color = '#fff';
          node.style.padding = '2px 6px';
          node.style.borderRadius = '4px';
          node.style.fontSize = '12px';
          node.style.position = 'absolute';
          node.style.zIndex = '10';
          node.style.pointerEvents = 'none';
          node.innerText = name;
          return node;
        },
        getPosition: () => ({
          position: { lineNumber: line, column },
          preference: [monaco.editor.ContentWidgetPositionPreference.ABOVE]
        })
      });
      addedWidgetIdsRef.current.add(widgetId);
    });
  }, [remoteCursors]);

  /** ✅ Handle remote code delta updates (Surgical Edits) */
  useEffect(() => {
    if (!socket || !user) return;

    socket.on("code-delta", (data: { userId: string; range: monaco.IRange; text: string }) => {
      if (!collaborationEnabledRef.current && data.userId !== user?.id && editorRef.current && monaco) {
        isApplyingRemoteEdit.current = true;
        const editor = editorRef.current;
        const model = editor.getModel();

        if (model) {
          // Temporarily bypass readOnly option if viewer mode is active so Monaco permits executeEdits
          const wasReadOnly = editor.getOption(monaco.editor.EditorOption.readOnly);
          if (wasReadOnly) {
            editor.updateOptions({ readOnly: false });
          }

          editor.executeEdits("remote-user", [
            {
              range: new monaco.Range(
                data.range.startLineNumber,
                data.range.startColumn,
                data.range.endLineNumber,
                data.range.endColumn
              ),
              text: data.text,
              forceMoveMarkers: true // Keeps active cursor in place!
            }
          ]);

          if (wasReadOnly) {
            editor.updateOptions({ readOnly: true });
          }

          const updatedContent = editor.getValue();
          setLastValidCode(updatedContent);

          if (user?.id === ownerId) {
            debouncedSaveCode(updatedContent);
          }
        }

        isApplyingRemoteEdit.current = false;
      }
    });

    return () => {
      socket.off("code-delta");
    };
  }, [socket, debouncedSaveCode, ownerId, user]);

  useEffect(() => {
    if (!collaborationEnabled || !socket || !projectId || !user || !editorReady || !editorRef.current) return;
    const doc = collaborationDocRef.current || new Y.Doc();
    collaborationDocRef.current = doc;
    const awareness = new Awareness(doc);
    awarenessRef.current = awareness;
    const remoteOrigin = "remote-yjs-update";
    const remoteAwarenessOrigin = "remote-yjs-awareness";
    let joined = false;

    debouncedSaveCode.cancel();
    setCollaborationSynced(false);
    editorRef.current?.updateOptions({ readOnly: true });

    const handleLocalUpdate = (update: Uint8Array, origin: unknown) => {
      if (origin === remoteOrigin || !joined || !socket.connected || !isEditableRef.current) return;
      socket.emit("collab:update", { projectId, update });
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
      const cursors: typeof remoteCursors = {};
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
      if (isEditableRef.current) awareness.setLocalStateField("user", { name: user.name });
      setLastValidCode(doc.getText("code").toString());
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
        awareness.setLocalStateField("user", { name: user.name });
        return;
      }
      socket.emit("collab:awareness-remove", { projectId, clientId: doc.clientID });
      awareness.setLocalState(null);
    };
    const handleJoin = (result: { ok: boolean; role?: string; error?: string }) => {
      if (!result?.ok) {
        toast.error(result?.error || "Could not join collaborative editing");
        return;
      }
      joined = true;
      socket.emit("collab:request-sync", { projectId });
    };
    const join = () => socket.emit("join-project", { projectId }, handleJoin);
    const handleDisconnect = () => {
      joined = false;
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
  }, [collaborationEnabled, socket, projectId, user, editorReady, debouncedSaveCode, setLanguage]);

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

    awareness.setLocalStateField("user", { name: user?.name || "Editor" });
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
  }, [collaborationEnabled, collaborationSynced, isEditable, socket, projectId, user?.name]);

  useEffect(() => {
    if (!socket) return;

    const handleRefetchPermission = () => {
      const currentRoomId = useEditorStore.getState().roomId;
      const currentUserId = useUserStore.getState().user?.id;
      if (currentRoomId && currentUserId) {
        console.log("Calling checkPermission with:", { roomId: currentRoomId, userId: currentUserId });
        checkPermission({ roomId: currentRoomId });
      } else {
        console.warn("RoomId or UserId missing when refetch-permission received");
      }
    };

    socket.on("refetch-permission", handleRefetchPermission);

    return () => {
      socket.off("refetch-permission", handleRefetchPermission);
    };
  }, [socket, checkPermission]);

  /** ✅ Initial fetch */
  useEffect(() => {
    fetchInitialData();
  }, [fetchInitialData]);

  useEffect(() => {
    if (projectId) {
      setProjectLoaded(false);
      collaborationEnabledRef.current = false;
      setCollaborationEnabled(false);
      setCollaborationSynced(false);
      reset();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  useEffect(() => {
    if (editorRef.current) {
      editorRef.current.updateOptions({ readOnly: !projectLoaded || !isEditable || (collaborationEnabled && !collaborationSynced) });
      if (!isEditable && socket && user?.id && projectId && !collaborationEnabled) {
        socket.emit("cursor-remove");
      }
    }
  }, [isEditable, socket, user?.id, projectId, projectLoaded, collaborationEnabled, collaborationSynced]);

  return (
    <div className="w-full h-full">
      <Editor
        height="100vh"
        theme={theme}
        language={language}
        beforeMount={(monaco) => defineMonacoThemes(monaco)}
        onMount={handleEditorMount}
        options={{
          readOnly: !projectLoaded || !isEditable || (collaborationEnabled && !collaborationSynced),
          fontSize,
          glyphMargin: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
        }}
      />
    </div>
  );
}

