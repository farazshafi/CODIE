import "./env";
import Redis from "ioredis";
import { logger } from "../utils/logger";

const isLocal = String(process.env.REDIS_LOCAL).toLowerCase() === "true";
const redisUrl = isLocal ? "" : process.env.REDIS_URL?.trim() || "";

const redis = redisUrl
  ? new Redis(redisUrl, {
    maxRetriesPerRequest: null,
    tls: redisUrl.startsWith("rediss://") ? { rejectUnauthorized: process.env.REDIS_TLS_REJECT_UNAUTHORIZED !== "false" } : undefined,
    retryStrategy: (times) => Math.min(times * 100, 3000),
    reconnectOnError: () => true,
  })
  : new Redis({
    host: isLocal ? (process.env.REDIS_LOCAL_HOST || "127.0.0.1") : (process.env.REDIS_HOST || "redis"),
    port: Number(process.env.REDIS_PORT) || 6379,
    retryStrategy: (times) => Math.min(times * 100, 3000),
    maxRetriesPerRequest: null,
    reconnectOnError: () => true,
  });

redis.on("connect", () => logger.info("✅ Redis connected"));
redis.on("error", (err) => logger.error({ err: err.message || err }, "❌ Redis Error"));

export default redis;
