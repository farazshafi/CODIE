import { z } from "zod";


export const createInvitationValidation = z.object({
    roomId: z.string().regex(/^[a-f0-9]{8}$/i),
    reciverId: z.string().regex(/^[a-f0-9]{24}$/i)
})