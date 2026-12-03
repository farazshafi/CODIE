import crypto from "crypto";
import redis from "../config/redis";
import { ClassroomRepository } from "../repositories/ClassroomRepository";
import { ClassroomWorkspaceRepository } from "../repositories/ClassroomWorkspaceRepository";
import { ClassroomWorkspaceService } from "./ClassroomWorkspaceService";
import { PistonExecutionService } from "./PistonExecutionService";
import { SocketEventPublisher } from "../sockets/SocketEventPublisher";
import { HttpError } from "../utils/HttpError";
import { isClassroomInExam } from "../models/ClassroomModel";

export const runtimes: Record<string, { language: string; version: string; filename: string }> = {
  javascript: { language: "javascript", version: "18.15.0", filename: "main.js" },
  typescript: { language: "typescript", version: "5.0.3", filename: "main.ts" },
  python: { language: "python", version: "3.10.0", filename: "main.py" },
  java: { language: "java", version: "15.0.2", filename: "Main.java" },
  go: { language: "go", version: "1.16.2", filename: "main.go" },
  rust: { language: "rust", version: "1.68.2", filename: "main.rs" },
  cpp: { language: "cpp", version: "10.2.0", filename: "main.cpp" },
  csharp: { language: "csharp", version: "6.12.0", filename: "main.cs" },
  ruby: { language: "ruby", version: "3.0.1", filename: "main.rb" },
  swift: { language: "swift", version: "5.3.3", filename: "main.swift" },
};

export class ClassroomExecutionService {
  constructor(
    private readonly classrooms: ClassroomRepository,
    private readonly workspaces: ClassroomWorkspaceRepository,
    private readonly workspaceService: ClassroomWorkspaceService,
    private readonly piston: PistonExecutionService,
    private readonly publisher: SocketEventPublisher,
  ) { }

  async execute(classroomId: string, userId: string) {
    const classroom = await this.classrooms.findById(classroomId);
    if (!classroom) throw new HttpError(404, "Classroom not found");
    if (classroom.ownerId.toString() !== userId) throw new HttpError(403, "Only the teacher can run shared code");
    if ((classroom.status !== "active" || Boolean(classroom.expiresAt && classroom.expiresAt.getTime()<=Date.now()))) throw new HttpError(409, "Ended classrooms cannot run code");
    if (isClassroomInExam(classroom)) throw new HttpError(409, "Code execution is closed for the exam");
    const workspace = await this.workspaces.getByClassroom(classroomId);
    if (!workspace) throw new HttpError(404, "Classroom workspace was not initialized");
    const languageKey = workspace.language.trim().toLowerCase() === "c++" ? "cpp" : workspace.language.trim().toLowerCase() === "c#" ? "csharp" : workspace.language.trim().toLowerCase();
    const runtime = runtimes[languageKey];
    if (!runtime) throw new HttpError(400, `Execution is not available for ${workspace.language}`);

    const lockKey = `classroom:${classroomId}:execution-lock`;
    const lockToken = crypto.randomUUID();
    if (await redis.set(lockKey, lockToken, "PX", 20000, "NX") !== "OK") throw new HttpError(409, "Code is already running");
    try {
      const countKey = `classroom:${classroomId}:execution-rate`;
      const count = await redis.incr(countKey);
      if (count === 1) await redis.expire(countKey, 60);
      if (count > 10) throw new HttpError(429, "Execution limit reached. Please wait before running again.");

      const code = await this.workspaceService.getDocument(classroomId).then((document) => document.doc.getText("code").toString());
      if (Buffer.byteLength(code, "utf8") > 48 * 1024) throw new HttpError(413, "Shared code is too large to execute");
      const executionId = crypto.randomUUID();
      const startedAt = new Date();
      const running = { executionId, status: "running" as const, stdout: "", stderr: "", exitCode: null, executedAt: startedAt, executedBy: userId as never };
      await this.workspaces.updateExecution(workspace.id, running);
      this.publisher.publishClassroomEvent(classroomId, "classroom:execution:started", { classroomId, executionId, executedAt: startedAt });

      const startedMs = Date.now();
      try {
        const response = await this.piston.execute({
          language: runtime.language,
          version: runtime.version,
          files: [{ name: runtime.filename, content: code }],
          stdin: "",
        });
        const data = response.data as {
          compile?: { code?: number | null; stdout?: string; stderr?: string; output?: string };
          run?: { code?: number | null; stdout?: string; stderr?: string; output?: string };
          message?: string;
        };
        const compileFailed = data.compile && data.compile.code !== 0;
        const stdout = compileFailed ? data.compile?.stdout || "" : data.run?.stdout || "";
        const stderr = compileFailed
          ? data.compile?.stderr || data.compile?.output || "Compilation failed"
          : data.run?.stderr || (data.message ? String(data.message) : "");
        const exitCode = compileFailed ? data.compile?.code ?? 1 : data.run?.code ?? 0;
        const result = {
          executionId,
          status: data.message || compileFailed || (data.run?.code !== undefined && data.run.code !== 0) ? "failed" as const : "completed" as const,
          stdout,
          stderr,
          exitCode,
          executedAt: new Date(),
          executedBy: userId as never,
          durationMs: Date.now() - startedMs,
        };
        const currentClassroom = await this.classrooms.findById(classroomId);
        if (currentClassroom?.status !== "active" || isClassroomInExam(currentClassroom)) throw new HttpError(409, "The shared workspace closed during execution");
        const latest = await this.workspaces.updateExecutionIfCurrent(workspace.id, executionId, result);
        if (!latest) throw new HttpError(409, "A newer execution replaced this result");
        this.publisher.publishClassroomEvent(classroomId, "classroom:execution:completed", { classroomId, result });
        return result;
      } catch (error) {
        const current = await this.workspaces.getByClassroom(classroomId);
        if (current?.latestExecution?.executionId === executionId) {
          const result = {
            executionId,
            status: "failed" as const,
            stdout: "",
            stderr: error instanceof Error ? error.message : "Execution failed",
            exitCode: null,
            executedAt: new Date(),
            executedBy: userId as never,
            durationMs: Date.now() - startedMs,
          };
          const latest = await this.workspaces.updateExecutionIfCurrent(workspace.id, executionId, result);
          const currentClassroom = await this.classrooms.findById(classroomId);
          if (latest && currentClassroom?.status === "active" && !isClassroomInExam(currentClassroom)) {
            this.publisher.publishClassroomEvent(classroomId, "classroom:execution:completed", { classroomId, result });
          }
        }
        throw error;
      }
    } finally {
      await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, lockKey, lockToken);
    }
  }

  async executePractice(classroomId: string, userId: string) {
    const state = await this.workspaceService.getPracticeDocument(classroomId, userId);
    if (state.classroomStatus !== "active") throw new HttpError(409, "Ended classrooms cannot run practice code");
    const languageKey = state.workspace.language.trim().toLowerCase() === "c++" ? "cpp" : state.workspace.language.trim().toLowerCase() === "c#" ? "csharp" : state.workspace.language.trim().toLowerCase();
    const runtime = runtimes[languageKey];
    if (!runtime) throw new HttpError(400, `Execution is not available for ${state.workspace.language}`);
    const code = state.document.doc.getText("code").toString();
    if (Buffer.byteLength(code, "utf8") > 48 * 1024) throw new HttpError(413, "Practice code is too large to execute");

    const lockKey = `classroom:${classroomId}:practice:${userId}:execution-lock`;
    const lockToken = crypto.randomUUID();
    if (await redis.set(lockKey, lockToken, "PX", 20000, "NX") !== "OK") throw new HttpError(409, "Practice code is already running");
    try {
      const countKey = `classroom:${classroomId}:practice:${userId}:execution-rate`;
      const count = await redis.incr(countKey);
      if (count === 1) await redis.expire(countKey, 60);
      if (count > 10) throw new HttpError(429, "Execution limit reached. Please wait before running again.");
      const executionId = crypto.randomUUID();
      const startedAt = new Date();
      await this.workspaces.updateExecution(state.workspace.id, { executionId, status: "running", stdout: "", stderr: "", exitCode: null, executedAt: startedAt, executedBy: userId as never });
      const startedMs = Date.now();
      try {
        const response = await this.piston.execute({ language: runtime.language, version: runtime.version, files: [{ name: runtime.filename, content: code }], stdin: "" });
        const data = response.data as { compile?: { code?: number | null; stdout?: string; stderr?: string; output?: string }; run?: { code?: number | null; stdout?: string; stderr?: string; output?: string }; message?: string };
        const compileFailed = data.compile && data.compile.code !== 0;
        const result = {
          executionId,
          status: data.message || compileFailed || (data.run?.code !== undefined && data.run.code !== 0) ? "failed" as const : "completed" as const,
          stdout: compileFailed ? data.compile?.stdout || "" : data.run?.stdout || "",
          stderr: compileFailed ? data.compile?.stderr || data.compile?.output || "Compilation failed" : data.run?.stderr || (data.message ? String(data.message) : ""),
          exitCode: compileFailed ? data.compile?.code ?? 1 : data.run?.code ?? 0,
          executedAt: new Date(), executedBy: userId as never, durationMs: Date.now() - startedMs,
        };
        const classroom = await this.classrooms.findById(classroomId);
        if (classroom?.status !== "active" || isClassroomInExam(classroom)) throw new HttpError(409, "Practice closed during execution");
        const latest = await this.workspaces.updateExecutionIfCurrent(state.workspace.id, executionId, result);
        if (!latest) throw new HttpError(409, "A newer execution replaced this result");
        return result;
      } catch (error) {
        const current = await this.workspaces.getPractice(classroomId, userId);
        if (current?.latestExecution?.executionId === executionId) {
          await this.workspaces.updateExecutionIfCurrent(state.workspace.id, executionId, {
            executionId, status: "failed", stdout: "", stderr: error instanceof Error ? error.message : "Execution failed", exitCode: null,
            executedAt: new Date(), executedBy: userId as never, durationMs: Date.now() - startedMs,
          });
        }
        throw error;
      }
    } finally {
      await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, lockKey, lockToken);
    }
  }
}
