
export function validateAuthEnvironment() {
    const access = process.env.ACCESS_TOKEN_SECRET;
    const refresh = process.env.REFRESH_TOKEN_SECRET;
    if (!access || !refresh || access === refresh) {
        throw new Error("Set distinct ACCESS_TOKEN_SECRET and REFRESH_TOKEN_SECRET values");
    }
    if (process.env.NODE_ENV !== "production") return;
    if (Buffer.byteLength(access) < 32 || Buffer.byteLength(refresh) < 32) throw new Error("Use auth secrets of at least 32 bytes");
    if (!process.env.FIREBASE_PROJECT_ID?.trim() || !process.env.RESEND_API_KEY || !process.env.RESEND_FROM) {
        throw new Error("Set FIREBASE_PROJECT_ID, RESEND_API_KEY and RESEND_FROM");
    }
    const client = new URL(process.env.CLIENT_URL);
    if (client.protocol !== "https:" || client.origin !== process.env.CLIENT_URL.replace(/\/$/, "")) {
        throw new Error("CLIENT_URL must be an HTTPS origin");
    }
    const hops = Number(process.env.AUTH_TRUST_PROXY_HOPS || 0);
    if (!Number.isSafeInteger(hops) || hops < 0) throw new Error("AUTH_TRUST_PROXY_HOPS must be a nonnegative integer");
    const adminCookieAge = Number(process.env.REFRESH_TOKEN_MAX_AGE || 604800000);
    if (!Number.isSafeInteger(adminCookieAge) || adminCookieAge <= 0 || adminCookieAge > 604800000) {
        throw new Error("REFRESH_TOKEN_MAX_AGE must be between 1 and 604800000 milliseconds");
    }
}
