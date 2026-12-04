import { useEffect, useRef, useState } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import * as monaco from 'monaco-editor';
import { useCodeEditorStore } from "@/stores/useCodeEditorStore";
import throttle from "lodash/throttle";
import { useUserStore } from "@/stores/userStore";
import { useEditorStore } from "@/stores/editorStore";
import { useSocket } from "@/context/SocketContext";
import { useMutationHook } from "@/hooks/useMutationHook";
import { getCodeApi } from "@/apis/projectApi";
import { toast } from "sonner";
import { defineMonacoThemes } from "../_constants";
import { useProjectYjs, type ProjectCursors } from "../_hooks/useProjectYjs";
import { useProjectAutosave } from "../_hooks/useProjectAutosave";

export default function EditorPanel({ id: projectId }: { id: string }) {
  const language = useCodeEditorStore(state => state.language);
  const theme = useCodeEditorStore(state => state.theme);
  const fontSize = useCodeEditorStore(state => state.fontSize);
  const setLanguage = useCodeEditorStore(state => state.setLanguage);
  const user = useUserStore((state) => state.user);
  const ownerId = useEditorStore((state) => state.ownerId);
  const setEditor = useCodeEditorStore(state => state.setEditor);

  const { socket } = useSocket();

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorationIdsRef = useRef<string[]>([]);
  const awarenessStylesRef = useRef<HTMLStyleElement | null>(null);
  const addedWidgetIdsRef = useRef<Set<string>>(new Set());
  const initialCodeRef = useRef<string | null>(null);
  const [isEditable, setIsEditable] = useState<boolean>(false);
  const [projectLoaded, setProjectLoaded] = useState(false);
  const [collaborationEnabled, setCollaborationEnabled] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const collaborationEnabledRef = useRef(false);
  const [remoteCursors, setRemoteCursors] = useState<ProjectCursors>({});
  const isEditableRef = useRef(isEditable);
  const isApplyingRemoteEdit = useRef(false);
  const isInitialLoading = useRef(false);

  /** ✅ API mutations */
  const { mutate: getCode } = useMutationHook(getCodeApi, {
    onSuccess(data) {
      const projectData = data.data.data;
      if (projectData._id !== projectId) return;
      const role = data.data.role as "owner" | "editor" | "viewer";
      setIsEditable(role === "owner" || role === "editor");
      useEditorStore.getState().setUserRole(role);
      useEditorStore.getState().setOwnerId(projectData.userId);
      setProjectLoaded(true);
      const initialCode = projectData.projectCode || "";
      collaborationEnabledRef.current = Boolean(projectData.collaborationEnabled);
      setCollaborationEnabled(Boolean(projectData.collaborationEnabled));
      useEditorStore.getState().setCollaborationMode(Boolean(projectData.collaborationEnabled), Boolean(projectData.collaborationPaused));
      initialCodeRef.current = initialCode;

      if (editorRef.current) {
        isInitialLoading.current = true;
        editorRef.current.setValue(initialCode);
        isInitialLoading.current = false;
      }

      if (projectData.projectLanguage) {
        setLanguage(projectData.projectLanguage);
      }

    },
    onError() { toast.error("This project is unavailable or you do not have access"); },
  });

  const getCodeRef = useRef(getCode);
  getCodeRef.current = getCode;
  const socketRef = useRef(socket);
  socketRef.current = socket;
  const userIdRef = useRef(user?.id);
  userIdRef.current = user?.id;
  const editorListeners = useRef<(() => void) | null>(null);
  const debouncedSaveCode = useProjectAutosave(projectId, isEditableRef, collaborationEnabledRef);

  useEffect(() => {
    if (user?.id) void getCodeRef.current(projectId);
  }, [projectId, user?.id]);

  useEffect(() => {
    if (!socket) return;
    const onError = (error: { message?: string }) => toast.error(error?.message || "Collaboration update failed", { id: "collaboration-error" });
    socket.on("collaboration-error", onError);
    return () => { socket.off("collaboration-error", onError); };
  }, [socket]);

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
    const contentListener = editor.onDidChangeModelContent((e) => {
      // Ignore programmatic remote changes or initial load to prevent loops/duplications
      if (isApplyingRemoteEdit.current || isInitialLoading.current) return;
      // YjsBinding translates Monaco model changes into CRDT updates; do not send
      // the legacy range events or full-text REST save for this project.
      if (collaborationEnabledRef.current) return;

      const changes = e.changes;
      for (const change of changes) {
        const { range, text } = change;

        // Emit real-time delta change if in a project
        if (socketRef.current?.connected && projectId && isEditableRef.current) {
          socketRef.current.emit("code-delta", {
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
      if (!socketRef.current?.connected || !userIdRef.current || !isEditableRef.current || collaborationEnabledRef.current) return;
      socketRef.current.emit("cursor-update", {
        projectId,
        position: { lineNumber: position.lineNumber, column: position.column },
      });
    }, 60, { leading: true, trailing: true });

    const cursorListener = editor.onDidChangeCursorPosition((e) => sendCursorUpdate(e.position));

    editorListeners.current = () => {
      contentListener.dispose();
      cursorListener.dispose();
      sendCursorUpdate.cancel();
    };
  };

  /** ✅ Remote cursor updates */
  useEffect(() => {
    if (!socket) return;

    const onCursor = ({ userId, userName, color, position, line }: { userId: string; userName: string; color: string; position?: monaco.IPosition; line?: number }) => {
      if (collaborationEnabledRef.current) return;
      if (userId === user?.id) return;
      const lineNumber = position?.lineNumber ?? line ?? 1;
      const column = position?.column ?? 1;

      setRemoteCursors(prev => ({
        ...prev,
        [userId]: { line: lineNumber, column, name: userName, color }
      }));
    };

    const onRemove = ({ userId }: { userId: string }) => {
      setRemoteCursors(prev => {
        const updated = { ...prev };
        delete updated[userId];
        return updated;
      });
    };
    socket.on("cursor-update", onCursor);
    socket.on("cursor-remove", onRemove);

    return () => {
      socket.off("cursor-update", onCursor);
      socket.off("cursor-remove", onRemove);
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

    const onDelta = (data: { userId: string; range: monaco.IRange; text: string }) => {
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

          if (user?.id === ownerId) {
            debouncedSaveCode(updatedContent);
          }
        }

        isApplyingRemoteEdit.current = false;
      }
    };
    socket.on("code-delta", onDelta);

    return () => {
      socket.off("code-delta", onDelta);
    };
  }, [socket, debouncedSaveCode, ownerId, user]);

  const collaborationSynced = useProjectYjs({
    collaborationEnabled, socket, projectId, userId: user?.id, userName: user?.name, editorReady,
    editorRef, isEditable, isEditableRef, setLanguage, setRemoteCursors,
  });

  useEffect(() => {
    if (!socket) return;
    const permissionChanged = (change: { projectId: string; role: "owner" | "editor" | "viewer" | null }) => {
      if (change.projectId !== projectId) return;
      const editable = change.role === "owner" || change.role === "editor";
      isEditableRef.current = editable;
      setIsEditable(editable);
      if (change.role) useEditorStore.getState().setUserRole(change.role);
    };
    socket.on("collaboration-permission-changed", permissionChanged);
    return () => { socket.off("collaboration-permission-changed", permissionChanged); };
  }, [socket, projectId]);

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

