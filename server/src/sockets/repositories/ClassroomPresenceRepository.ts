import redis from "../../config/redis";

export class ClassroomPresenceRepository {
  private key(classroomId: string) { return `classroom:${classroomId}:presence`; }
  add(classroomId: string, socketId: string, userId: string) { return redis.hset(this.key(classroomId), socketId, userId); }
  remove(classroomId: string, socketId: string) { return redis.hdel(this.key(classroomId), socketId); }
  async onlineUserIds(classroomId: string) { return [...new Set(Object.values(await redis.hgetall(this.key(classroomId))))]; }
  async isOnline(classroomId: string, userId: string) { return (await this.onlineUserIds(classroomId)).includes(userId); }
  async removeUser(classroomId: string, userId: string) {
    const entries = await redis.hgetall(this.key(classroomId));
    const sockets = Object.entries(entries).filter(([, storedUserId]) => storedUserId === userId).map(([socketId]) => socketId);
    if (sockets.length) await redis.hdel(this.key(classroomId), ...sockets);
  }
}
