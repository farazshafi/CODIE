import { ClassroomEvents } from "../sockets/events/ClassroomEvents";
import { CollaborationUpdateModel } from "../models/CollaborationUpdateModel";
import { ExamWorkspaceService, examGrants } from "./ExamWorkspaceService";
import { ExamAttempt } from "../models/ExamAttempt";
import assert from "node:assert/strict";
import { after, test } from "node:test";
import redis from "../config/redis";
import { ClassroomMessageService } from "./ClassroomMessageService";
import { ClassroomExecutionService } from "./ClassroomExecutionService";
import { ClassroomWorkspaceEvents } from "../sockets/events/ClassroomWorkspaceEvents";
import jwt from "jsonwebtoken";
import { createHash } from "node:crypto";
import { WebRTCEvents } from "../sockets/events/WebRTCEvents";
import { ClassroomMediaEvents } from "../sockets/events/ClassroomMediaEvents";
import { ClassroomMediaService, classroomMediaRoom } from "./ClassroomMediaService";
import { LiveKitMediaService } from "./LiveKitMediaService";
import * as Y from "yjs";
import { Binary } from "mongodb";
import { CollaborationDocumentManager, persistedYjsBytes } from "../sockets/CollaborationDocumentManager";
import { ClassroomWorkspaceService, classroomPracticeDocumentId } from "./ClassroomWorkspaceService";
import { ClassroomExamService } from "./ClassroomExamService";
import { ClassroomModel, IClassroom, isClassroomInExam } from "../models/ClassroomModel";
import { ExamDraft, examStartSchema } from "../validation/classroomExamValidation";
import { generateExamQuestions } from "../utils/geminiHelperl";
import { classroomMediaPermissions, ClassroomMediaPermissions } from "./classroomMediaPermissions";

const classId = "507f1f77bcf86cd799439011";
const teacherId = "507f1f77bcf86cd799439012";
const studentId = "507f1f77bcf86cd799439013";
const noLock = async <T>(_id: string, operation: () => Promise<T>) => operation();
after(() => { redis.disconnect(); });

test("Gemini requests structured exam drafts and reports provider errors separately from invalid output", async (context) => {
  const priorGroqKey = process.env.GROQ_API_KEY;
  delete process.env.GROQ_API_KEY;
  const priorKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "mock-gemini-key";
  context.after(() => {
    if (priorGroqKey === undefined) delete process.env.GROQ_API_KEY;
    else process.env.GROQ_API_KEY = priorGroqKey;
    if (priorKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = priorKey;
  });

  const question = {
    instructions: "Echo the value", language: "Python", starterCode: "def echo(value):\n    # Implement your solution\n    pass\n", evaluationVersion:"function-v1", functionSignature:{name:"echo",parameters:[{name:"value",type:"string"}],returnType:"string"}, 
    evaluation: "test-cases", examples: [], publicTests: [{ arguments: ["hello"], expectedOutput: "hello" }], hiddenTests: [],
  };
  let output = [question];
  let connectionFailed = false;
  let providerFailure: { status: number; code: string; reason?: string } | undefined;
  let failuresRemaining = 0;
  let attempts = 0;
  let receivedUrl = "";
  let receivedBody = "";
  context.mock.method(globalThis, "fetch", async (url: unknown, init?: RequestInit) => {
    attempts++;
    if (connectionFailed) throw new TypeError("Connection failed");
    receivedUrl = url instanceof Request ? url.url : String(url);
    receivedBody = url instanceof Request ? await url.text() : String(init?.body);
    if (providerFailure && failuresRemaining > 0) {
      failuresRemaining--;
      return Response.json({ error: { status: providerFailure.code, details: [{ reason: providerFailure.reason }], message: "Private provider message" } }, { status: providerFailure.status });
    }
    return Response.json({ candidates: [{ content: { role: "model", parts: [{ text: JSON.stringify({ questions: output }) }] }, finishReason: "STOP" }] });
  });

  const input = { prompt: "Basic input and output", language: "Python" as const, count: 1 };
  assert.deepEqual(await generateExamQuestions(input), [question]);
  const { generationConfig } = JSON.parse(receivedBody);
  assert.match(receivedUrl, /:generateContent$/);
  assert.equal(generationConfig.responseMimeType, "application/json");
  const questionsSchema = generationConfig.responseJsonSchema.properties.questions;
  assert.equal(questionsSchema.minItems, 1);
  assert.deepEqual(questionsSchema.items.properties.language.enum, ["Python"]);

  output = [{ ...question, publicTests: [] }];
  await assert.rejects(() => generateExamQuestions(input), { statusCode: 502, message: /invalid draft/ });
  providerFailure = { status: 400, code: "INVALID_ARGUMENT", reason: "API_KEY_INVALID" };
  failuresRemaining = 3;
  attempts = 0;
  await assert.rejects(() => generateExamQuestions(input), { statusCode: 503, message: /denied access/ });
  assert.equal(attempts, 1);
  providerFailure = { status: 400, code: "INVALID_ARGUMENT" };
  await assert.rejects(() => generateExamQuestions(input), { statusCode: 502, message: /rejected the draft request \(HTTP 400\)/ });
  providerFailure = { status: 503, code: "UNAVAILABLE" };
  output = [question];
  failuresRemaining = 1;
  attempts = 0;
  assert.deepEqual(await generateExamQuestions(input), [question]);
  assert.equal(attempts, 2);
  assert.match(receivedUrl, /gemini-3\.8-flash:generateContent$/);
  failuresRemaining = 3;
  attempts = 0;
  assert.deepEqual(await generateExamQuestions(input), [question]);
  assert.equal(attempts, 4);
  assert.match(receivedUrl, /gemini-3\.1-flash-lite:generateContent$/);
  failuresRemaining = 4;
  attempts = 0;
  await assert.rejects(() => generateExamQuestions(input), { statusCode: 503, message: /Both Gemini models are temporarily unavailable/ });
  assert.equal(attempts, 4);
  connectionFailed = true;
  await assert.rejects(() => generateExamQuestions(input), { statusCode: 503, message: /could not reach Gemini/ });
});

test("classroom chat persists messages, broadcasts them, and blocks disabled student messaging", async () => {
  let allowStudentMessages = true;
  let examPhase: "started" | undefined;
  const sent: unknown[] = [];
  const messageRepository = {
    sender: async () => ({ name: "Alex Morgan", avatarUrl: "https://example.com/alex.png" }),
    list: async () => [{ _id: "message-1", content: "history" }],
    create: async (message: unknown) => ({ toObject: () => message, ...message as object }),
  };
  const classrooms = {
    isValidObjectId: () => true,
    findById: async () => ({ ownerId: { toString: () => teacherId }, status: "active", allowStudentMessages, examPhase }),
    findParticipant: async (_classroomId: string, userId: string) => userId === studentId ? ({ status: "accepted" }) : null,
  };
  const publisher = { publishClassroomEvent: (_id: string, _event: string, message: unknown) => sent.push(message) };
  const service = new ClassroomMessageService(classrooms as never, messageRepository as never, publisher as never, noLock);

  assert.equal((await service.list(classId, studentId)).length, 1);
  const message = await service.send(classId, teacherId, "  Welcome  ");
  assert.equal((message as { content: string }).content, "Welcome");
  assert.equal(sent.length, 1);
  assert.equal((message as { senderName: string }).senderName, "Alex Morgan");
  assert.equal((message as { senderAvatar: string }).senderAvatar, "https://example.com/alex.png");
  allowStudentMessages = false;
  await assert.rejects(() => service.send(classId, studentId, "Hi"), /disabled/);
  await assert.rejects(() => service.list(classId, "unknown"), /access/);
  examPhase = "started";
  await assert.rejects(() => service.send(classId, teacherId, "Hi"), /closed for the exam/);
  await assert.rejects(() => service.list(classId, studentId), /closed for the exam/);
});

test("only the teacher can prepare and publish an exam, and students never receive hidden cases", async context => {
  const classroom: Partial<IClassroom> = { ownerId: teacherId as never, status: "active", mode: "teaching" };
  let mediaClosed = 0;
  let workspaceClosed = 0;
  const updates: unknown[] = [];
  let acceptedStudents=1;
  const generated: ExamDraft["questions"] = [{
    instructions: "Echo the value", language: "Python", starterCode: "def echo(value):\n    pass", examples: [], evaluationVersion:"function-v1", functionSignature:{name:"echo",parameters:[{name:"value",type:"string"}],returnType:"string"},
    publicTests: [{ arguments: ["hello"], expectedOutput: "hello" }],
    hiddenTests: [{ arguments: ["private"], expectedOutput: "private" }], evaluation: "test-cases",
  }];
  const repo = {
    countAcceptedStudents: async () => acceptedStudents,
    isValidObjectId: () => true,
    findById: async () => classroom,
    findWithExam: async () => classroom,
    findParticipant: async (_id: string, userId: string) => ({ status: userId === studentId ? "accepted" : "pending" }),
    prepareExam: async (_id: string, examDraft: ExamDraft) => {
      Object.assign(classroom, { examPhase: "preparing", examDraft });
      return { modifiedCount: 1 };
    },
    saveExam: async (_id: string, revision: string, draft: ExamDraft, startedAt?: Date) => {
      if (classroom.examDraft?.revision !== revision) return { modifiedCount: 0 };
      classroom.examDraft = draft;
      if (startedAt) Object.assign(classroom, { mode: "exam", examPhase: "started", examStartedAt: startedAt, examEndsAt: new Date(startedAt.getTime() + 60_000) });
      return { modifiedCount: 1 };
    },
    discardExam: async () => {
      delete classroom.examPhase;
      delete classroom.examDraft;
      return { modifiedCount: 1 };
    },
  };
  const service = new ClassroomExamService(repo as never, { close: async () => { mediaClosed++; } } as never, {
    closeClassroomWorkspace: () => { workspaceClosed++; },
    publishClassroomEvent: (_id: string, _event: string, payload: unknown) => updates.push(payload),
  } as never, noLock, async () => generated);
  context.mock.method((service as any).execution,"checkAvailability",async()=>{});

  await assert.rejects(() => service.prepare(classId, studentId), /Only the teacher/);
  await service.prepare(classId, teacherId);
  await service.prepare(classId, teacherId);
  assert.equal(mediaClosed, 0);
  assert.equal(workspaceClosed, 0);
  assert.equal(isClassroomInExam(classroom as IClassroom), false);
  assert.equal((await service.get(classId, studentId))?.phase, "preparing");
  assert.equal((await service.get(classId, studentId))?.exam, undefined);
  await assert.rejects(() => service.get(classId, "pending"), /access/);
  await service.discard(classId, teacherId, classroom.examDraft!.revision);
  assert.equal(await service.get(classId, studentId), null);
  assert.equal(classroom.mode, "teaching");

  await service.prepare(classId, teacherId);
  const draft = classroom.examDraft!;
  assert.equal(examStartSchema.safeParse(draft).success, false);
  const prompt = { prompt: "Beginner input/output", language: "Python" as const, count: 1 };
  await assert.rejects(() => service.generate(classId, studentId, prompt), /Only the teacher/);
  const suggestions = await service.generate(classId, teacherId, prompt);
  assert.deepEqual(classroom.examDraft?.questions, []);
  const reviewed = examStartSchema.parse({ ...draft, durationMinutes: 1, questions: suggestions });
  const saved = await service.save(classId, teacherId, reviewed);
  await assert.rejects(() => service.save(classId, teacherId, reviewed, true), /changed/);
  acceptedStudents=0;
  await assert.rejects(()=>service.save(classId,teacherId,saved,true),/accepted student/);
  acceptedStudents=1;
  await service.save(classId, teacherId, saved, true);
  assert.equal(isClassroomInExam(classroom as IClassroom), true);
  assert.equal(workspaceClosed, 1);
  const published = await service.get(classId, studentId);
  assert.equal(published?.phase, "started");
  assert.deepEqual(published?.exam?.questions, []);
  assert.doesNotMatch(JSON.stringify(published), /hiddenTests|private|revision/);
  assert.equal(ClassroomModel.schema.path("examDraft").options.select, false);
  assert.ok(updates.every((payload) => JSON.stringify(payload) === JSON.stringify({ classroomId: classId })));
  await assert.rejects(() => service.discard(classId, teacherId, classroom.examDraft!.revision), /in preparation/);
  classroom.examEndsAt = new Date(0);
  assert.equal((await service.get(classId, studentId))?.phase, "ended");
  assert.equal(classroom.mode, "exam");
});

test("classroom workspace socket rejects viewer updates and restores the document on reconnect", async () => {
  const doc = new Y.Doc();
  doc.getText("code").insert(0, "persisted classroom code");
  let acceptedUpdates = 0;
  let editable = false;
  let downgradeOnLock = false;
  const workspace = {
    canAccess: async () => true,
    canEdit: async () => editable,
    get: async () => ({ workspace: { language: "JavaScript", latestExecution: null }, permission: "viewer", classroomStatus: "active", allowStudentMessages: true }),
    getDocument: async () => ({ doc }),
  };
  const documents = {
    getAwarenessState: async () => new Uint8Array(),
    syncClassroomDocument: async () => ({ doc }),
    acceptClassroomUpdate: async () => { acceptedUpdates++; },
  };
  const listeners = new Map<string, (...args: any[]) => void>();
  const emitted: Array<{ event: string; payload: { state?: string } }> = [];
  const fakeSocket = {
    id: "socket-viewer", connected: true, rooms: new Set([`classroom:workspace:${classId}`]), data: { userId: studentId, classroomWorkspaceId: classId },
    on: (event: string, handler: (...args: never[]) => void) => listeners.set(event, handler),
    emit: (event: string, payload: { state?: string }) => emitted.push({ event, payload }),
    join: async () => undefined, leave: async () => undefined,
  };
  const lock = async <T>(_id: string, operation: () => Promise<T>) => {
    if (downgradeOnLock) editable = false;
    return operation();
  };
  const handler = new ClassroomWorkspaceEvents(workspace as never, documents as never, lock);
  handler.register(fakeSocket as never);
  let ack: { ok?: boolean; error?: string } | undefined;
  listeners.get("classroom:yjs:update")!({ classroomId: classId, update: "AQ==" }, ((result: { ok?: boolean; error?: string }) => { ack = result; }) as never);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ack?.ok, false);
  assert.match(ack?.error || "", /editing permission/);
  assert.equal(acceptedUpdates, 0);

  fakeSocket.data.classroomWorkspaceId = undefined;
  listeners.get("classroom:workspace:join")!({ classroomId: classId }, ((result: { ok?: boolean }) => { ack = result; }) as never);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(ack?.ok, true);
  const sync = emitted.find((item) => item.event === "classroom:yjs:sync")?.payload;
  assert.ok(sync?.state);
  const restored = new Y.Doc();
  Y.applyUpdate(restored, Uint8Array.from(Buffer.from(sync!.state!, "base64")));
  assert.equal(restored.getText("code").toString(), "persisted classroom code");
  restored.destroy();

  editable = true;
  downgradeOnLock = true;
  const result = await new Promise<{ ok: boolean; error?: string }>(resolve => {
    listeners.get("classroom:yjs:update")!({ classroomId: classId, update: Buffer.from(Y.encodeStateAsUpdate(doc)).toString("base64") }, resolve);
  });
  assert.equal(result.ok, false);
  assert.match(result.error || "", /editing permission/);
  assert.equal(acceptedUpdates, 0);
  doc.destroy();
});

test("shared execution refuses non-teachers before contacting Piston", async () => {
  let pistonCalled = false;
  const classroom = { ownerId: { toString: () => teacherId }, status: "active" };
  const service = new ClassroomExecutionService(
    { findById: async () => classroom } as never,
    {} as never,
    {} as never,
    { execute: async () => { pistonCalled = true; return { data: {} }; } } as never,
    {} as never,
  );
  await assert.rejects(() => service.execute(classId, studentId), /Only the teacher/);
  assert.equal(pistonCalled, false);
});

test("practice workspaces are private, per-student documents initialized in classroom language", async () => {
  const documents: string[] = [];
  const classrooms = {
    isValidObjectId: () => true,
    findById: async () => ({ ownerId: { toString: () => teacherId }, language: "Python", status: "active" }),
  };
  const workspaces = {
    getParticipant: async (_id: string, userId: string) => userId === studentId ? ({ status: "accepted" }) : null,
    getPractice: async () => null,
    ensurePractice: async (_classroomId: string, userId: string, language: string, documentId: string) => {
      documents.push(documentId);
      return { id: `workspace-${userId}`, language, documentId, latestExecution: null };
    },
  };
  const manager = {
    initializeClassroomTeachingDocument: async (documentId: string, language: string) => { assert.equal(language, "python"); documents.push(documentId); },
    getClassroomTeachingDocument: async (documentId: string) => {
      const doc = new Y.Doc(); doc.getText("code").insert(0, "print('Hello, World!')");
      return { doc, language: "python" };
    },
  };
  const service = new ClassroomWorkspaceService(classrooms as never, workspaces as never, manager as never, {} as never);
  await assert.rejects(() => service.getPractice(classId, teacherId), /private to students/);
  await assert.rejects(() => service.getPractice(classId, "507f1f77bcf86cd799439014"), /access/);
  const state = await service.getPractice(classId, studentId);
  assert.equal(state.code, "print('Hello, World!')");
  assert.equal(state.workspace.documentId, classroomPracticeDocumentId(classId, studentId));
  assert.ok(!documents.includes(classroomPracticeDocumentId(classId, teacherId)));
  assert.equal(documents[0], classroomPracticeDocumentId(classId, studentId));
});

test("shared execution uses current Yjs code and broadcasts the persisted result", async () => {
  const originalSet = redis.set; const originalIncr = redis.incr; const originalExpire = redis.expire; const originalEval = redis.eval;
  const codes: string[] = []; const broadcasts: unknown[] = [];
  redis.set = (async () => "OK") as typeof redis.set;
  redis.incr = (async () => 1) as typeof redis.incr;
  redis.expire = (async () => 1) as typeof redis.expire;
  redis.eval = (async () => 1) as typeof redis.eval;
  try {
    const service = new ClassroomExecutionService(
      { findById: async () => ({ ownerId: { toString: () => teacherId }, status: "active" }) } as never,
      { getByClassroom: async () => ({ id: "workspace-1", language: "JavaScript" }), updateExecution: async () => undefined, updateExecutionIfCurrent: async (_id: string, _executionId: string, result: unknown) => result } as never,
      { getDocument: async () => { const doc = new Y.Doc(); doc.getText("code").insert(0, "console.log('server source')"); codes.push(doc.getText("code").toString()); return { doc }; } } as never,
      { execute: async (payload: { files: { content: string }[] }) => { codes.push(payload.files[0].content); return { data: { run: { code: 0, stdout: "server source\n", stderr: "" } } }; } } as never,
      { publishClassroomEvent: (_id: string, _event: string, payload: unknown) => broadcasts.push(payload) } as never,
    );
    const result = await service.execute(classId, teacherId);
    assert.equal(codes[0], codes[1]);
    assert.equal((result as { stdout: string }).stdout, "server source\n");
    assert.equal(broadcasts.length, 2);
  } finally {
    redis.set = originalSet; redis.incr = originalIncr; redis.expire = originalExpire; redis.eval = originalEval;
  }
});

test("MongoDB lean BSON snapshots and updates restore insertions and deletions", () => {
  const source = new Y.Doc();
  source.getText("code").insert(0, "original code");
  const snapshot = new Binary(Buffer.from(Y.encodeStateAsUpdate(source)));
  let update: Uint8Array | undefined;
  source.on("update", (bytes: Uint8Array) => { update = bytes; });
  source.getText("code").delete(0, 9);
  const restored = new Y.Doc();
  Y.applyUpdate(restored, persistedYjsBytes(snapshot));
  Y.applyUpdate(restored, persistedYjsBytes(new Binary(Buffer.from(update!))));
  assert.equal(restored.getText("code").toString(), source.getText("code").toString());
  assert.ok(persistedYjsBytes(Buffer.from([1, 2])).length === 2);
  source.destroy(); restored.destroy();
});


test("Redis classroom relay targets workspace subscribers with base64 Yjs updates", async () => {
  const doc = new Y.Doc();
  const source = new Y.Doc();
  source.getText("code").insert(0, "shared edit");
  const update = Y.encodeStateAsUpdate(source);
  const events: Array<{ room: string; event: string; payload: any }> = [];
  const manager = new CollaborationDocumentManager({} as never);
  manager.getClassroomTeachingDocument = async () => ({ doc, awareness: {} as never, language: "javascript" });
  const internal = manager as unknown as { io: unknown; applyRelayedUpdate(id: string, bytes: Uint8Array): Promise<void> };
  internal.io = { local: { to: (room: string) => ({ emit: (event: string, payload: unknown) => events.push({ room, event, payload }) }) } };
  await internal.applyRelayedUpdate(`classroom-workspace:${classId}:teaching`, update);
  assert.equal(events[0].room, `classroom:workspace:${classId}`);
  assert.equal(typeof events[0].payload.update, "string");
  const client = new Y.Doc();
  Y.applyUpdate(client, Buffer.from(events[0].payload.update, "base64"));
  assert.equal(client.getText("code").toString(), "shared edit");
  client.destroy(); doc.destroy(); source.destroy();
});


const livekitKey = "classroom-key";
const livekitSecret = "classroom-test-secret-minimum-32-characters";
const livekitUrl = "wss://codie-test.livekit.cloud";
const livekitEnv = { LIVEKIT_URL: livekitUrl, LIVEKIT_API_KEY: livekitKey, LIVEKIT_API_SECRET: livekitSecret };

function readMediaToken(token: string) {
  return jwt.verify(token, livekitSecret, { issuer: livekitKey }) as jwt.JwtPayload;
}

function mediaFixture({ roomMissingOnFirstRemoval = false } = {}) {
  let status = "active";
  let participantStatus = "accepted";
  let canPublishMedia = false;
  let mediaPermissions: ClassroomMediaPermissions | undefined = { microphone: false, camera: false, screenShare: false };
  let mediaParticipants = [
    { state: "ACTIVE", sid: "PA_teacher", identity: teacherId, name: "Teacher" },
    { state: "JOINING", sid: "PA_student", identity: studentId, name: "Student" },
  ];
  const calls: Array<{ method: string; payload: Record<string, unknown>; grant: unknown }> = [];
  const api = LiveKitMediaService.fromEnv(livekitEnv, async (url, options) => {
    assert.equal(new URL(String(url)).origin, "https://codie-test.livekit.cloud");
    const token = new Headers(options?.headers).get("authorization")?.slice(7) || "";
    const claims = jwt.verify(token, livekitSecret, { issuer: livekitKey }) as jwt.JwtPayload;
    const method = new URL(String(url)).pathname.split("/").at(-1)!;
    calls.push({ method, payload: JSON.parse(String(options?.body)), grant: claims.video });
    if (method === "RemoveParticipant" && roomMissingOnFirstRemoval) {
      roomMissingOnFirstRemoval = false;
      return Response.json({ code: "not_found", msg: "room not found" }, { status: 404 });
    }
    return Response.json(method === "ListParticipants" ? { participants: mediaParticipants } : {});
  });
  const repo = {
    isValidObjectId: (id: string) => /^[0-9a-f]{24}$/.test(id),
    findById: async (id: string) => id === classId ? { ownerId: teacherId, status } : null,
    findParticipant: async (_id: string, userId: string) => userId === studentId ? { status: participantStatus, canPublishMedia, mediaPermissions } : null,
  };
  const media = new ClassroomMediaService(repo as never, api, async (_id, task) => task());
  return {
    media, calls,
    setMediaParticipants: (participants: typeof mediaParticipants) => { mediaParticipants = participants; },
    end: () => { status = "ended"; },
    remove: () => { participantStatus = "removed"; },
    publish: (allowed: boolean) => { canPublishMedia = allowed; mediaPermissions = {microphone: allowed, camera: allowed, screenShare: allowed}; },
    permissions: (value?: ClassroomMediaPermissions) => { mediaPermissions = value; },
  };
}

test("SFU session credentials are room scoped and enforce publisher and subscriber roles", async () => {
  const { media, calls } = mediaFixture();
  await assert.rejects(() => media.join(classId, "507f1f77bcf86cd799439099", "Outsider"), /access denied/);
  assert.equal(calls.length, 0);
  const listeners = new Map<string, (data: object, ack: (result: any) => void) => void>();
  new ClassroomMediaEvents(media, {} as never).register({ data: { userId: studentId, userName: "Student" },
    on: (event: string, handler: (data: object, ack: (result: any) => void) => void) => listeners.set(event, handler),
  } as never);
  const student = await new Promise<any>((resolve) => listeners.get("classroom:media:join")!({
    classroomId: classId, userId: teacherId, canPublish: true, canSubscribe: false,
  }, resolve));
  assert.equal(student.ok, true);
  assert.equal(student.url, livekitUrl);
  assert.deepEqual(calls[0], {
    method: "CreateRoom", payload: { name: classroomMediaRoom(classId), maxParticipants: 8 }, grant: { roomCreate: true },
  });
  const studentClaims = readMediaToken(student.token);
  assert.equal(studentClaims.sub, studentId);
  assert.equal(studentClaims.video.room, classroomMediaRoom(classId));
  assert.equal(studentClaims.video.roomCreate, undefined);
  assert.equal(studentClaims.video.canPublish, false);
  assert.equal(studentClaims.video.canSubscribe, true);
  assert.equal(studentClaims.video.canPublishData, false);
  assert.equal(studentClaims.exp! - studentClaims.nbf!, 60);
  assert.equal(listeners.has("classroom:media:offer"), false);
  assert.equal(classroomMediaRoom(classId.toUpperCase()), classroomMediaRoom(classId));
  const teacher = await media.join(classId, teacherId, "Teacher");
  assert.deepEqual(readMediaToken(teacher.token).video.canPublishSources,
    ["camera", "microphone", "screen_share", "screen_share_audio"]);
  assert.deepEqual(await media.status(classId, studentId), [{ sid: "PA_teacher", userId: teacherId, userName: "Teacher" }]);
});

test("Cloud moderation revokes cached publisher tokens and gates fresh classroom credentials", async () => {
  const fixture = mediaFixture();
  const { media, calls } = fixture;
  await media.setPublishing(classId, studentId, true);
  assert.deepEqual(calls[0].payload, {
    room: classroomMediaRoom(classId), identity: studentId,
    permission: { canPublish: true, canSubscribe: true, canPublishData: false, canUpdateMetadata: false, canPublishSources: [1, 2, 3, 4] },
  });
  fixture.publish(true);
  const old = await media.join(classId, studentId, "Student");
  await media.setPublishing(classId, studentId, false);
  fixture.publish(false);
  assert.equal(calls.at(-1)?.method, "RemoveParticipant");
  assert.ok(Number(calls.at(-1)?.payload.revoke_token_ts) > readMediaToken(old.token).nbf!);

  const current = await media.join(classId, studentId, "Student");
  assert.equal(readMediaToken(current.token).video.canPublish, false);
  assert.equal(readMediaToken(current.token).video.canSubscribe, true);
  await media.remove(classId, studentId);
  fixture.remove();
  assert.equal(calls.at(-1)?.method, "RemoveParticipant");
  assert.ok(Number(calls.at(-1)?.payload.revoke_token_ts) > readMediaToken(current.token).nbf!);
  await assert.rejects(() => media.join(classId, studentId, "Student"), /access denied/);

  await media.join(classId, teacherId, "Teacher");
  await media.close(classId);
  fixture.end();
  assert.equal(calls.at(-1)?.method, "DeleteRoom");
  await assert.rejects(() => media.join(classId, teacherId, "Teacher"), /has ended/);
  assert.deepEqual(await media.status(classId, teacherId), []);
});

test("Cloud revocation retries when the room closed while the issued token may still be valid", async () => {
  const { media, calls } = mediaFixture({ roomMissingOnFirstRemoval: true });
  await media.remove(classId, studentId);
  assert.deepEqual(calls.map(({ method }) => method), ["RemoveParticipant", "CreateRoom", "RemoveParticipant"]);
  assert.equal(calls.at(-1)?.payload.identity, studentId);
  assert.equal(calls.at(-1)?.payload.room, classroomMediaRoom(classId));
});

test("Cloud configuration requires the secure project origin and keeps media optional", () => {
  assert.equal(LiveKitMediaService.fromEnv({}).enabled, false);
  assert.throws(() => LiveKitMediaService.fromEnv({ LIVEKIT_URL: livekitUrl }), /Set LIVEKIT_URL/);
  assert.throws(() => LiveKitMediaService.fromEnv({ ...livekitEnv, LIVEKIT_URL: "ws://localhost:7880" }), /Cloud wss/);
  assert.throws(() => LiveKitMediaService.fromEnv({ ...livekitEnv, LIVEKIT_URL: livekitUrl + "/path" }), /Cloud wss/);
});

test("signed SFU join events reconcile a connection concurrent with removal", async () => {
  const fixture = mediaFixture();
  const event = Buffer.from(JSON.stringify({
    event: "participant_joined", room: { name: classroomMediaRoom(classId) },
    participant: { identity: studentId, permission: { canPublish: true } },
  }));
  const token = jwt.sign({ sha256: createHash("sha256").update(event).digest("base64") }, livekitSecret, {
    issuer: livekitKey, expiresIn: 60,
  });
  await assert.rejects(() => fixture.media.handleWebhook(token, Buffer.concat([event, Buffer.from(" ")])), /Invalid LiveKit event/);
  assert.equal((await fixture.media.handleWebhook(token, event))?.classroomId, classId);
  assert.equal(fixture.calls.at(-2)?.method, "UpdateParticipant");
  fixture.remove();
  await fixture.media.handleWebhook(token, event);
  assert.equal(fixture.calls.at(-2)?.method, "RemoveParticipant");
  const endedClass = mediaFixture();
  endedClass.end();
  await endedClass.media.handleWebhook(token, event);
  assert.equal(endedClass.calls.at(-2)?.method, "DeleteRoom");
});
test("project LiveKit admission and huddle controls stay registered alongside classroom media", () => {
  const id = "507f1f77bcf86cd799439066";
  const listeners = new Map<string, (data: any) => void>();
  const signals: Array<{ room: string; event: string; data: unknown }> = [];
  const to = (room: string) => ({
    emit: (event: string, data: unknown) => signals.push({ room, event, data }),
  });
  const socket = {
    id: "personal-project-socket",
    data: { userId: teacherId, huddleProjectId: id },
    rooms: new Set([id]),
    on: (event: string, handler: (data: any) => void) => listeners.set(event, handler),
    join: () => undefined,
    to,
  };
  new WebRTCEvents({ to } as never).register(socket as never);
  new ClassroomMediaEvents(mediaFixture().media, {} as never).register(socket as never);
  const data = { projectId: id, userId: teacherId, isVideoOn: true };
  listeners.get("webrtc:video-state")!(data);
  assert.deepEqual(signals, [{ room: id, event: "webrtc:video-state", data: { ...data, userName: undefined, isSpeaking: false } }]);
  assert.ok(listeners.has("project:media:join"));
  assert.equal(listeners.has("webrtc:offer"), false);
  assert.ok(listeners.has("classroom:media:join"));
});

test("room creation reports provider and network failures without exposing the upstream response", async () => {
  const permissions = {
    canPublish: true, canSubscribe: true, canPublishSources: [],
    canPublishData: false as const, canUpdateOwnMetadata: false as const,
  };
  for (const [status, message] of [[401, /API key, and secret/], [429, /request or usage limit/]] as const) {
    const media = LiveKitMediaService.fromEnv(livekitEnv, async () => new Response("upstream details", { status }));
    await assert.rejects(() => media.createSession(classroomMediaRoom(classId), teacherId, "Teacher", permissions), message);
  }
  const unreachable = LiveKitMediaService.fromEnv(livekitEnv, async () => {
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "EACCES" } });
  });
  await assert.rejects(() => unreachable.createSession(classroomMediaRoom(classId), teacherId, "Teacher", permissions), /backend could not reach LiveKit Cloud/);
});

test("call activity broadcasts verified LiveKit joins and departures without a webhook", async () => {
  const { media, calls, setMediaParticipants, remove } = mediaFixture();
  type Activity = { classroomId: string; sid: string; joined: boolean };
  type Snapshot = { classroomId: string; participants: { userId: string }[] };
  const snapshots: Snapshot[] = [];
  const listeners = new Map<string, (event: Activity) => Promise<void>>();
  const handler = new ClassroomMediaEvents(media, {
    publishClassroomEvent: (id: string, event: string, snapshot: Snapshot) => {
      assert.equal(id, classId);
      assert.equal(event, "classroom:media:activity");
      snapshots.push(snapshot);
    },
  } as never);
  const socket = {
    data: { userId: studentId },
    on: (name: string, handler: (event: Activity) => Promise<void>) => listeners.set(name, handler),
  } as never;
  handler.register(socket);

  const announce = listeners.get("classroom:media:changed")!;
  const activity = { classroomId: classId, sid: "PA_student", joined: true };
  const first = announce(activity);
  setTimeout(() => setMediaParticipants([
    { sid: "PA_student", identity: studentId, name: "Student", state: "ACTIVE" },
  ]), 25);
  await first;
  assert.deepEqual(snapshots.map((snapshot) => snapshot.participants.map((member) => member.userId)), [[studentId]]);
  assert.equal(calls.filter(({ method }) => method === "ListParticipants").length, 2);

  setMediaParticipants([]);
  await announce({ ...activity, joined: false });
  assert.deepEqual(snapshots.at(-1), { classroomId: classId, participants: [] });
  setMediaParticipants([{ sid: "PA_student", identity: studentId, name: "Student", state: "ACTIVE" }]);
  await announce(activity);
  setMediaParticipants([]);
  await handler.onDisconnect(socket);
  assert.deepEqual(snapshots.at(-1), { classroomId: classId, participants: [] });

  remove();
  await announce(activity);
  assert.equal(snapshots.length, 4);
});

test("exam reconnect returns private answers only with both tracks, while final answers remain locked", async context => {
  let sharing=true;
  const question={language:'Python',instructions:'Echo',starterCode:'',examples:[],publicTests:[],hiddenTests:[{input:'secret'}],evaluation:'manual'};
  const attempt={answers:new Map([['0','def echo(v): return v']]),revision:1,initialized:true,evaluations:new Map(),submittedAt:null as Date|null};
  const service=new ExamWorkspaceService({} as never,{} as never,noLock);
  context.mock.method(service,'access',async()=>({status:'active',examDraft:{questions:[question]}}) as never);
  context.mock.method(service,'tracks',async()=>({camera:sharing,screen:sharing}));
  context.mock.method(ExamAttempt,'findOne',async()=>attempt);
  context.mock.method(ExamAttempt,'findOneAndUpdate',async()=>attempt.submittedAt?null:{revision:2});
  sharing=false;assert.equal((await service.state(classId,studentId)).questions,undefined);
  await assert.rejects(()=>service.answer(classId,studentId,0,'edit',1),/sharing/);
  sharing=true;const restored=await service.state(classId,studentId);assert.match(restored.answers![0],/echo/);assert.doesNotMatch(JSON.stringify(restored),/secret|hiddenTests/);
  attempt.submittedAt=new Date();await assert.rejects(()=>service.answer(classId,studentId,0,'edit',1),/finished/);
});

test("disabled background jobs create no exam worker or reconciliation timer", async()=>{
  const previous=process.env.RUN_BACKGROUND_JOBS;process.env.RUN_BACKGROUND_JOBS='false';
  try {const service=new ExamWorkspaceService({} as never,{} as never,noLock);await service.startWorker();assert.equal((service as any).worker,undefined);assert.equal((service as any).recoveryTimer,undefined);}finally{if(previous===undefined)delete process.env.RUN_BACKGROUND_JOBS;else process.env.RUN_BACKGROUND_JOBS=previous;}
});

test("deadline reconciliation freezes eligible students and finalizes the classroom", async context=>{
  const deadline=new Date(Date.now()-1000),classroom={examPhase:'started',status:'active',examEndsAt:deadline,examDraft:{questions:[]}};
  context.mock.method(ClassroomModel,'findById',()=>({select:async()=>classroom}));
  const participants=(await import('../models/ClassroomParticipantModel')).default;
  context.mock.method(participants,'find',()=>({distinct:async()=>[studentId]}));
  let created=false,submitted=false,ended=false;
  context.mock.method(ExamAttempt,'bulkWrite',async()=>{created=true;return {};});
  context.mock.method(ExamAttempt,'updateMany',async(_query:unknown,update:{$set:{submittedAt:Date}})=>{assert.equal(update.$set.submittedAt,deadline);submitted=true;return {};});
  context.mock.method(ClassroomModel,'updateOne',async()=>{ended=true;return {modifiedCount:1};});
  context.mock.method(ExamAttempt,'find',async()=>[]);
  await new ExamWorkspaceService({} as never,{} as never,noLock).reconcile(classId);assert.ok(created&&submitted&&ended);
});

test("exam monitoring sockets authorize selection, stream unsaved code only to teachers and switch subscriptions", async context => {
  const {Server}=await import("socket.io");
  const {io:client}=await import("socket.io-client");
  const {createServer}=await import("node:http");
  const {ExamMonitorEvents}=await import("../sockets/events/ExamMonitorEvents");
  const http=createServer();
  const io=new Server(http);
  const storage=new Map<string,{current:unknown;codes:Record<string,string>}>();
  const live={
    update:async(_id:string,user:string,update:{index:number;code:string})=>{
      const previous=storage.get(user);
      storage.set(user,{current:update,codes:{...previous?.codes,[update.index]:update.code}});
    },
    get:async(_id:string,user:string)=>storage.get(user) || {current:null,codes:{}},
  };
  const service=new ExamWorkspaceService({} as never,{} as never,noLock,undefined,live as never);
  let mediaAvailable = true;
  context.mock.method(service,"tracks",async()=>({camera:mediaAvailable,screen:mediaAvailable}));
  context.mock.method(service,"access",async(_id:string,actor:string,teacher=false)=>{
    if(teacher ? actor!==teacherId : actor===teacherId) throw new Error("Exam access denied");
    return {status:"active",examDraft:{questions:[{}]}} as never;
  });
  context.mock.method(ExamAttempt,"findOne",async()=>({evaluations:new Map()}));
  const events=new ExamMonitorEvents(service);
  io.on("connection",socket=>{socket.data.userId=socket.handshake.auth.userId;events.register(socket);});
  await new Promise<void>(resolve=>http.listen(0,"127.0.0.1",resolve));
  const address=http.address() as {port:number};
  const teacher=client("http://127.0.0.1:"+address.port,{auth:{userId:teacherId}});
  const student=client("http://127.0.0.1:"+address.port,{auth:{userId:studentId}});
  context.after(async()=>{teacher.disconnect();student.disconnect();await io.close();});
  await Promise.all([teacher,student].map(socket=>new Promise<void>(resolve=>socket.on("connect",resolve))));
  const emit=(socket:typeof teacher,event:string,payload:unknown)=>new Promise<any>(resolve=>socket.emit(event,payload,resolve));
  assert.equal((await emit(student,"exam:monitor:select",{classroomId:classId,userId:studentId})).ok,false);
  assert.equal((await emit(teacher,"exam:monitor:select",{classroomId:classId,userId:studentId})).ok,true);
  const received=new Promise<any>(resolve=>teacher.once("exam:live",resolve));
  const update={classroomId:classId,index:0,code:"unsaved live code",userId:teacherId};
  assert.equal((await emit(student,"exam:live",update)).ok,true);
  assert.equal((await received).userId,studentId);
  assert.equal(storage.get(studentId)?.codes["0"],"unsaved live code");
  mediaAvailable = false;
  assert.equal((await emit(student,"exam:live",{...update,code:"restricted edit"})).ok,false);
  assert.equal(storage.get(studentId)?.codes["0"],"unsaved live code");
  mediaAvailable = true;
  await emit(teacher,"exam:monitor:select",{classroomId:classId,userId:"507f1f77bcf86cd799439014"});
  let leaked=false;teacher.once("exam:live",()=>{leaked=true;});
  await new Promise(resolve=>setTimeout(resolve,180));
  await emit(student,"exam:live",{...update,code:"changed"});
  await new Promise(resolve=>setTimeout(resolve,40));
  assert.equal(leaked,false);
  const restored=await emit(teacher,"exam:monitor:select",{classroomId:classId,userId:studentId});
  assert.equal(restored.state.codes["0"],"changed");
  teacher.emit("exam:monitor:leave");
  await new Promise(resolve=>setTimeout(resolve,20));
  assert.equal(io.sockets.adapter.rooms.has("exam:monitor:"+classId+":"+studentId),false);
});


test("student media defaults to all devices, including memberships from before individual controls", async () => {
  const fixture = mediaFixture();
  fixture.permissions(undefined);
  const session = await fixture.media.join(classId, studentId, 'Student');
  assert.deepEqual(readMediaToken(session.token).video.canPublishSources, ['camera', 'microphone', 'screen_share', 'screen_share_audio']);
  assert.deepEqual(classroomMediaPermissions(), {microphone:true,camera:true,screenShare:true});
});

test("each device block survives reconnect and leaves other sources and subscriptions available", async () => {
  const fixture = mediaFixture();
  for (const [source, expected] of [
    ['microphone', ['camera','screen_share','screen_share_audio']],
    ['camera', ['microphone','screen_share','screen_share_audio']],
    ['screenShare', ['camera','microphone']],
  ] as const) {
    const permissions = {...classroomMediaPermissions(), [source]:false};
    fixture.permissions(permissions);
    await fixture.media.setPermissions(classId, studentId, permissions);
    assert.equal(fixture.calls.at(-1)?.method, 'UpdateParticipant');
    const claims = readMediaToken((await fixture.media.join(classId, studentId, 'Student')).token);
    assert.equal(claims.video.canPublish, true);
    assert.equal(claims.video.canSubscribe, true);
    assert.deepEqual(claims.video.canPublishSources, expected);
    // A cached full-publisher token is reconciled even though canPublish is still true.
    const body = Buffer.from(JSON.stringify({event:'participant_joined',room:{name:classroomMediaRoom(classId)},participant:{identity:studentId,permission:{canPublish:true}}}));
    const token = jwt.sign({sha256:createHash('sha256').update(body).digest('base64')},livekitSecret,{issuer:livekitKey,expiresIn:60});
    await fixture.media.handleWebhook(token,body);
    assert.equal(fixture.calls.at(-2)?.method,'UpdateParticipant');
    assert.deepEqual((fixture.calls.at(-2)?.payload.permission as any).canPublishSources, expected.map(source => ({camera:1,microphone:2,screen_share:3,screen_share_audio:4})[source]));
  }
  fixture.permissions({microphone:false,camera:false,screenShare:false});
  const claims=readMediaToken((await fixture.media.join(classId,studentId,'Student')).token);
  assert.equal(claims.video.canPublish,false);assert.equal(claims.video.canSubscribe,true);
});

test("teacher moderation persists and broadcasts only the selected control, and rejects students or exam changes", async () => {
  let permissions=classroomMediaPermissions();
  let phase: 'preparing' | 'started' | undefined;
  const events: any[]=[];const updates: ClassroomMediaPermissions[]=[];
  const service=new ClassroomWorkspaceService({findById:async()=>({ownerId:teacherId,status:'active',examPhase:phase})} as never, {
    getParticipant:async()=>({role:'student',mediaPermissions:permissions}),
    setMediaPermission:async(_id:string,_user:string,value:ClassroomMediaPermissions)=>{permissions=value;return {mediaPermissions:value};},
  } as never,{} as never,{
    publishClassroomEvent:(_id:string,_event:string,payload:unknown)=>events.push(payload),
    publishUserEvent:()=>undefined,
  } as never,{setPermissions:async(_id:string,_user:string,value:ClassroomMediaPermissions)=>updates.push(value)} as never,noLock);
  await assert.rejects(()=>service.setMediaPermission(classId,studentId,studentId,'camera',false),/Only the teacher/);
  assert.equal(updates.length,0);
  await service.setMediaPermission(classId,teacherId,studentId,'microphone',false);
  assert.deepEqual(permissions,{microphone:false,camera:true,screenShare:true});
  assert.deepEqual(events.at(-1).mediaPermissions,permissions);
  await service.setMediaPermission(classId,teacherId,studentId,'camera',false);
  assert.deepEqual(permissions,{microphone:false,camera:false,screenShare:true});
  await service.setMediaPermission(classId,teacherId,studentId,'microphone',true);
  assert.deepEqual(permissions,{microphone:true,camera:false,screenShare:true});
  phase='started';
  await assert.rejects(()=>service.setMediaPermission(classId,teacherId,studentId,'screenShare',false),/locked for the exam/);
  assert.equal(updates.length,3);
});

test("classroom update waits for storage and retries without duplicating the durable batch", async context => {
  const doc = new Y.Doc();
  const draft = new Y.Doc();
  draft.getText("code").insert(0, "saved once");
  const update = Y.encodeStateAsUpdate(draft);
  const manager = new CollaborationDocumentManager({} as never);
  context.mock.method(manager, "getClassroomTeachingDocument", async () => ({ doc }));
  let fail = true;
  const stored = new Set<string>();
  context.mock.method(CollaborationUpdateModel, "updateOne", async (filter: { updateId: string }) => {
    if (fail) throw new Error("Storage unavailable");
    assert.equal(doc.getText("code").toString(), stored.size ? "saved once" : "");
    stored.add(filter.updateId);
  });
  const publish = context.mock.method(redis, "publish", async () => 1);
  try {
    await assert.rejects(manager.acceptClassroomUpdate(classId, update), /Storage unavailable/);
    assert.equal(doc.getText("code").toString(), "");
    assert.equal(publish.mock.callCount(), 0);
    fail = false;
    await manager.acceptClassroomUpdate(classId, update);
    await manager.acceptClassroomUpdate(classId, update);
    assert.equal(doc.getText("code").toString(), "saved once");
    assert.equal(stored.size, 1);
  } finally { draft.destroy(); doc.destroy(); }
});

test("classroom subscription checks membership inside the lifecycle lock and cleans up failed joins", async () => {
  const handlers = new Map<string, (...args: any[]) => void>();
  const rooms = new Set<string>();
  const presence = new Set<string>();
  let removed = true;
  let insideLock = false;
  const lock = async <T>(_id: string, operation: () => Promise<T>) => {
    insideLock = true;
    try { return await operation(); } finally { insideLock = false; }
  };
  const socket = {
    connected: true, id: "student-socket", data: { userId: studentId },
    on: (name: string, handler: (...args: any[]) => void) => handlers.set(name, handler),
    join: (room: string) => rooms.add(room), leave: (room: string) => rooms.delete(room),
  };
  new ClassroomEvents({
    canAccess: async () => { assert.ok(insideLock); return !removed; },
    get: async () => { throw new Error("State read failed after join"); },
  } as never, {} as never, {} as never, {
    isOnline: async () => false,
    add: async (_id: string, socketId: string) => presence.add(socketId),
    remove: async (_id: string, socketId: string) => Number(presence.delete(socketId)),
  } as never, lock).register(socket as never);

  const subscribe = () => new Promise<{ ok: boolean }>(resolve =>
    handlers.get("classroom:subscribe")!({ classroomId: classId }, resolve));
  assert.equal((await subscribe()).ok, false);
  assert.equal(rooms.size, 0);
  assert.equal(presence.size, 0);
  removed = false;
  assert.equal((await subscribe()).ok, false);
  assert.equal(rooms.size, 0);
  assert.equal(presence.size, 0);
});
