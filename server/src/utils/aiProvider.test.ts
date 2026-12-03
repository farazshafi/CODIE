import assert from "node:assert/strict";
import { test } from "node:test";
import { withGroqFallback } from "./aiProvider";

test("Groq primary, invalid output fallback, and quota cooldown", async context => {
  const prior = { groq: process.env.GROQ_API_KEY, gemini: process.env.GEMINI_API_KEY };
  process.env.GROQ_API_KEY = "test-key";
  process.env.GEMINI_API_KEY = "test-backup";
  context.after(() => {
    for (const [name, value] of [["GROQ_API_KEY", prior.groq], ["GEMINI_API_KEY", prior.gemini]]) {
      if (value === undefined) delete process.env[name]; else process.env[name] = value;
    }
  });
  let calls = 0;
  let status = 200;
  let content = '{"ok":true}';
  context.mock.method(globalThis, "fetch", async (_url, init: RequestInit) => {
    calls++;
    assert.equal(JSON.parse(String(init.body)).model, process.env.GROQ_MODEL || "openai/gpt-oss-120b");
    return status === 200 ? Response.json({ choices: [{ message: { content }, finish_reason: "stop" }] })
      : Response.json({}, { status, headers: { "retry-after": "60" } });
  });
  let fallbacks = 0;
  const backup = async () => { fallbacks++; return { ok: false }; };
  assert.deepEqual(await withGroqFallback("test", JSON.parse, backup, true), { ok: true });
  assert.equal(fallbacks, 0);
  content = "invalid json";
  assert.deepEqual(await withGroqFallback("test", JSON.parse, backup, true), { ok: false });
  status = 429;
  assert.deepEqual(await withGroqFallback("test", JSON.parse, backup), { ok: false });
  const before = calls;
  await withGroqFallback("test", JSON.parse, backup);
  assert.equal(calls, before);
  delete process.env.GEMINI_API_KEY;
  await assert.rejects(() => withGroqFallback("test", JSON.parse, backup), { statusCode: 429 });
});
