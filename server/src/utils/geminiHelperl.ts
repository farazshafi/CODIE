import { ApiError, GoogleGenAI } from "@google/genai";
import { HttpError } from "./HttpError";
import { z } from "zod";
import { ExamGeneration, examQuestionSchema, hasRequiredExamTests, validateFunctionQuestion } from "../validation/classroomExamValidation";
import { FunctionSignature, functionLanguages, starterCode, valueTypes } from "../services/examFunction";
import { logger } from "./logger";
import { withGroqFallback } from "./aiProvider";

const model = "gemini-3.8-flash";
const examFallbackModel = "gemini-3.1-flash-lite";
let ai: GoogleGenAI | undefined;

function getGeminiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) throw new HttpError(503, "Gemini question generation requires GEMINI_API_KEY on the server.");
  return ai ??= new GoogleGenAI({ apiKey });
}

const generateGeminiCodeExplanation = async (code: string) => {
  try {
    const response = await getGeminiClient().interactions.create({
      model,
      input: `Explain this code in simple English:\n\n${code}`,
    });

    return response.output_text;
  } catch (err) {
    console.error("Gemini API error:", err);
    throw new HttpError(500, "Error generating code explanation");
  }
};

const testCaseProperties = { arguments: { type: "array", items: {} }, expectedOutput: {} };
const testCase = { type: "object", required: Object.keys(testCaseProperties), properties: testCaseProperties };

function examResponseSchema(language: ExamGeneration["language"], count: number) {
  const properties = {
    instructions: { type: "string" },
    language: { type: "string", enum: [language] },
    starterCode: { type: "string" },
    evaluationVersion:{type:"string",enum:["function-v1"]},
    functionSignature:{type:"object",required:["name","parameters","returnType"],properties:{name:{type:"string"},parameters:{type:"array",items:{type:"object",required:["name","type"],properties:{name:{type:"string"},type:{type:"string",enum:valueTypes}}}},returnType:{type:"string",enum:valueTypes}}},
    examples: { type: "array", items: { ...testCase, properties: { ...testCaseProperties, explanation: { type: "string" } } } },
    publicTests: { type: "array", items: testCase },
    hiddenTests: { type: "array", items: testCase },
    evaluation: { type: "string", enum: ["manual", "test-cases", "combined"] },
  };
  return {
    type: "object", required: ["questions"],
    properties: { questions: {
      type: "array", minItems: count, maxItems: count,
      items: { type: "object", properties, required: Object.keys(properties) },
    } },
  };
}

const providerErrorSchema = z.object({ error: z.object({
  status: z.enum(["INVALID_ARGUMENT", "FAILED_PRECONDITION", "PERMISSION_DENIED", "UNAUTHENTICATED", "NOT_FOUND", "RESOURCE_EXHAUSTED", "INTERNAL", "UNAVAILABLE", "DEADLINE_EXCEEDED"]).optional().catch(undefined),
  details: z.array(z.object({ reason: z.string().optional() })).optional(),
}) });

function examProviderError(error: unknown, timedOut: boolean) {
  const status = error instanceof ApiError ? error.status : undefined;
  let providerCode: string | undefined;
  let invalidKey = false;
  if (error instanceof ApiError) {
    try {
      const parsed = providerErrorSchema.safeParse(JSON.parse(error.message));
      if (parsed.success) {
        providerCode = parsed.data.error.status;
        invalidKey = Boolean(parsed.data.error.details?.some(({ reason }) => reason === "API_KEY_INVALID" || reason === "API_KEY_SERVICE_BLOCKED"));
      }
    } catch { /* Some upstream errors have no JSON body. */ }
  }
  logger.warn({ providerStatus: status, providerCode, invalidKey, timedOut, errorName: error instanceof Error ? error.name : undefined }, "Gemini exam question request failed");

  if (timedOut || status === 504) return new HttpError(504, "Gemini took too long to respond. Try again.");
  if (status === 429) return new HttpError(429, "Gemini reached its usage limit. Try again later or add questions manually.");
  if (status === 402) return new HttpError(503, "Gemini requires billing attention. Check the API project's billing settings.");
  if (invalidKey || status === 401 || status === 403) return new HttpError(503, "Gemini denied access. Check the server's Gemini API key and project permissions.");
  if (status === 404) return new HttpError(503, "The configured Gemini model is unavailable for this API project.");
  if (providerCode === "FAILED_PRECONDITION") return new HttpError(503, "Gemini rejected the API project's configuration. Check billing and regional availability.");
  if (status === 400) return new HttpError(502, "Gemini rejected the draft request (HTTP 400). Check the backend Gemini configuration.");
  if (status === 503) return new HttpError(503, "Both Gemini models are temporarily unavailable (HTTP 503). Try again shortly or add questions manually.");
  if (status) return new HttpError(502, `Gemini returned HTTP ${status}${providerCode ? ` (${providerCode})` : ""}. Try again or add questions manually.`);
  if (error instanceof TypeError) return new HttpError(503, "The server could not reach Gemini. Check its outbound connection and try again.");
  return new HttpError(502, "The backend could not read Gemini's response. Check the server logs.");
}

const generateGeminiExamQuestions = async ({ prompt, language, count }: ExamGeneration): Promise<z.infer<typeof examQuestionSchema>[]> => {
  if(!functionLanguages.includes(language as typeof functionLanguages[number]))throw new HttpError(400,"AI function questions support JavaScript and Python. Other languages remain available for manual questions.");
  const client = getGeminiClient();
  const signal = AbortSignal.timeout(45_000);
  const responseJsonSchema = examResponseSchema(language, count);
  const requestDraft = (draftModel: string, attempts: number) => client.models.generateContent({
    model: draftModel,
    config: {
      abortSignal: signal,
      httpOptions: { retryOptions: { attempts, initialDelay: 0.5, maxDelay: 2, httpStatusCodes: [503] } },
      responseMimeType: "application/json",
      responseJsonSchema,
    },
    contents: `Draft ${count} coding exam questions in ${language} for teacher review.
Use function-based questions ONLY with evaluationVersion function-v1. Define functionSignature (name, parameters with JSON value types, returnType). Students implement only that function, without reading stdin or printing results. Every example/publicTest/hiddenTest must have arguments (a JSON array matching parameter count/types) and expectedOutput (the typed JSON return value, not JSON encoded as a string). Include at least one public test. Use accurate expected returns and starter code without solutions. Support nested arrays/objects.
Teacher's topic and difficulty guidance: ${JSON.stringify(prompt)}`,
  });
  const response = await requestDraft(model, 3).catch((error: unknown) => {
    if (!(error instanceof ApiError) || error.status !== 503 || signal.aborted) throw error;
    logger.warn({ model, fallbackModel: examFallbackModel }, "Gemini exam draft switching models after HTTP 503");
    return requestDraft(examFallbackModel, 1);
  }).catch((error: unknown) => { throw examProviderError(error, signal.aborted); });

  try {
    const questionSchema = examQuestionSchema.refine(question => question.language === language).refine(hasRequiredExamTests).superRefine((question,ctx)=>validateFunctionQuestion(question,0,ctx));
    return z.object({ questions: z.array(questionSchema).length(count) }).parse(JSON.parse(response.text || "null")).questions.map(question=>({...question,starterCode:question.functionSignature?starterCode(language,question.functionSignature as FunctionSignature):question.starterCode}));
  } catch {
    logger.warn({ finishReason: response.candidates?.[0]?.finishReason, blockReason: response.promptFeedback?.blockReason }, "Gemini returned invalid exam questions");
    throw new HttpError(502, "Gemini returned an incomplete or invalid draft. Try fewer questions or revise the prompt.");
  }
};

export const generateCodeExplanation = async (code: string) => withGroqFallback(
  `Explain this code in simple English:\n\n${code}`,
  text => text,
  () => generateGeminiCodeExplanation(code),
);

export const generateExamQuestions = async (input: ExamGeneration): Promise<z.infer<typeof examQuestionSchema>[]> => {
  const { prompt, language, count } = input;
  if (!functionLanguages.includes(language as typeof functionLanguages[number])) throw new HttpError(400, "AI function questions support JavaScript and Python. Other languages remain available for manual questions.");
  const questionSchema = examQuestionSchema.refine(question => question.language === language).refine(hasRequiredExamTests).superRefine((question, ctx) => validateFunctionQuestion(question, 0, ctx));
  return withGroqFallback(
    `Draft ${count} coding exam questions in ${language} for teacher review. Return only a JSON object matching this JSON schema: ${JSON.stringify(examResponseSchema(language, count))}.
Use function-based questions ONLY with evaluationVersion function-v1 and evaluation test-cases. Define functionSignature (name, parameters with JSON value types, returnType). Students implement only that function, without stdin or printing. Every example/publicTest/hiddenTest must have arguments (a JSON array matching parameter count/types) and expectedOutput (the typed JSON return value, not JSON encoded as a string). Include at least one public test and accurate expected returns. Starter code must not contain solutions.
Teacher guidance: ${JSON.stringify(prompt)}`,
    text => z.object({ questions: z.array(questionSchema).length(count) }).parse(JSON.parse(text)).questions.map(question => ({ ...question, starterCode: question.functionSignature ? starterCode(language, question.functionSignature as FunctionSignature) : question.starterCode })),
    () => generateGeminiExamQuestions(input),
    true,
  );
};
