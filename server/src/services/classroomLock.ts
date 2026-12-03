import crypto from "crypto";
import redis from "../config/redis";
import { HttpError } from "../utils/HttpError";

export async function withClassroomLock<T>(classroomId: string, operation: () => Promise<T>): Promise<T> {
  if(redis.status !== "ready") throw new HttpError(503, "Classroom coordination is unavailable. Please retry.");
  const key = `classroom:${classroomId.toLowerCase()}:admission-lock`;
  const token = crypto.randomUUID();
  for (let attempt = 0; attempt < 80; attempt++) {
    if (await redis.set(key, token, "PX", 30000, "NX") === "OK") {
      let lost = false;
      const renew = setInterval(() => {
        if(redis.status !== 'ready'){lost=true;return;}
        void redis.eval("if redis.call('get',KEYS[1])==ARGV[1] then return redis.call('pexpire',KEYS[1],30000) else return 0 end",1,key,token).then(value=>{if(!value)lost=true;}).catch(()=>{lost=true;});
      },10000);renew.unref();
      try {const result=await operation();if(lost)throw new HttpError(503,'Classroom coordination changed. Please retry.');return result;}
      finally {
        clearInterval(renew);
        if(redis.status === "ready") await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, key, token);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new HttpError(503, "Classroom is busy. Please try again.");
}
