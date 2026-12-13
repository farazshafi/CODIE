import { useEffect, useRef, useState } from "react";
import Editor, { OnMount } from "@monaco-editor/react";
import * as monaco from 'monaco-editor';
import { useCodeEditorStore } from "@/stores/useCodeEditorStore";
import { useUserStore } from "@/stores/userStore";
import { useEditorStore } from "@/stores/editorStore";
import { useSocket } from "@/context/SocketContext";
import { useMutationHook } from "@/hooks/useMutationHook";
import { getCodeApi } from "@/apis/projectApi";
import { toast } from "sonner";
import { defineMonacoThemes } from "../_constants";
import { useProjectYjs, type ProjectCursors } from "../_hooks/useProjectYjs";

export default function EditorPanel({ id: projectId }: { id: string }) {
  const language = useCodeEditorStore(state => state.language);
  const theme = useCodeEditorStore(state => state.theme);
  const fontSize = useCodeEditorStore(state => state.fontSize);
  const setLanguage = useCodeEditorStore(state => state.setLanguage);
  const user = useUserStore((state) => state.user);
  const setEditor = useCodeEditorStore(state => state.setEditor);

  const { socket } = useSocket();

  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | null>(null);
  const decorationIdsRef = useRef<string[]>([]);
  const awarenessStylesRef = useRef<HTMLStyleElement | null>(null);
  const addedWidgetIdsRef = useRef<Set<string>>(new Set());
  const [isEditable, setIsEditable] = useState<boolean>(false);
  const [projectLoaded, setProjectLoaded] = useState(false);
  const [editorReady, setEditorReady] = useState(false);
  const [remoteCursors, setRemoteCursors] = useState<ProjectCursors>({});
  const isEditableRef = useRef(isEditable);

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
      useEditorStore.getState().setCollaborationMode(Boolean(projectData.collaborationEnabled));
      if (projectData.projectLanguage) {
        setLanguage(projectData.projectLanguage);
      }

    },
    onError() { toast.error("This project is unavailable or you do not have access"); },
  });

  const getCodeRef = useRef(getCode);
  getCodeRef.current = getCode;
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

  };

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
  const collaborationSynced = useProjectYjs({
    projectReady: projectLoaded, socket, projectId, userId: user?.id, userName: user?.name, editorReady,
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
      editorRef.current.updateOptions({ readOnly: !projectLoaded || !isEditable || !collaborationSynced });

    }
  }, [isEditable, socket, user?.id, projectId, projectLoaded, collaborationSynced]);

  return (
    <div className="w-full h-full">
      <Editor
        height="100vh"
        theme={theme}
        language={language}
        beforeMount={(monaco) => defineMonacoThemes(monaco)}
        onMount={handleEditorMount}
        options={{
          readOnly: !projectLoaded || !isEditable || !collaborationSynced,
          fontSize,
          glyphMargin: true,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
        }}
      />
    </div>
  );
}

