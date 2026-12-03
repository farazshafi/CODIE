import { ClassroomJoinPolicy } from "../../models/ClassroomModel";

export interface CreateClassroomInput {
  name: string;
  topic?: string;
  language?: string;
  maxParticipants: number;
  joinPolicy: ClassroomJoinPolicy;
}

export interface IClassroomService {
  create(userId: string, input: CreateClassroomInput): Promise<unknown>;
  list(userId: string): Promise<unknown>;
  get(classroomId: string, userId: string): Promise<unknown>;
  join(userId: string, joinCode: string): Promise<unknown>;
  participants(classroomId: string, userId: string): Promise<unknown>;
  manageParticipant(classroomId: string, targetUserId: string, actorId: string, action: "approve" | "reject" | "remove"): Promise<unknown>;
  updateSettings(classroomId: string, userId: string, settings: { maxParticipants?: number; joinPolicy?: ClassroomJoinPolicy; isLocked?: boolean; allowStudentMessages?: boolean }): Promise<unknown>;
  leave(classroomId: string, userId: string): Promise<void>;
  end(classroomId: string, userId: string): Promise<unknown>;
  canAccess(classroomId: string, userId: string): Promise<boolean>;
}
