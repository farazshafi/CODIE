import { ResourceEvent, MediaSession } from '../models/ResourceEventModel';
import { IUser } from '../models/UserModel';
import { HttpError } from '../utils/HttpError';
import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { authenticate } from '../middlewares/authenticate';
import { protect } from '../middlewares/protectMiddleware';
import { isAdmin } from '../middlewares/isAdminMiddleware';
import User from '../models/UserModel';
import Project from '../models/ProjectModel';
import Room from '../models/RoomModel';
import Discover, { IDiscover } from '../models/DiscoverModel';
import Classroom from '../models/ClassroomModel';
import Participant from '../models/ClassroomParticipantModel';
import Payment from '../models/PaymentModel';
import { ExamAttempt } from '../models/ExamAttempt';
import { ExamSubmission } from '../models/ExamSubmission';
import { UsageModel } from '../models/UsageModel';
import { entitlements } from '../services/EntitlementService';
import redis from '../config/redis';
import { PistonExecutionService } from '../services/PistonExecutionService';
import { LiveKitMediaService } from '../services/LiveKitMediaService';
import { Queue } from 'bullmq';
const Users = User as mongoose.Model<IUser>;
const Discoveries = Discover as mongoose.Model<IDiscover>;
const router = Router();
router.use(authenticate, protect);
const handler = (fn: (req: any) => Promise<unknown>) => async (req: any, res: any, next: any) => { try {
    res.set('Cache-Control', 'no-store').json({ data: await fn(req) });
}
catch (e) {
    next(e);
} };
function range(req: any) { const q = z.object({ from: z.string().date().optional(), to: z.string().date().optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query); const from = q.from ? new Date(q.from) : new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1)); const to = q.to ? new Date(q.to + 'T23:59:59.999Z') : new Date(); if (from > to)
    throw new HttpError(400, 'Start date must precede end date'); return { createdAt: { $gte: from, $lte: to }, page: q.page }; }
async function trend(model: any, match: any, value: any = 1) { return model.aggregate([{ $match: match }, { $group: { _id: { $dateToString: { date: '$createdAt', format: '%Y-%m' } }, value: { $sum: value } } }, { $sort: { _id: 1 } }]); }
router.get('/profile', handler(async (req) => { const id = req.user.id, oid = new mongoose.Types.ObjectId(id); const { plan, sub } = await entitlements.current(id); const [user, projects, hosted, attended, exams, usage, graph, hostedGraph, examGraph] = await Promise.all([Users.findById(id).select('name email bio avatarUrl github portfolio isPublic').lean(), Project.countDocuments({ userId: oid }), Classroom.countDocuments({ ownerId: oid }), Participant.countDocuments({ userId: oid, role: 'student', lastSeenAt:{$exists:true} }), ExamAttempt.countDocuments({ userId: id, submittedAt: { $exists: true } }), entitlements.usage(id), trend(Project, { userId: oid }), trend(Classroom, { ownerId: oid }), trend(ExamAttempt, { userId: id, submittedAt: { $exists: true } })]); return { user, plan, subscription: sub, usage, stats: { projects, hosted, attended, exams }, graph, hostedGraph, examGraph }; }));
router.patch('/profile', handler(async (req) => { const body = z.object({ name: z.string().trim().min(1).max(100), bio: z.string().max(1000).default(''), github: z.union([z.string().url().refine(v => /^https?:/.test(v)), z.literal('')]), portfolio: z.union([z.string().url().refine(v => /^https?:/.test(v)), z.literal('')]), isPublic: z.boolean() }).strict().parse(req.body); return Users.findByIdAndUpdate(req.user.id, { $set: body }, { new: true, runValidators: true }).select('name email bio avatarUrl github portfolio isPublic'); }));

const objectIdParam = z.string().regex(/^[a-f0-9]{24}$/i);

async function getSnippetContributorIds(snippetId: string) {
    const snippet = await Discoveries.findById(snippetId).select('projectId')
        .populate<{ projectId: { _id: mongoose.Types.ObjectId } | null }>('projectId', '_id').lean();
    if (!snippet?.projectId) return null;

    const room = await Room.findOne({ projectId: snippet.projectId._id }).select('owner collaborators').lean();
    return (room?.collaborators ?? [])
        .filter(({ role, user }) => user && role !== 'owner' && !user.equals(room?.owner))
        .map(({ user }) => user);
}

router.get('/snippets/:id/contributors', handler(async (req) => {
    const ids = await getSnippetContributorIds(objectIdParam.parse(req.params.id));
    if (!ids) throw new HttpError(404, 'Published snippet not found');
    if (!ids.length) return [];

    return Users.find({ _id: { $in: ids }, isBlocked: { $ne: true } })
        .select('_id name').sort({ name: 1, _id: 1 }).lean();
}));

router.get('/contributors/:id', handler(async (req) => {
    const id = objectIdParam.parse(req.params.id).toLowerCase();
    const snippetId = objectIdParam.optional().parse(req.query.snippet);
    const oid = new mongoose.Types.ObjectId(id);
    const user = await Users.findOne({ _id: oid, isBlocked: { $ne: true } })
        .select('name email avatarUrl bio github portfolio isPublic createdAt').lean();
    if (!user) throw new HttpError(404, 'Contributor not found');
    if (user.isPublic === false) {
        const ids = snippetId ? await getSnippetContributorIds(snippetId) : null;
        const email = ids?.some(contributorId => contributorId.equals(oid)) ? user.email : undefined;
        return { user: { name: user.name, email, isPublic: false } };
    }

    const [collaborations, published, exams] = await Promise.all([
        Room.aggregate([
            { $match: { 'collaborators.user': oid } },
            { $unwind: '$collaborators' },
            { $match: { 'collaborators.user': oid, 'collaborators.role': { $ne: 'owner' } } },
            { $group: { _id: '$projectId', joinedAt: { $min: '$collaborators.joinedAt' } } },
            { $group: { _id: null, count: { $sum: 1 }, firstJoinedAt: { $min: '$joinedAt' } } },
        ]),
        Discover.aggregate([
            { $lookup: { from: Project.collection.name, localField: 'projectId', foreignField: '_id', as: 'project' } },
            { $unwind: '$project' },
            { $match: { 'project.userId': oid } },
            { $group: { _id: '$project._id', name: { $first: '$project.projectName' }, language: { $first: '$project.projectLanguage' }, publishedAt: { $min: '$createdAt' } } },
            { $sort: { publishedAt: -1 } },
            { $facet: { total: [{ $count: 'count' }], recent: [{ $limit: 6 }] } },
        ]),
        ExamAttempt.aggregate([
            { $match: { userId: id, submittedAt: { $type: 'date' } } },
            { $project: { passed: { $size: { $filter: { input: { $objectToArray: { $ifNull: ['$evaluations', {}] } }, as: 'evaluation', cond: { $eq: ['$$evaluation.v.outcome', 'Passed'] } } } } } },
            { $group: { _id: null, completed: { $sum: 1 }, questionsPassed: { $sum: '$passed' } } },
        ]),
    ]);
    return {
        user: { name: user.name, avatar: user.avatarUrl, isPublic: true, bio: user.bio, github: user.github, portfolio: user.portfolio, joinedAt: (user as typeof user & { createdAt?: Date }).createdAt },
        stats: { collaborations: collaborations[0]?.count || 0, published: published[0]?.total[0]?.count || 0, examsCompleted: exams[0]?.completed || 0, questionsPassed: exams[0]?.questionsPassed || 0 },
        firstCollaborationAt: collaborations[0]?.firstJoinedAt || null,
        projects: published[0]?.recent || [],
    };
}));
router.use('/admin', isAdmin);
router.get('/admin/overview', handler(async (req) => { const { createdAt } = range(req); const match = { createdAt }; const [users, classrooms, payments, usage, revenue, registrations, classes] = await Promise.all([User.countDocuments({ ...match, isAdmin: false }), Classroom.countDocuments(match), Payment.aggregate([{ $match: { ...match, paymentStatus: 'completed', currency: 'INR' } }, { $group: { _id: null, total: { $sum: '$amount' } } }]), ResourceEvent.aggregate([{ $match: match }, { $group: { _id: '$metric', value: { $sum: 1 } } }]), trend(Payment, { ...match, paymentStatus: 'completed', currency: 'INR' }, '$amount'), trend(User, { ...match, isAdmin: false }), trend(Classroom, match)]); const mediaUsage = await MediaSession.aggregate([{ $match: { joinedAt: { $exists: true, $lte: createdAt.$lte }, leftAt: { $gte: createdAt.$gte } } }, { $group: { _id: null, minutes: { $sum: { $divide: [{ $max: [0, { $subtract: [{ $min: ['$leftAt', createdAt.$lte] }, { $max: ['$joinedAt', createdAt.$gte] }] }] }, 60000] } }, sessions: { $sum: 1 } } }]); return { mediaUsage: mediaUsage[0] || { minutes: 0, sessions: 0 }, stats: { users, classrooms, revenue: payments[0]?.total || 0, executions: usage.find(r => r._id === 'engineRequests')?.value || 0 }, revenue, registrations, classes, usage, media: { status: 'Observed', description: 'Completed media connections observed through signed LiveKit webhooks. Provider billing and historical untracked usage are unavailable.' } }; }));
router.get('/admin/users', handler(async (req) => { const { page, createdAt } = range(req); const search = z.string().max(100).parse(req.query.search || ''); const escaped = Array.from(search).map(c => 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789@_- '.includes(c) ? c : '\\' + c).join(''); const match = { createdAt, isAdmin: false, ...(search ? { email: { $regex: escaped, $options: 'i' } } : {}) }; const [total, rows] = await Promise.all([User.countDocuments(match), User.aggregate([{ $match: match }, { $sort: { createdAt: -1 } }, { $skip: (page - 1) * 20 }, { $limit: 20 }, { $lookup: { from: 'usersubscriptions', let: { id: '$_id' }, pipeline: [{ $match: { $expr: { $and: [{ $eq: ['$userId', '$$id'] }, { $eq: ['$isActive', true] }] } } }, { $lookup: { from: 'subscriptions', localField: 'planId', foreignField: '_id', as: 'plan' } }], as: 'subscription' } }, { $lookup: { from: 'classrooms', localField: '_id', foreignField: 'ownerId', as: 'hosted' } }, { $lookup: { from: 'usages', let: { id: { $toString: '$_id' } }, pipeline: [{ $match: { $expr: { $eq: ['$userId', '$$id'] }, period: { $in: [new Date().toISOString().slice(0, 7), new Date().toISOString().slice(0, 10)] } } }], as: 'usage' } }, { $project: { name: 1, email: 1, isBlocked: 1, plan: { $arrayElemAt: ['$subscription.plan.name', 0] }, classrooms: { $size: '$hosted' }, usage: 1 } }])]); return { rows, total, page }; }));
router.get('/admin/classrooms', handler(async (req) => { const { page, createdAt } = range(req); const match = { createdAt, ...(req.query.status === 'active' ? { status: 'active' } : req.query.status === 'ended' ? { status: 'ended' } : {}) }; const [total, rows] = await Promise.all([Classroom.countDocuments(match), Classroom.aggregate([{ $match: match }, { $sort: { createdAt: -1 } }, { $skip: (page - 1) * 20 }, { $limit: 20 }, { $lookup: { from: 'classroomparticipants', let: { id: '$_id' }, pipeline: [{ $match: { $expr: { $eq: ['$classroomId', '$$id'] }, status: 'accepted' } }, { $count: 'count' }], as: 'participants' } }, { $project: { name: 1, status: 1, mode: 1, language: 1, startedAt: 1, endedAt: 1, maxParticipants: 1, participants: { $ifNull: [{ $arrayElemAt: ['$participants.count', 0] }, 0] } } }])]); return { rows, total, page }; }));
router.get('/admin/classrooms/:id',handler(async req=>{const id=z.string().regex(/^[a-f0-9]{24}$/i).parse(req.params.id);const classroom=await Classroom.findById(id).select('-examDraft').lean();if(!classroom)throw new HttpError(404,'Classroom not found');const participants=await Participant.find({classroomId:id}).populate('userId','name email').sort({joinedAt:1}).limit(1001).lean();return {classroom,participants};}));
router.get('/admin/exams', handler(async (req) => { const { page, createdAt } = range(req); const state = z.enum(['all', 'queued', 'running', 'completed', 'infrastructure-error', 'superseded']).parse(req.query.status || 'all'); const match = { createdAt, ...(state === 'all' ? {} : { state }) }; const [total, rows] = await Promise.all([ExamSubmission.countDocuments(match), ExamSubmission.find(match).select('classroomId userId index state result.outcome result.error attempts submittedAt').sort({ submittedAt: -1 }).skip((page - 1) * 20).limit(20).lean()]); return { rows: rows.map((r: any) => ({ ...r, outcome: r.result?.outcome || 'Pending', error: r.result?.error || '' })), total, page }; }));
router.get('/admin/health', handler(async () => { const probe = async (fn: () => Promise<unknown>) => { const started = Date.now(); let timer: ReturnType<typeof setTimeout>; try {
    await Promise.race([fn(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Timeout')), 6000); })]);
    return { status: 'Available', latencyMs: Date.now() - started };
}
catch {
    return { status: 'Unavailable', latencyMs: Date.now() - started };
}
finally {
    clearTimeout(timer!);
} }; const media = LiveKitMediaService.fromEnv(); const [redisState, piston, livekit] = await Promise.all([probe(() => redis.ping()), probe(() => new PistonExecutionService().runtimes()), media.enabled ? probe(() => media.listParticipants('codie-health-check')) : Promise.resolve({ status: 'Not configured' })]); const queues = []; if (redisState.status === 'Available')
    for (const name of ['subscription', 'exam-grading']) {
        const connection = redis.duplicate({ maxRetriesPerRequest: 1 });
        const q = new Queue(name, { connection, ...(name === 'exam-grading' ? { prefix: process.env.EXAM_QUEUE_PREFIX || 'bull' } : {}) });
        try {
            queues.push({ name, ...await q.getJobCounts('waiting', 'active', 'failed', 'delayed'), workers: (await q.getWorkers()).length });
        }
        catch {
            queues.push({ name, status: 'Unavailable' });
        }
        finally {
            await q.close();
            connection.disconnect();
        }
    } return { checkedAt: new Date(), redis: redisState, piston, livekit, queues }; }));
export default router;
