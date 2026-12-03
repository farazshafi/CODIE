import {EntitlementService} from './EntitlementService';
import { randomUUID } from "node:crypto";
import { IClassroom, isClassroomInExam } from "../models/ClassroomModel";
import { ClassroomRepository } from "../repositories/ClassroomRepository";
import { SocketEventPublisher } from "../sockets/SocketEventPublisher";
import { HttpError } from "../utils/HttpError";
import { generateExamQuestions } from "../utils/geminiHelperl";
import { ExamDraft, ExamGeneration, examDraftSchema, examStartSchema } from "../validation/classroomExamValidation";
import { ClassroomMediaService } from "./ClassroomMediaService";
import { withClassroomLock } from "./classroomLock";
import { ExamFunctionExecutionService } from "./ExamFunctionExecutionService";
import { PistonExecutionService } from "./PistonExecutionService";
import { logger } from "../utils/logger";

export class ClassroomExamService {
  constructor(
    private readonly classrooms: ClassroomRepository,
    private readonly media: ClassroomMediaService,
    private readonly publisher: SocketEventPublisher,
    private readonly lock = withClassroomLock,
    private readonly generateQuestions = generateExamQuestions,
    private readonly onStarted?: (id: string) => Promise<void>,
    private readonly execution = new ExamFunctionExecutionService(new PistonExecutionService()),
    private readonly entitlement?: EntitlementService,
  ) {}

  async get(id: string, userId: string) {
    const classroom = await this.requireClassroom(id);
    const isTeacher = classroom.ownerId.toString() === userId;
    if (!isTeacher && (await this.classrooms.findParticipant(id, userId))?.status !== "accepted") {
      throw new HttpError(403, "You do not have access to this exam");
    }
    const { examDraft, examPhase, examStartedAt, examEndsAt } = classroom;
    if (!examPhase || !examDraft) return null;
    const finished = classroom.status === "ended" || Boolean(examEndsAt && examEndsAt.getTime() <= Date.now());
    const details = { phase: finished ? "ended" as const : examPhase, startedAt: examStartedAt, endsAt: examEndsAt, serverTime: new Date() };
    if (isTeacher) return { ...details, exam: examDraftSchema.parse(examDraft) };
    if (examPhase !== "started") return { ...details, exam: undefined };
    return { ...details, exam: { title: examDraft.title, description: examDraft.description, durationMinutes: examDraft.durationMinutes, questions: [] } };
  }

  async prepare(id: string, userId: string) {
    await this.requireTeacher(id, userId);
    return this.lock(id, async () => {
      const classroom = await this.requireTeacher(id, userId);
      if (classroom.examPhase === "preparing") return;
      if (isClassroomInExam(classroom)) throw new HttpError(409, "This classroom already started an exam");

      const draft = { revision: randomUUID(), title: "Classroom exam", description: "", durationMinutes: null, questions: [] };
      if (!(await this.classrooms.prepareExam(id, draft)).modifiedCount) throw this.conflict();
      this.publish(id);
    });
  }

  async save(id: string, userId: string, input: ExamDraft, start = false) {
    input = (start ? examStartSchema : examDraftSchema).parse(input);
    const initial = await this.requireTeacher(id, userId);
    if (start) {
      this.requirePreparation(initial);
      if((await this.requireClassroom(id)).examDraft?.revision !== input.revision) throw this.conflict();
      if(!await this.classrooms.countAcceptedStudents(id)) throw new HttpError(400, "At least one accepted student is required to start an exam");
      await this.execution.checkAvailability(input.questions.filter(q => q.evaluation !== "manual").map(q => q.language));
    }
    const saved = await this.lock(id, async () => {
      this.requirePreparation(await this.requireTeacher(id, userId));
      const current = await this.requireClassroom(id);
      if (current.examDraft?.revision !== input.revision) throw this.conflict();
      if (start && !await this.classrooms.countAcceptedStudents(id)) throw new HttpError(400, "At least one accepted student is required to start an exam");
      if (start) await this.media.close(id);
      const { revision, ...content } = input;
      const draft = { ...content, revision: randomUUID() };
      if (!(await this.classrooms.saveExam(id, revision, draft, start ? new Date() : undefined)).modifiedCount) throw this.conflict();
      if (start && current.expiresAt) {
        await import('../models/ClassroomModel').then(({default:Model})=>Model.updateOne({_id:id},{$min:{examEndsAt:current.expiresAt}}));
      }
      if (start) {
        this.publisher.closeClassroomWorkspace(id.toLowerCase());
        this.publish(id);
      }
      return draft;
    });
    if (start) await this.onStarted?.(id).catch(error => logger.warn({classroomId:id}, "Exam deadline scheduling will recover"));
    return saved;
  }

  async discard(id: string, userId: string, revision: string) {
    await this.requireTeacher(id, userId);
    return this.lock(id, async () => {
      this.requirePreparation(await this.requireTeacher(id, userId));
      if (!(await this.classrooms.discardExam(id, revision)).modifiedCount) throw this.conflict();
      this.publish(id);
    });
  }

  async generate(id: string, userId: string, input: ExamGeneration) {
    this.requirePreparation(await this.requireTeacher(id, userId));
    if(this.entitlement)await this.entitlement.consume(userId,"aiGenerations");
    return this.generateQuestions(input);
  }

  private publish(classroomId: string) {
    classroomId = classroomId.toLowerCase();
    this.publisher.publishClassroomEvent(classroomId, "classroom:exam:updated", { classroomId });
  }

  private conflict() { return new HttpError(409, "The exam changed. Reload the classroom and try again."); }

  private requirePreparation(classroom: IClassroom) {
    if (classroom.examPhase !== "preparing") throw new HttpError(409, "Only an exam in preparation can be changed");
  }

  private async requireClassroom(id: string, includeDraft = true) {
    if (!this.classrooms.isValidObjectId(id)) throw new HttpError(404, "Classroom not found");
    const classroom = await (includeDraft ? this.classrooms.findWithExam(id) : this.classrooms.findById(id));
    if (!classroom) throw new HttpError(404, "Classroom not found");
    return classroom;
  }

  private async requireTeacher(id: string, userId: string) {
    const classroom = await this.requireClassroom(id, false);
    if (classroom.ownerId.toString() !== userId) throw new HttpError(403, "Only the teacher can manage this exam");
    if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "This classroom has ended");
    return classroom;
  }
}
