import { string, z } from "zod";

//update code valiation
export const updateCodeSchema = z.object({
    projectId: string().regex(/^[a-f0-9]{24}$/i),
    code: string().max(80_000)
})