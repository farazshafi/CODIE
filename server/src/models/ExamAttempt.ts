import { Schema, model } from "mongoose";
import { Json } from "../services/examFunction";

export interface ExamTestResult { arguments?: Json[]; input?: string; expectedOutput: Json; actualValue?: Json; actualOutput?: string; durationMs: number; passed: boolean; error?: string; errorKind?: string }
export interface ExamRun { id: string; code: string; codeHash: string; state: string; tests: ExamTestResult[]; error?: string; updatedAt: Date }

export interface ExamEvaluation {
  outcome: string; code?: string; submittedAt?: Date; feedback?: string; error?: string; processing?: string;
  tests?: ExamTestResult[];
  hiddenPassed?: number; hiddenTotal?: number;
  submissionId?: string; submissionRevision?: number; answerRevision?: number; codeHash?: string; terminal?: boolean; retryable?: boolean; legacy?: boolean;
}
export interface ExamAttemptData {
  classroomId: string; userId: string; answers: Map<string, string>; revision: number;
  submittedAt?: Date; mediaClosed?: boolean; graded?: boolean; evaluations: Map<string, ExamEvaluation>;
  initialized?: boolean; answerRevisions?: Map<string, number>; submissionRevisions?: Map<string, number>; runs?: Map<string, ExamRun>;
  monitoring?:{camera:boolean;screen:boolean};
  mediaEvents?:{at:Date;camera:boolean;screen:boolean}[];
  visibility: { at: Date; hidden: boolean }[];
}
const attemptSchema = new Schema<ExamAttemptData>({
  classroomId: { type: String, required: true }, userId: { type: String, required: true },
  answers: { type: Map, of: String, default: {} }, revision: { type: Number, default: 0 },
  submittedAt: Date, mediaClosed: Boolean, graded: Boolean,
  initialized: Boolean,
  answerRevisions: { type: Map, of: Number, default: {} },
  submissionRevisions: { type: Map, of: Number, default: {} },
  runs: { type: Map, of: Schema.Types.Mixed, default: {} },
  evaluations: {
    type: Map, of: new Schema({
      outcome: { type: String, enum: ["Passed", "Failed", "Pending evaluation", "Pending manual review", "Not attempted"], required: true },
      code: String, submittedAt: Date, feedback: String, error: String,
      tests: { type: [Schema.Types.Mixed], default: [] },
      submissionId: String, submissionRevision: Number, answerRevision: Number, codeHash: String,
      terminal: Boolean, retryable: Boolean, legacy: Boolean,
      hiddenPassed: Number, hiddenTotal: Number, processing: String
    }, { _id: false }), default: {}
  },
  monitoring: {type:new Schema({camera:Boolean,screen:Boolean},{_id:false})},
  mediaEvents: {type:[{_id:false,at:Date,camera:Boolean,screen:Boolean}],default:[]},
  visibility: { type: [{ _id: false, at: Date, hidden: Boolean }], default: [] },
}, { timestamps: true });
attemptSchema.index({ classroomId: 1, userId: 1 }, { unique: true });
attemptSchema.index({ submittedAt: 1, graded: 1 });
export const ExamAttempt = model("ExamAttempt", attemptSchema);
