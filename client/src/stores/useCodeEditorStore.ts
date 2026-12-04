import axios from 'axios';

import * as monaco from 'monaco-editor';
import { create } from "zustand";
import { CodeEditorState } from "@/types";
import { LANGUAGE_CONFIG } from "@/app/(protected)/editor/_constants";
import API from "@/lib/axiosInstance";



export const useCodeEditorStore = create<CodeEditorState>((set, get) => ({
    language: "javascript",
    fontSize: 16,
    theme: "vs-dark",
    output: "",
    isRunning: false,
    error: null,
    editor: null,
    executionResult: null,
    reset: () => set({ editor: null, language: "javascript", theme: "vs-dark", fontSize: 14 }),


    clearEditor: (editor) => {
        if (get().editor === editor) set({ editor: null, output: "", error: null, executionResult: null });
    },
    getCode: () => get().editor?.getValue() || "",

    setEditor: (editor: monaco.editor.IStandaloneCodeEditor) => {
        set({ editor });
    },

    setTheme: (theme: string) => {
        set({ theme });
    },

    setFontSize: (fontSize: number) => {
        set({ fontSize });
    },

    setLanguage: (language: string) => {
        set({
            language,
            output: "",
            error: null,
        });
    },

    runCode: async () => {
        if (get().isRunning) return;
        const { language, getCode, editor } = get();
        const publish: typeof set = (result) => { if (get().editor === editor) set(result); };
        const code = getCode();

        if (!code) {
            set({ error: "Please enter some code" });
            return;
        }

        set({ isRunning: true, error: null, output: "" });

        try {
            const runtime = LANGUAGE_CONFIG[language].pistonRuntime;
            const response = await API.post("/execute", {
                language: runtime.language,
                version: runtime.version,
                files: [{ content: code }],
            });

            const data = response.data;


            // handle API-level erros
            if (data.message) {
                publish({ error: data.message, executionResult: { code, output: "", error: data.message } });
                return;
            }

            // handle compilation errors
            if (data.compile && data.compile.code !== 0) {
                const error = data.compile.stderr || data.compile.output;
                publish({
                    error,
                    executionResult: {
                        code,
                        output: "",
                        error,
                    },
                });
                return;
            }

            if (data.run && data.run.code !== 0) {
                const error = data.run.stderr || data.run.output;
                publish({
                    error,
                    executionResult: {
                        code,
                        output: "",
                        error,
                    },
                });
                return;
            }

            // if we get here, execution was successful
            const output = data.run.output;

            publish({
                output: output.trim(),
                error: null,
                executionResult: {
                    code,
                    output: output.trim(),
                    error: null,
                },
            });
        } catch (error) {
            console.log("Error running code:", error);
            const message=axios.isAxiosError(error)?error.response?.data?.message || "Error running code":"Error running code";
            publish({error:message,executionResult:{code,output:"",error:message}});
        } finally {
            set({ isRunning: false });
        }
    },
}));

export const warmupPistonEngine = async () => {
    void API.get('/execute/runtimes').catch(() => undefined);
};

export const getExecutionResult = () => useCodeEditorStore.getState().executionResult;
