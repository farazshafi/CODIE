import redis from "./redis";

export default redis.duplicate({ maxRetriesPerRequest: 1, enableOfflineQueue: false, commandTimeout: 2500 });

