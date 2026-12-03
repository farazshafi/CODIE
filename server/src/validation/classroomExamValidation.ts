import { z } from "zod";
import { Json, isJson, validIdentifier, matchesType, functionLanguages, valueTypes } from "../services/examFunction";

const jsonValue = z.custom<Json>(isJson, 'Use a JSON value with finite numbers and at most 20 nesting levels').refine(value => (JSON.stringify(value)?.length ?? Infinity) <= 16000, 'JSON value is too large');
export const functionSignatureSchema = z.object({
  name: z.string().refine(validIdentifier, 'Use a valid function name'),
  parameters: z.array(z.object({name:z.string().refine(validIdentifier, 'Use a valid parameter name'),type:z.enum(valueTypes)})).max(12).refine(parameters => new Set(parameters.map(p=>p.name)).size===parameters.length, 'Parameter names must be unique'),
  returnType: z.enum(valueTypes),
});
const testCase = z.object({ arguments: z.array(jsonValue).max(12).optional(), input: z.string().max(4000).optional(), expectedOutput: jsonValue });
const examQuestionFields = z.object({
  instructions: z.string().trim().min(1).max(8000),
  language: z.enum(["JavaScript", "TypeScript", "Python", "Java", "Go", "Rust", "C++", "C#", "Ruby", "Swift"]),
  starterCode: z.string().max(12000),
  evaluationVersion: z.literal("function-v1").optional(),
  functionSignature: functionSignatureSchema.optional(),
  examples: z.array(testCase.extend({ explanation: z.string().max(2000).optional() })).max(10),
  publicTests: z.array(testCase).max(20),
  hiddenTests: z.array(testCase).max(20),
  evaluation: z.enum(["manual", "test-cases", "combined"]),
});

// Accept a direct value for a single parameter; keep persisted arguments canonical.
// inputValue is explicit so nested arrays and json-valued parameters are unambiguous.
function normalizeQuestionInputs(value: unknown): unknown {
  if (!value || typeof value !== 'object') return value;
  const question = value as Record<string, unknown>;
  const signature = functionSignatureSchema.safeParse(question.functionSignature);
  if (!signature.success || signature.data.parameters.length !== 1) return value;
  const type = signature.data.parameters[0].type;
  const result = { ...question };
  for (const group of ['examples', 'publicTests', 'hiddenTests']) {
    if (!Array.isArray(question[group])) continue;
    result[group] = question[group].map(test => {
      if (!test || typeof test !== 'object') return test;
      const item = test as Record<string, unknown>;
      if (Object.prototype.hasOwnProperty.call(item, 'inputValue')) return { ...item, arguments: [item.inputValue] };
      const args = item.arguments;
      const canonical = Array.isArray(args) && args.length === 1 && isJson(args[0]) && matchesType(args[0], type);
      if (!canonical && type !== "json" && isJson(args) && matchesType(args, type)) return { ...item, arguments: [args] };
      return item;
    });
  }
  return result;
}
export const examQuestionSchema = z.preprocess(normalizeQuestionInputs, examQuestionFields);

const examContentSchema = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(4000),
  durationMinutes: z.number().int().min(1).max(1440).nullable(),
  questions: z.array(examQuestionSchema).max(30),
});

export const examDraftSchema = examContentSchema.extend({ revision: z.string().uuid() });
export const hasRequiredExamTests = (question: z.infer<typeof examQuestionSchema>) => question.evaluation === "manual" || Boolean(question.evaluationVersion === "function-v1" && question.functionSignature && question.publicTests.length && functionLanguages.includes(question.language as typeof functionLanguages[number]));

export function validateFunctionQuestion(question: z.infer<typeof examQuestionSchema>, index: number, ctx: z.RefinementCtx) {
  if(question.evaluation === 'manual')return;
  if(!hasRequiredExamTests(question)) {
    ctx.addIssue({code:'custom',path:['questions',index],message:'Automatic/combined questions require a JavaScript or Python function signature and at least one public test. Legacy tests must be replaced before publishing.'});return;
  }
  for(const group of ['examples','publicTests','hiddenTests'] as const) question[group].forEach((test, position)=>{
    const signature=question.functionSignature!;
    if(!test.arguments || test.arguments.length!==signature.parameters.length || test.arguments.some((value,i)=>!matchesType(value,signature.parameters[i].type)))ctx.addIssue({code:'custom',path:['questions',index,group,position,'arguments'],message:'Arguments must match the function parameter count and types'});
    if(!matchesType(test.expectedOutput,signature.returnType))ctx.addIssue({code:'custom',path:['questions',index,group,position,'expectedOutput'],message:'Expected return value does not match the return type'});
  });
}
export const examStartSchema = examDraftSchema.extend({ questions: z.array(examQuestionSchema).min(1).max(30) }).superRefine(({questions},ctx)=>questions.forEach((question,index)=>validateFunctionQuestion(question,index,ctx)));
export const examGenerationSchema = z.object({
  prompt: z.string().trim().min(1).max(2000),
  language: examQuestionFields.shape.language,
  count: z.number().int().min(1).max(5),
});
export type ExamContent = z.infer<typeof examContentSchema>;
export type ExamDraft = z.infer<typeof examDraftSchema>;
export type ExamGeneration = z.infer<typeof examGenerationSchema>;
