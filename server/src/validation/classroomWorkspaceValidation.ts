import { z } from "zod";

export const workspacePermissionSchema = z.object({ workspacePermission: z.enum(["editor", "viewer"]) });
export const bulkWorkspacePermissionSchema = z.object({
  userIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).min(1).max(100),
  workspacePermission: z.enum(["editor", "viewer"]),
});
export const classroomMessageSchema = z.object({ content: z.string().trim().min(1).max(4000) });
export const classroomMediaPermissionSchema = z.object({ source: z.enum(["microphone", "camera", "screenShare"]), allowed: z.boolean() });
export const practiceCodeSchema = z.object({ code: z.string().max(48 * 1024) });
