

export interface ApproveRequestData {
    roomId: string;
    requestId: string;
    userId?: string;
    projectId?: string;
}

export interface ApproveUserResult {
    success: boolean;
    error?: string;
    approvedUserId?: string;
    roomId?: string;
    projectId?: string;
}

export interface RejectUserResult {
    success: boolean;
    error?: string;
    rejectedUserId?: string;
    roomId?: string;
}
export interface ApproveInvitationResult {
    success: boolean;
    error?: string;
    senderId?: string;
    roomId?: string;
    reciverName?: string;
    projectId?: string
}

export interface ISentMessage {
    roomId: string; senderId: string; senderName: string; content: string; senderRole: "owner" | "editor" | "viewer", projectId: string
}
export interface ISentVoiceMessage {
    roomId: string; senderId: string; base64: string; senderName: string; contentType: string; senderRole: "owner" | "editor" | "viewer", projectId: string
}

// project socket 

export interface JoinProjectData { projectId: string }

export interface ProjectJoinAck {
    ok: boolean;
    role?: "owner" | "editor" | "viewer";
    error?: string;
}

export interface MonacoRange {
    startLineNumber: number;
    startColumn: number;
    endLineNumber: number;
    endColumn: number;
}

export interface CodeDeltaData {
    projectId: string;
    range: MonacoRange;
    text: string;
}

export interface CursorPosition {
    lineNumber: number;
    column: number;
}

export interface CursorUpdateData {
    projectId: string;
    position?: CursorPosition;
    line?: number;
}

export interface ProjectServiceResult {
    success: boolean;
    error?: string;
}
