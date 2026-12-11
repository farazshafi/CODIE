import { RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { RedisStore, type RedisReply } from "rate-limit-redis";
import authRedis from "../config/authRedis";
import { HttpError } from "../utils/HttpError";

// RedisStore loads its scripts as soon as the router is constructed.
const limiterRedis = authRedis.duplicate({ enableOfflineQueue: true });

export function authRateLimit(route: string, ipMax: number, window = 900): RequestHandler {
    const limiter = rateLimit({
        windowMs: window * 1000,
        limit: ipMax,
        store: new RedisStore({
            prefix: "auth:rate-limit:" + route + ":",
            sendCommand: (command, ...args) => {
                const connection = command === "SCRIPT" ? limiterRedis : authRedis;
                return connection.call(command, ...args) as Promise<RedisReply>;
            },
        }),
        standardHeaders: "draft-8",
        legacyHeaders: false,
        message: { message: "Too many attempts. Try again later." },
    });

    return (req, res, next) => limiter(req, res, error => {
        next(error ? new HttpError(503, "Authentication temporarily unavailable") : undefined);
    });
}

export const requireSessionHeader: RequestHandler = (req, _res, next) => {
    if (req.get("X-Requested-With") !== "XMLHttpRequest") return next(new HttpError(403, "Invalid session request"));
    next();
};

