import { HttpError } from "../utils/HttpError";

export function projectText(value: unknown): string {
    if (typeof value !== "string" || !value.trim() || value.length > 8000) throw new HttpError(400, "Invalid message");
    return value.trim();
}

export function projectVoice(value: unknown): string {
    if (typeof value !== "string" || value.length > 950_000 || !/^data:audio\/(?:webm|ogg|mp4)(?:;codecs=[\w.-]+)?;base64,[A-Za-z0-9+/]+={0,2}$/.test(value)) {
        throw new HttpError(400, "Invalid or oversized recording");
    }
    return value;
}
