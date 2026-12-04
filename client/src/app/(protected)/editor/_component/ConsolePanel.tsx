"use client"
import React from "react"
import { Button } from "@/components/ui/button"
import { CirclePlay } from "lucide-react"
import { useCodeEditorStore } from "@/stores/useCodeEditorStore";
import EditorPanel from "./EditorPanel"

interface ConsolePanelProps {
    id: string
    onRun: () => void
}

const ConsolePanel = ({ id, onRun }: ConsolePanelProps) => {
    const running = useCodeEditorStore(state => state.isRunning);
    const editorReady = useCodeEditorStore(state => !!state.editor);
    return (
        <div className="bg-gray-900 h-full flex flex-col">
            <div className="flex flex-row justify-between items-center px-5 py-2 text-white bg-black">
                <p>Console</p>
                <div className="flex gap-x-3">
                    <Button 
                        disabled={running || !editorReady}
                        onClick={onRun} 
                        className="bg-green text-black hover:bg-gray-700 hover:text-white"
                    >
                        <CirclePlay /> Run
                    </Button>
                </div>
            </div>
            <div className="flex-1 overflow-hidden">
                <EditorPanel id={id} />
            </div>
        </div>
    )
}

export default ConsolePanel
