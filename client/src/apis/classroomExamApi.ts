import API from "@/lib/axiosInstance";

export const examLanguages = ["JavaScript", "TypeScript", "Python", "Java", "Go", "Rust", "C++", "C#", "Ruby", "Swift"] as const;
export type ExamLanguage = typeof examLanguages[number];
export type JsonValue = null | string | number | boolean | JsonValue[] | {[key:string]:JsonValue};
export const functionLanguages = ["JavaScript", "Python"] as const;
export const functionValueTypes = ["number", "string", "boolean", "array", "object", "null", "json"] as const;
export type FunctionSignature = {name:string;parameters:{name:string;type:typeof functionValueTypes[number]}[];returnType:typeof functionValueTypes[number]};
export type ExamCase = { arguments?: JsonValue[]; input?: string; expectedOutput: JsonValue; explanation?: string };
export const examValue = (value: unknown) => value === undefined ? "(no return value)" : JSON.stringify(value, null, 2);
export const examInputs = (args: JsonValue[]) => args.length === 0 ? "(no inputs)" : args.length === 1 ? examValue(args[0]) : args.map((value, index) => "Input " + (index + 1) + ": " + examValue(value)).join("\n");
export const functionStarter = (language:string, signature:FunctionSignature) => language === "Python" ? `def ${signature.name}(${signature.parameters.map(p=>p.name).join(", ")}):\n    # Implement your solution\n    pass\n` : `function ${signature.name}(${signature.parameters.map(p=>p.name).join(", ")}) {\n  // Implement your solution\n}\n`;
export type ExamQuestion = {
  instructions: string;
  language: ExamLanguage;
  starterCode: string;
  evaluationVersion?: "function-v1";
  functionSignature?: FunctionSignature;
  examples: ExamCase[];
  publicTests: ExamCase[];
  evaluation: "manual" | "test-cases" | "combined";
};
export type DraftQuestion = ExamQuestion & { hiddenTests: ExamCase[] };
export type ExamContent = { title: string; description: string; durationMinutes: number | null; questions: ExamQuestion[] };
export type ExamDraft = Omit<ExamContent, "questions"> & { revision: string; questions: DraftQuestion[] };
export type ExamSnapshot = {
  phase: "preparing" | "started" | "ended";
  startedAt?: string;
  endsAt?: string;
  serverTime: string;
  exam?: ExamContent | ExamDraft;
};

const path = (id: string) => `/classrooms/${id}/exam`;
export const getClassroomExamApi = async (id: string): Promise<ExamSnapshot | null> => (await API.get(path(id))).data.data;
export const prepareClassroomExamApi = async (id: string) => API.post(`${path(id)}/prepare`);
// Teachers enter each parameter separately. The server wraps a single input value.
const examPayload = (draft: ExamDraft) => ({ ...draft, questions: draft.questions.map(question => {
  if (question.functionSignature?.parameters.length !== 1) return question;
  const serialize = (tests: ExamCase[]) => tests.map(test => {
    if (!test.arguments || test.arguments.length !== 1) return test;
    const { arguments: args, ...rest } = test;
    return { ...rest, inputValue: args[0] };
  });
  return { ...question, examples: serialize(question.examples), publicTests: serialize(question.publicTests), hiddenTests: serialize(question.hiddenTests) };
}) });
export const saveClassroomExamApi = async (id: string, draft: ExamDraft): Promise<ExamDraft> => (await API.put(path(id), examPayload(draft))).data.data;
export const startClassroomExamApi = async (id: string, draft: ExamDraft) => API.post(`${path(id)}/start`, examPayload(draft));
export const discardClassroomExamApi = async (id: string, revision: string) => API.post(`${path(id)}/discard`, { revision });
export const generateClassroomQuestionsApi = async (id: string, input: { prompt: string; language: ExamLanguage; count: number }): Promise<DraftQuestion[]> => (await API.post(`${path(id)}/generate`, input)).data.data;
