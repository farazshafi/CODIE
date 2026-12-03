import { z } from "zod";

export const createClassroomSchema = z.object({
  name: z.string().trim().min(1).max(100),
  topic: z.string().trim().max(160).optional(),
  language: z.string().trim().min(1).max(40).default("JavaScript"),
  maxParticipants: z.number().int().min(1).max(1000),
  joinPolicy: z.enum(["automatic", "approval"]).default("automatic"),
});
export const joinClassroomSchema = z.object({ joinCode: z.string().trim().min(4).max(32) });
export const manageClassroomParticipantSchema = z.object({ action: z.enum(["approve", "reject", "remove"]) });
export const classroomSettingsSchema = z.object({
  maxParticipants: z.number().int().min(1).max(1000).optional(),
  joinPolicy: z.enum(["automatic", "approval"]).optional(),
  isLocked: z.boolean().optional(),
  allowStudentMessages: z.boolean().optional(),
}).refine((value) => Object.keys(value).length > 0, "At least one setting is required");
