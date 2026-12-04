import { RequestHandler } from "express";
import authRedis from "../config/authRedis";
import { HttpError } from "../utils/HttpError";
import { sha256 } from "../services/UserSessions";

export function authRateLimit(route: string, ipMax: number, accountMax?: number, window = 900): RequestHandler {
    return async (req, res, next) => {
        try {
            const keys = [[route + ":ip:" + (req.ip || req.socket.remoteAddress), ipMax]] as [string, number][];
            if (accountMax && req.body?.email) keys.push([route + ":email:" + req.body.email, accountMax]);
            for (const [key, max] of keys) {
                const count = Number(await authRedis.eval(
                    "local n=redis.call('INCR',KEYS[1]); if n==1 then redis.call('EXPIRE',KEYS[1],ARGV[1]) end; return n",
                    1, "auth:limit:" + sha256(key), window));
                if (count > max) {
                    res.setHeader("Retry-After", window);
                    return next(new HttpError(429, "Too many attempts. Try again later."));
                }
            }
            next();
        } catch { next(new HttpError(503, "Authentication temporarily unavailable")); }
    };
}

export const requireSessionHeader: RequestHandler = (req, _res, next) => {
    if (req.get("X-Requested-With") !== "XMLHttpRequest") return next(new HttpError(403, "Invalid session request"));
    next();
};

