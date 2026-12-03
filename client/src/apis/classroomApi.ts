import API from "@/lib/axiosInstance";

export type ClassroomJoinPolicy = "automatic" | "approval";
export type ClassroomStatus = "active" | "ended";
export type ClassroomParticipantStatus = "pending" | "accepted" | "rejected" | "removed";

export type ClassroomMediaPermissions = { microphone: boolean; camera: boolean; screenShare: boolean };
export type ClassroomMediaSource = keyof ClassroomMediaPermissions;

export interface ClassroomParticipant {
  _id: string;
  classroomId: string;
  userId: string | { _id: string; name: string; avatar?: string; avatarUrl?: string; email?: string };
  role: "teacher" | "student";
  workspacePermission?: "editor" | "viewer";
  canPublishMedia?: boolean;
  mediaPermissions?: ClassroomMediaPermissions;
  status: ClassroomParticipantStatus;
  joinedAt?: string;
  lastSeenAt?: string;
  isOnline?: boolean;
}

export interface Classroom {
  _id: string;
  ownerId: string;
  name: string;
  topic?: string;
  language: string;
  joinCode: string;
  maxParticipants: number;
  joinPolicy: ClassroomJoinPolicy;
  isLocked: boolean;
  allowStudentMessages?: boolean;
  status: ClassroomStatus;
  mode?: "teaching" | "practice" | "exam";
  examPhase?: "preparing" | "started";
  startedAt: string;
  endedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ClassroomSnapshot {
  classroom: Classroom;
  participants: ClassroomParticipant[];
}

export interface CreateClassroomInput {
  name: string;
  topic?: string;
  language: string;
  maxParticipants: number;
  joinPolicy: ClassroomJoinPolicy;
}

export const listClassroomsApi = async (): Promise<Classroom[]> => (await API.get("/classrooms")).data.data;
export const createClassroomApi = async (input: CreateClassroomInput) => (await API.post("/classrooms", input)).data.data as { classroom: Classroom; invitationLink: string };
export const joinClassroomApi = async (joinCode: string) => (await API.post("/classrooms/join", { joinCode })).data.data as { status: "pending" | "accepted"; classroom?: Classroom; participants?: ClassroomParticipant[]; invitationLink?: string };
export const getClassroomApi = async (id: string): Promise<ClassroomSnapshot> => (await API.get(`/classrooms/${id}`)).data.data;
export const manageParticipantApi = async (id: string, userId: string, action: "approve" | "reject" | "remove") => (await API.patch(`/classrooms/${id}/participants/${userId}`, { action })).data.data;
export const updateClassroomSettingsApi = async (id: string, settings: { maxParticipants?: number; joinPolicy?: ClassroomJoinPolicy; isLocked?: boolean; allowStudentMessages?: boolean }) => (await API.patch(`/classrooms/${id}/settings`, settings)).data.data as Classroom;
export const leaveClassroomApi = async (id: string) => (await API.post(`/classrooms/${id}/leave`)).data;
export const endClassroomApi = async (id: string) => (await API.post(`/classrooms/${id}/end`)).data.data as Classroom;

export interface ClassroomWorkspaceSnapshot {
  workspace: { _id: string; language: string; documentId: string; latestExecution?: ClassroomExecutionResult };
  permission: "teacher" | "editor" | "viewer";
  classroomStatus: ClassroomStatus;
  allowStudentMessages: boolean;
}
export interface ClassroomExecutionResult { executionId: string; status: "running" | "completed" | "failed"; stdout: string; stderr: string; exitCode: number | null; executedAt: string; executedBy: string; durationMs?: number; }
export interface ClassroomPracticeSnapshot { workspace: { _id: string; language: string; documentId: string; latestExecution?: ClassroomExecutionResult }; code: string; classroomStatus: ClassroomStatus; latestExecution: ClassroomExecutionResult | null; }
export interface ClassroomMessage { _id: string; classroomId: string; userId: string; senderName: string; senderAvatar?: string; role: "teacher" | "student"; content: string; createdAt: string; }
export const getClassroomWorkspaceApi = async (id: string) => (await API.get(`/classrooms/${id}/workspace`)).data.data as ClassroomWorkspaceSnapshot;
export const executeClassroomCodeApi = async (id: string) => (await API.post(`/classrooms/${id}/workspace/execute`)).data.data as ClassroomExecutionResult;
export const getClassroomPracticeApi = async (id: string) => (await API.get(`/classrooms/${id}/practice`)).data.data as ClassroomPracticeSnapshot;
export const saveClassroomPracticeApi = async (id: string, code: string) => (await API.put(`/classrooms/${id}/practice`, { code })).data.data as { saved: boolean };
export const executeClassroomPracticeApi = async (id: string) => (await API.post(`/classrooms/${id}/practice/execute`)).data.data as ClassroomExecutionResult;
export const setClassroomPermissionApi = async (id: string, userId: string, workspacePermission: "editor" | "viewer") => (await API.patch(`/classrooms/${id}/participants/${userId}/permission`, { workspacePermission })).data.data;
export const setManyClassroomPermissionsApi = async (id: string, userIds: string[], workspacePermission: "editor" | "viewer") => (await API.patch(`/classrooms/${id}/permissions`, { userIds, workspacePermission })).data.data;
export const resetClassroomPermissionsApi = async (id: string) => (await API.post(`/classrooms/${id}/permissions/reset`)).data.data;
export const setClassroomMediaPermissionApi = async (id: string, userId: string, source: ClassroomMediaSource, allowed: boolean) => (await API.patch(`/classrooms/${id}/participants/${userId}/media-permission`, { source, allowed })).data.data;
export const getClassroomMessagesApi = async (id: string) => (await API.get(`/classrooms/${id}/messages`)).data.data as ClassroomMessage[];
export const sendClassroomMessageApi = async (id: string, content: string) => (await API.post(`/classrooms/${id}/messages`, { content })).data.data as ClassroomMessage;

export interface ClassroomHistoryPage {items:Classroom[];total:number;page:number;limit:number;totalPages:number}
export const listActiveClassroomsApi=async():Promise<Classroom[]> => (await API.get('/classrooms/active')).data.data;
export const listClassroomHistoryApi=async(page:number,limit=9):Promise<ClassroomHistoryPage> => (await API.get('/classrooms/history',{params:{page,limit}})).data.data;
export const removeClassroomHistoryApi=async(id:string)=> (await API.delete('/classrooms/'+id+'/history')).data;
