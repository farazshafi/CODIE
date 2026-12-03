import { z } from "zod";
import { Json, isJson, validIdentifier, matchesType, functionLanguages, valueTypes } from "../services/examFunction";

const jsonValue = z.custom<Json>(isJson, 'Use a JSON value with finite numbers and at most 20 nesting levels').refine(value => (JSON.stringify(value)?.length ?? Infinity) <= 16000, 'JSON value is too large');
export const functionSignatureSchema = z.object({
  name: z.string().refine(validIdentifier, 'Use a valid function name'),
  parameters: z.array(z.object({name:z.string().refine(validIdentifier, 'Use a valid parameter name'),type:z.enum(valueTypes)})).max(12).refine(parameters => new Set(parameters.map(p=>p.name)).size===parameters.length, 'Parameter names must be unique'),
  returnType: z.enum(valueTypes),
});
const testCase = z.object({ arguments: z.array(jsonValue).max(12).optional(), input: z.string().max(4000).optional(), expectedOutput: jsonValue });
export const examQuestionSchema = z.object({
  instructions: z.string().trim().min(1).max(8000),
  constraints: z.string().max(4000).optional(),
  language: z.enum(["JavaScript", "TypeScript", "Python", "Java", "Go", "Rust", "C++", "C#", "Ruby", "Swift"]),
  starterCode: z.string().max(12000),
  evaluationVersion: z.literal("function-v1").optional(),
  functionSignature: functionSignatureSchema.optional(),
  examples: z.array(testCase.extend({ explanation: z.string().max(2000).optional() })).max(10),
  publicTests: z.array(testCase).max(20),
  hiddenTests: z.array(testCase).max(20),
  evaluation: z.enum(["manual", "test-cases", "combined"]),
});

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
  language: examQuestionSchema.shape.language,
  count: z.number().int().min(1).max(5),
});
export type ExamContent = z.infer<typeof examContentSchema>;
export type ExamDraft = z.infer<typeof examDraftSchema>;
export type ExamGeneration = z.infer<typeof examGenerationSchema>;
