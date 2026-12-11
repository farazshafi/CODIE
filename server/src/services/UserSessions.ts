import { createHash, randomUUID } from "crypto";
import authRedis from "../config/authRedis";
import UserModel, { IUser } from "../models/UserModel";
import { HttpError } from "../utils/HttpError";
import { generateAccessToken, generateRefreshToken, verifyAccessToken, verifyRefreshToken } from "../utils/jwtTokenUtil";

const lifetime = 7 * 24 * 60 * 60; // 7 Days
export const sha256 = (value: string) => createHash("sha256").update(value).digest("hex");
const key = (sid: string) => "auth:session:" + sid;
const invalid = () => new HttpError(401, "Session expired. Please sign in again.");
type Claims = { id: string; sid?: string; ver?: number; jti?: string; exp: number; isAdmin?: boolean };

function claims(token: string, refresh = false): Claims {
    try {
        const value = (refresh ? verifyRefreshToken : verifyAccessToken)(token);
        if (!value || typeof value.id !== "string" || !/^[a-f0-9]{24}$/.test(value.id) ||
            typeof value.exp !== "number" || (value.sid !== undefined &&
            (typeof value.sid !== "string" || !Number.isSafeInteger(value.ver) || typeof value.jti !== "string"))) throw invalid();
        return value;
    } catch { throw invalid(); }
}

async function currentAccount(payload: Claims) {
    const user = await UserModel.findById(payload.id).select("name email isAdmin isBlocked authVersion").maxTimeMS(3000);
    if (!user || (payload.sid ? user.isAdmin || payload.ver !== (user.authVersion ?? 0) : !user.isAdmin || payload.isAdmin !== true)) throw invalid();
    if (user.isBlocked) throw new HttpError(403, "User is blocked");
    return user;
}

const access = (user: IUser, session?: { sid: string; ver: number }) =>
    generateAccessToken({ id: user.id, email: user.email, isAdmin: user.isAdmin, ...session, jti: randomUUID() });

export async function createSession(user: IUser) {
    const session = { id: user.id, sid: randomUUID(), ver: user.authVersion ?? 0 };
    const refreshToken = generateRefreshToken({ ...session, jti: randomUUID() });
    await authRedis.set(key(session.sid), sha256(refreshToken), "EX", lifetime);
    return { refreshToken, accessToken: access(user, session), maxAge: lifetime * 1000 };
}

export async function authenticateSession(token: string) {
    const payload = claims(token);
    const [user, state] = await Promise.all([
        currentAccount(payload),
        payload.sid ? authRedis.exists(key(payload.sid)) : authRedis.get("blacklist:" + token),
    ]);
    if (payload.sid ? !state : state) throw invalid();
    return { ...payload, name: user.name, email: user.email, isAdmin: user.isAdmin };
}

const rotate = [
    "local current = redis.call('GET', KEYS[1])",
    "if not current then return 0 end",
    "if current ~= ARGV[1] then redis.call('DEL', KEYS[1]); return -1 end",
    "local ttl = redis.call('PTTL', KEYS[1])",
    "if ttl <= 0 then return 0 end",
    "redis.call('SET', KEYS[1], ARGV[2], 'PX', ttl)",
    "return ttl",
].join("\n");

export async function refreshSession(token: string, expectedUserId: string, onReuse: (sid: string) => void) {
    const payload = claims(token, true);
    if (expectedUserId !== payload.id) throw invalid();
    const user = await currentAccount(payload);
    if (!payload.sid) return { accessToken: access(user) };
    const session = { sid: payload.sid, ver: payload.ver };
    const next = generateRefreshToken({ id: user.id, ...session, jti: randomUUID() });
    const ttl = Number(await authRedis.eval(rotate, 1, key(payload.sid), sha256(token), sha256(next)));
    if (ttl === -1) onReuse(payload.sid);
    if (ttl <= 0) throw invalid();
    return { refreshToken: next, accessToken: access(user, session), maxAge: ttl };
}

export async function revokeSession(token: string | undefined, refresh: boolean) {
    if (!token) return;
    let payload: Claims;
    try { payload = claims(token, refresh); } catch { return; }
    if (payload.sid) {
        await authRedis.del(key(payload.sid));
        return payload.sid;
    }
}
