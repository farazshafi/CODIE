import { z } from "zod";

const email = z.string().trim().max(254).email("Invalid email format");
const passwordFits = (value: string) => new TextEncoder().encode(value).length <= 72;

export const userSchema = z.object({
    name: z.string().min(4, "Name must be at least 4 characters long"),
    email,
    password: z.string()
        .min(8, "Password must be at least 8 characters long")
        .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
        .regex(/[a-z]/, "Password must contain at least one lowercase letter")
        .regex(/[0-9]/, "Password must contain at least one number")
        .regex(/[@$!%*?&]/, "Password must contain at least one special character (@, $, !, %, *, ?, &)")
        .refine(passwordFits, "Password must be at most 72 bytes")
});


export const loginSchema = z.object({
    email,
    password: z.string().min(1, "Password is required"),
})


export const setNewPasswordSchema = z.object({
    email,
    token: z.string(),
    password: z.string()
        .min(8, "Password must be at least 8 characters long")
        .regex(/[A-Z]/, "Password must contain at least one uppercase letter")
        .regex(/[a-z]/, "Password must contain at least one lowercase letter")
        .regex(/[0-9]/, "Password must contain at least one number")
        .regex(/[@$!%*?&]/, "Password must contain at least one special character (@, $, !, %, *, ?, &)")
        .refine(passwordFits, "Password must be at most 72 bytes")
})
