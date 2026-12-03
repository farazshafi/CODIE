
import { z } from 'zod';

export const createSubscription = z.object({
    _id: z.string().optional(),
    name: z.enum(['Free', 'Pro', 'Team', 'Enterprise']),
    pricePerMonth: z.number().nonnegative(),
    maxProjects: z.number().int(),
    studentsPerClassroom: z.number().int().min(1).max(1000),
    classroomsPerMonth: z.number().int().min(1),
    classroomDurationMinutes: z.number().int().min(1),
    aiGenerationsPerMonth: z.number().int().min(0),
    maxCollaborators: z.number().int(),

    chatSupport: z.object({
        text: z.literal(true),
        voice: z.literal(true),
    }),

    aiFeature: z.object({

        codeExplanation: z.boolean(),
    }),

    limits: z.object({
        codeExecutionsPerDay: z.number().int(),
    }),

    isVisible: z.boolean().default(true).optional(),
});

export const updateSubscription = createSubscription.partial();

export type UpdateSubscriptionInput = z.infer<typeof updateSubscription>;

export type CreateSubscriptionInput = z.infer<typeof createSubscription>;
