import { z } from "zod";

const email = z.string().trim().max(254).email().transform(value => value.toLowerCase());
const password = z.string().min(8, "Password must be at least 8 characters long")
    .regex(/[A-Z]/, "Password must contain an uppercase letter")
    .regex(/[a-z]/, "Password must contain a lowercase letter")
    .regex(/[0-9]/, "Password must contain a number")
    .regex(/[@$!%*?&]/, "Password must contain a special character (@, $, !, %, *, ?, &)")
    .refine(value => Buffer.byteLength(value, "utf8") <= 72, "Password must be at most 72 bytes");

export const userSchema = z.object({ name: z.string().trim().min(4).max(100), email, password });
export const googleAuthSchema = z.object({ credential: z.string().min(1).max(8192) });
export const loginSchema = z.object({ email, password: z.string().min(1).max(1024) });
export const emailSchema = z.object({ email });
export const setNewPasswordSchema = z.object({ email, token: z.string().regex(/^[a-f0-9]{64}$/), password });
export const refreshSchema = z.object({ userId: z.string().regex(/^[a-f0-9]{24}$/) });
export const otpResendSchema = z.object({ challengeId: z.string().uuid() });
export const otpVerifySchema = otpResendSchema.extend({ otp: z.string().regex(/^\d{6}$/) });

export const updateUser = z.object({
    name: z.string(),
    avatar: z.string().url().optional(),
    github: z.string().refine(val => val === "" || z.string().url().safeParse(val).success, {
        message: "Invalid url"
    }).optional(),
    portfolio: z.string().refine(val => val === "" || z.string().url().safeParse(val).success, {
        message: "Invalid url"
    }).optional(),
})

export type UserInput = z.infer<typeof userSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
