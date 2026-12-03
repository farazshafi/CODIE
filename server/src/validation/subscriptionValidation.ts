import { z } from "zod";


export const createSubscription = z.object({
    name: z.enum(['Free', 'Pro', 'Team', 'Enterprise']),
    pricePerMonth: z.number().nonnegative(),
    maxProjects: z.number().int().min(1, "At least one project is required"),
    studentsPerClassroom: z.number().int().min(1).max(1000),
    classroomsPerMonth: z.number().int().min(1),
    classroomDurationMinutes: z.number().int().min(1),
    aiGenerationsPerMonth: z.number().int().min(0),
    maxCollaborators: z.number().int().min(1, "Atleast 1 contributer is required"),

    chatSupport: z.object({
        text: z.literal(true).default(true),
        voice: z.literal(true).default(true),
    }),

    aiFeature: z.object({

        codeExplanation: z.boolean(),
    }),

    limits: z.object({
        codeExecutionsPerDay: z.number().int().min(5, "Atleast 5 code execution is required"),
    }),
});

export const verifySubscription = z.object({
    razorpay_order_id: z.string(),
    razorpay_payment_id: z.string(),
    razorpay_signature: z.string(),


})

export const updateSubscription = createSubscription.partial();

export type UpdateSubscriptionInput = z.infer<typeof updateSubscription>;

export type CreateSubscriptionInput = z.infer<typeof createSubscription>;
