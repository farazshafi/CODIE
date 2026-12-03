import { HttpError } from "./HttpError";
import { logger } from "./logger";

// Quota cooldowns are local to this server process; no background polling.
let groqRetryAt = 0;

export async function withGroqFallback<T>(
  prompt: string,
  parse: (text: string) => T,
  fallback: () => Promise<T>,
  json = false,
): Promise<T> {
  const key = process.env.GROQ_API_KEY?.trim();
  const hasFallback = Boolean(process.env.GEMINI_API_KEY?.trim());
  if (!key) return fallback();
  if (Date.now() < groqRetryAt) {
    if (hasFallback) return fallback();
    throw new HttpError(429, "AI usage limit reached. Try again later.");
  }
  let status: number | undefined;
  try {
    const response = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(30_000),
      body: JSON.stringify({
        model: process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b",
        messages: [{ role: "user", content: prompt }],
        max_completion_tokens: 4096,
        ...(json ? { response_format: { type: "json_object" } } : {}),
      }),
    });
    status = response.status;
    if (!response.ok) {
      if (status === 429) {
        const retryAfter = response.headers.get("retry-after");
        const seconds = retryAfter ? Number(retryAfter) : NaN;
        const delay = Number.isFinite(seconds) ? Math.max(1000, seconds * 1000)
          : retryAfter && Number.isFinite(Date.parse(retryAfter)) ? Math.max(1000, Date.parse(retryAfter) - Date.now()) : 60_000;
        groqRetryAt = Date.now() + delay;
      } else if (status >= 500) groqRetryAt = Date.now() + 15_000;
      throw new Error("Groq request failed");
    }
    const body = await response.json() as { choices?: { message?: { content?: string }; finish_reason?: string }[] };
    const choice = body.choices?.[0];
    if (!choice?.message?.content || choice.finish_reason === "length") throw new Error("Incomplete AI response");
    return parse(choice.message.content);
  } catch (error) {
    // Never log keys, prompts, student code, or upstream response bodies.
    logger.warn({ provider: "groq", status, fallback: hasFallback }, "AI provider request failed");
    if (hasFallback && (status === undefined || status === 200 || status === 429 || status === 408 || status >= 500)) return fallback();
    if (status === 429) throw new HttpError(429, "AI usage limit reached. Try again later.");
    if (status === 401 || status === 403) throw new HttpError(503, "AI access denied. Check the server's Groq API key.");
    if (status === 400 || status === 404) throw new HttpError(503, "Check the server's Groq model configuration.");
    throw new HttpError(503, "AI could not complete the request. Try again shortly.");
  }
}
