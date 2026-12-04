import jwt from "jsonwebtoken";
import { HttpError } from "./HttpError";
import { emailSchema } from "../validation/userValidation";

const certUrl = "https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com";
let cache: { keys: Record<string, string>; until: number } | undefined;
let pending: Promise<void> | undefined;

async function getCertificate(kid: string) {
    if (!cache || cache.until <= Date.now()) {
        pending ??= (async () => {
            const response = await fetch(certUrl, { signal: AbortSignal.timeout(5000) });
            if (!response.ok) throw new Error("Certificate request failed");
            const maxAge = Number(response.headers.get("cache-control")?.match(/max-age=(\d+)/)?.[1] || 0);
            cache = { keys: await response.json(), until: Date.now() + maxAge * 1000 };
        })().finally(() => { pending = undefined; });
        try { await pending; } catch { throw new HttpError(503, "Google sign-in is temporarily unavailable"); }
    }
    return Object.hasOwnProperty.call(cache.keys, kid) ? cache.keys[kid] : undefined;
}

export async function verifyFirebaseGoogle(credential: string) {
    const project = process.env.FIREBASE_PROJECT_ID;
    if (!project) throw new HttpError(503, "Google sign-in is not configured");
    const invalid = () => new HttpError(401, "Invalid Google sign-in");
    const header = jwt.decode(credential, { complete: true })?.header;
    if (header?.alg !== "RS256" || typeof header.kid !== "string") throw invalid();
    const key = await getCertificate(header.kid);
    if (!key) throw invalid();
    try {
        const claim = jwt.verify(credential, key, { algorithms: ["RS256"], audience: project, issuer: "https://securetoken.google.com/" + project });
        const now = Math.floor(Date.now() / 1000);
        const email = emailSchema.parse({ email: claim.email }).email;
        const subjects = claim.firebase?.identities?.["google.com"];
        if (claim.aud !== project || typeof claim.exp !== "number" || claim.exp <= now ||
            typeof claim.iat !== "number" || claim.iat > now || typeof claim.auth_time !== "number" ||
            claim.auth_time > now || now - claim.auth_time > 300 ||
            typeof claim.sub !== "string" || !claim.sub || claim.sub.length > 128 ||
            claim.email_verified !== true || claim.firebase?.sign_in_provider !== "google.com" ||
            !Array.isArray(subjects) || subjects.length !== 1 || typeof subjects[0] !== "string" || !subjects[0]) throw invalid();
        return { email, uid: claim.sub, subject: subjects[0],
            name: typeof claim.name === "string" && claim.name.trim() ? claim.name.trim().slice(0, 100) : email.split("@")[0],
            avatarUrl: typeof claim.picture === "string" && claim.picture.startsWith("https://") ? claim.picture : undefined };
    } catch { throw invalid(); }
}

