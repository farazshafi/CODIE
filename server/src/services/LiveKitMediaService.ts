import { createHash, timingSafeEqual } from "node:crypto";
import jwt, { JwtPayload } from "jsonwebtoken";
import { HttpError } from "../utils/HttpError";
import { logger } from "../utils/logger";

type TrackSource = "camera" | "microphone" | "screen_share" | "screen_share_audio";
export type MediaGrants = {
  canPublish: boolean;
  canSubscribe: boolean;
  canPublishSources: TrackSource[];
  canPublishData: false;
  canUpdateOwnMetadata: false;
};

export type MediaMember = { sid: string; identity: string; name: string; state: string; tracks?: { source: string | number; muted?: boolean }[] };
type VideoGrant = Partial<MediaGrants> & { roomJoin?: boolean; roomAdmin?: boolean; roomCreate?: boolean; roomList?: boolean; room?: string };
type Config = { apiUrl: string; publicUrl: string; key: string; secret: string; maxParticipants: number };

const API_TIMEOUT_MS = 5000;
const sourceNumbers: Record<TrackSource, number> = { camera: 1, microphone: 2, screen_share: 3, screen_share_audio: 4 };

export class LiveKitMediaService {
  constructor(private readonly config?: Config, private readonly request = fetch) {}

  static fromEnv(env = process.env, request = fetch) {
    const { LIVEKIT_URL: projectUrl, LIVEKIT_API_KEY: key, LIVEKIT_API_SECRET: secret } = env;
    const maxParticipants = Number(env.CLASSROOM_MEDIA_MAX_PARTICIPANTS?.trim() || "8");
    if (!Number.isSafeInteger(maxParticipants) || maxParticipants < 0 || maxParticipants > 0xffffffff) throw new Error("Invalid CLASSROOM_MEDIA_MAX_PARTICIPANTS");
    if (!projectUrl && !key && !secret) return new LiveKitMediaService();
    if (!projectUrl || !key || !secret || secret.length < 32) {
      throw new Error("Set LIVEKIT_URL, LIVEKIT_API_KEY, and LIVEKIT_API_SECRET together");
    }
    const url = new URL(projectUrl.trim());
    if (url.protocol !== "wss:" || url.pathname !== "/" || url.search || url.hash || url.username || url.password) {
      throw new Error("LIVEKIT_URL must be the LiveKit Cloud wss:// project origin");
    }
    const publicUrl = url.origin;
    url.protocol = "https:";
    return new LiveKitMediaService({ apiUrl: url.origin, publicUrl, key, secret, maxParticipants }, request);
  }

  get enabled() { return Boolean(this.config); }

  private sign(video: VideoGrant, expiresIn: number, identity?: string, name?: string) {
    if (!this.config) throw new HttpError(503, "Classroom media is unavailable");
    return jwt.sign({ video, name }, this.config.secret, {
      algorithm: "HS256", issuer: this.config.key, expiresIn, notBefore: 0, ...(identity ? { subject: identity } : {}),
    });
  }

  verifyWebhook(token: string, body: Buffer) {
    if (!this.config) throw new HttpError(503, "Classroom media is unavailable");
    try {
      const claims = jwt.verify(token, this.config.secret, { algorithms: ["HS256"], issuer: this.config.key }) as JwtPayload;
      const actual = createHash("sha256").update(body).digest();
      const expected = Buffer.from(claims.sha256 || "", "base64");
      if (!claims.exp || expected.length !== actual.length || !timingSafeEqual(actual, expected)) throw new Error();
      return JSON.parse(body.toString("utf8")) as {
        event?: string; room?: { name?: string }; participant?: { identity?: string; permission?: { canPublish?: boolean } };
      };
    } catch {
      throw new HttpError(403, "Invalid LiveKit event");
    }
  }

  async createSession(room: string, identity: string, name: string, permissions: MediaGrants) {
    if (!this.config) throw new HttpError(503, "Classroom media is unavailable");
    await this.ensureRoom(room);
    return { url: this.config.publicUrl, token: this.sign({ roomJoin: true, room, ...permissions }, 60, identity, name) };
  }

  async listParticipants(room: string) {
    if (!this.enabled) return [];
    const response = await this.call<{ participants?: MediaMember[] }>("ListParticipants", { room }, { roomAdmin: true, room }, true);
    return (response?.participants || []).filter((participant) => participant.state === "ACTIVE");
  }

  async setPermissions(room: string, identity: string, permissions: MediaGrants) {
    if (!this.enabled) return;
    await this.call("UpdateParticipant", {
      room, identity, permission: {
        canPublish: permissions.canPublish, canSubscribe: permissions.canSubscribe,
        canPublishData: permissions.canPublishData, canUpdateMetadata: permissions.canUpdateOwnMetadata,
        canPublishSources: permissions.canPublishSources.map((source) => sourceNumbers[source]),
      },
    }, { roomAdmin: true, room }, true);
  }

  async remove(room: string, identity: string, restoreRoomIfMissing = false) {
    if (!this.enabled) return;
    const revoke = (allowMissing: boolean) => {
      // Include tokens refreshed while the RPC is in flight. Cloud requires a cutoff in seconds.
      const cutoff = Math.ceil((Date.now() + API_TIMEOUT_MS) / 1000);
      return this.call<object>("RemoveParticipant", { room, identity, revoke_token_ts: cutoff }, { roomAdmin: true, room }, allowMissing);
    };
    const removed = await revoke(true);
    if (removed === undefined && restoreRoomIfMissing) {
      // An idle room may have closed while the participant still has a valid token.
      await this.ensureRoom(room);
      await revoke(false);
    }
  }

  async close(room: string) {
    if (!this.enabled) return;
    await this.call("DeleteRoom", { room }, { roomCreate: true }, true);
  }

  private async ensureRoom(room: string) {
    if (!this.config) throw new HttpError(503, "Classroom media is unavailable");
    await this.call("CreateRoom", { name: room, maxParticipants: this.config.maxParticipants }, { roomCreate: true });
  }

  private async call<T = unknown>(method: string, payload: object, grant: VideoGrant, allowMissing = false): Promise<T | undefined> {
    const token = this.sign(grant, 30);
    let response: Response;
    try {
      response = await this.request(new URL("/twirp/livekit.RoomService/" + method, this.config?.apiUrl), {
        method: "POST",
        headers: { "content-type": "application/json", authorization: "Bearer " + token },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(API_TIMEOUT_MS),
      });
    } catch (error) {
      const cause = error instanceof Error && "cause" in error ? error.cause : undefined;
      const code = cause && typeof cause === "object" && "code" in cause ? cause.code : undefined;
      const timedOut = error instanceof Error && error.name === "TimeoutError";
      logger.warn({ method, networkCode: typeof code === "string" && /^[A-Z0-9_]+$/.test(code) ? code : undefined, timedOut }, "LiveKit room request failed");
      throw new HttpError(503, timedOut ? "LiveKit Cloud took too long to respond. Please retry." :
        "The backend could not reach LiveKit Cloud. Check the project URL and backend network access.");
    }
    if (allowMissing && response.status === 404) return;
    if (response.ok) {
      try { return await response.json() as T; }
      catch { logger.warn({ method, status: response.status }, "Invalid LiveKit room response"); }
    } else {
      if (response.status === 401 || response.status === 403) {
        const detail = await response.text().catch(() => "");
        const providerTime = Date.parse(response.headers.get("date") ?? "");
        const clockSkewSeconds = Number.isFinite(providerTime) ? Math.round((Date.now() - providerTime) / 1000) : undefined;
        const authReason = /invalid api key|unknown api key/i.test(detail) ? "unknown_api_key"
          : /signature (?:is )?(?:invalid|unverifiable)|invalid signature|verification error/i.test(detail) ? "invalid_signature"
          : /not valid yet|not yet valid|not before|issued in the future|token is expired/i.test(detail) ? "token_time"
          : "unspecified";
        logger.warn({ method, status: response.status, authReason, clockSkewSeconds }, "LiveKit room request rejected");
        throw new HttpError(503, "LiveKit denied the room request. Check the backend project URL, API key, and secret.");
      }
      logger.warn({ method, status: response.status }, "LiveKit room request rejected");
      if (response.status === 429) throw new HttpError(503, "LiveKit has reached a request or usage limit. Check the project limits.");
    }
    throw new HttpError(503, "Classroom media service could not complete the request. Please retry.");
  }
}
