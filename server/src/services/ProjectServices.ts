import {entitlements} from './EntitlementService';
import { withProjectLock } from "./projectLock";
import { requireProjectAccess } from "./projectAccess";
import { loadProjectDocument } from "./projectDocument";
import { RoomModel } from "../models/RoomModel";
import { MessageModel } from "../models/MessageModel";
import { RequestModel } from "../models/RequestModel";
import { InvitationModel } from "../models/InvitationModel";
import { SocketEventPublisher } from "../sockets/SocketEventPublisher";
import mongoose from 'mongoose';
import { IProjectRepository } from '../repositories/interface/IProjectRepository';
import { CreateProjectType } from '../types/projectType';
import { HttpError } from '../utils/HttpError';
import { IProjectService } from './interface/IProjectService';
import { IProject, ProjectModel } from '../models/ProjectModel';
import * as Y from 'yjs';
import { CollaborationSnapshotModel } from '../models/CollaborationSnapshotModel';
import { CollaborationUpdateModel } from '../models/CollaborationUpdateModel';
import { IRoomService } from './interface/IRoomService';
import redis from '../config/redis';
import { IDiscoverRepository } from '../repositories/interface/IDiscoverRepository';
import { logger } from '../utils/logger';
import { LiveKitMediaService } from './LiveKitMediaService';

export class ProjectService implements IProjectService {
    constructor(
        private readonly _projectRepository: IProjectRepository,
        private readonly _roomService: IRoomService,
        private readonly _discoverRepository: IDiscoverRepository,
        private readonly events: SocketEventPublisher,
    ) { }

    async createProject(data: CreateProjectType): Promise<IProject> {
        return withProjectLock("create:"+String(data.userId),async()=>{
        try {
            const isExist = await this._projectRepository.isProjectNameExists({
                userId: data.userId,
                projectName: data.projectName,
                language: data.projectLanguage
            });

            if (isExist) {
                throw new HttpError(400, "Project name already exists for this language.");
            }

            // make sure he wont create project more than (x) given in plan, and store owner plan id
            const {plan}=await entitlements.current(String(data.userId));
            const totalProjects = await this._projectRepository.count({ userId: data.userId })
            if (totalProjects >= plan.maxProjects) {
                throw new HttpError(400, "You have reached the maximum number of projects, Upgrade your plan.");
            }

            return await this._projectRepository.create({
                ...data,
                userId: new mongoose.Types.ObjectId(data.userId)
            });
        } catch (error) {

            if (error instanceof HttpError) {
                throw error;
            }
            if ((error as { code?: number }).code === 11000) throw new HttpError(409, "Project name already exists for this language");
            throw error;
        }
        });
    }

    async getProjectsByUserId(userId: string): Promise<{
        projects: IProject[];
        isPositive: boolean;
        percentage: number;
    }> {
        const userObjectId = new mongoose.Types.ObjectId(userId);

        const projects = await this._projectRepository.find({ userId: userObjectId });

        const now = new Date();

        const thisMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
        const lastMonthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
        const lastMonthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));

        const thisMonthCount = await this._projectRepository.count({
            userId: userObjectId,
            createdAt: { $gte: thisMonthStart },
        });

        const lastMonthCount = await this._projectRepository.count({
            userId: userObjectId,
            createdAt: { $gte: lastMonthStart, $lte: lastMonthEnd },
        });


        let percentage = 0;
        let isPositive = false;

        if (lastMonthCount === 0 && thisMonthCount > 0) {
            percentage = 100;
            isPositive = true;
        } else if (lastMonthCount > 0) {
            percentage = ((thisMonthCount - lastMonthCount) / lastMonthCount) * 100;
            isPositive = percentage >= 0;
        }

        return {
            projects,
            isPositive,
            percentage: Math.round(percentage),
        };
    }


    async getProjectById(id: string): Promise<IProject> {
        const project = await this._projectRepository.findById(id);
        if (!project) {
            throw new HttpError(404, "Project not found");
        }
        return project;
    }

    async getAllProjects(): Promise<IProject[]> {
        return this._projectRepository.findAll();
    }

    async getProjectByRoomId(roomId: string): Promise<string> {
        if (!roomId) {
            throw new HttpError(400, "Room ID is required.");
        }

        const project = await this._projectRepository.findProjectByRoomId(roomId);
        if (!project) {
            throw new HttpError(404, "Project not found for that room id");
        }
        return project;
    }

    async saveCode(id: string, updatedCode: string, actorId: string): Promise<IProject> {
        return withProjectLock(id, async () => {
            await requireProjectAccess(id, actorId, "editor");
            const project = await this.getProjectById(id);
            if (project.collaborationEnabled) throw new HttpError(409, "Use collaborative saving for this project");
            return this._projectRepository.updateCode(id, updatedCode);
        });
    }

     async setCollaborationEnabled(id: string, enabled: boolean, actorId: string): Promise<IProject> {
        return withProjectLock(id, async () => {
            await requireProjectAccess(id, actorId, "owner");
            const project = await this.getProjectById(id);
            if (Boolean(project.collaborationEnabled) === enabled && !(!enabled && !project.collaborationPaused)) return project;
            if (enabled && process.env.YJS_COLLABORATION_ENABLED?.toLowerCase() !== "true") {
                throw new HttpError(503, "Live collaboration is unavailable on this server");
            }
            const { doc } = await loadProjectDocument(id, project.projectCode);
            const code = doc.getText("code");
            if (enabled && code.toString() !== project.projectCode) {
                doc.transact(() => { code.delete(0, code.length); code.insert(0, project.projectCode); });
            }
            const session = await mongoose.startSession();
            try {
                await session.withTransaction(async () => {
                    await CollaborationSnapshotModel.updateOne({ projectId: id }, {
                        state: Buffer.from(Y.encodeStateAsUpdate(doc)), throughAt: new Date(),
                    }, { upsert: true, session });
                    await CollaborationUpdateModel.deleteMany({ projectId: id }, { session });
                    await ProjectModel.updateOne({ _id: id }, { $set: {
                        collaborationEnabled: enabled,
                        collaborationPaused: !enabled,
                        ...(!enabled && project.collaborationEnabled ? { projectCode: code.toString() } : {}),
                    } }, { session });
                });
            } finally {
                doc.destroy();
                await session.endSession();
            }
            await redis.del("project:" + id + ":collaboration-enabled", "project:" + id + ":roles", "huddle:" + id);
            await redis.publish("collab:project-reset:" + id, "");
            if (!enabled) await LiveKitMediaService.fromEnv().close("project-" + id).catch(error => logger.warn({ err: error }, "Could not close project media room"));
            this.events.resetProjectRoom(id, "project:mode-changed", enabled);
            return this.getProjectById(id);
        });
    }

    async deleteProject(projectId: string, actorId: string): Promise<{ message: string }> {
        return withProjectLock(projectId, async () => {
            await requireProjectAccess(projectId, actorId, "owner");
            const session = await mongoose.startSession();
            try {
                await session.withTransaction(async () => {
                    const rooms = await RoomModel.find({ projectId }).select("roomId").session(session).lean();
                    const roomIds = rooms.map(room => room.roomId);
                    if (roomIds.length) {
                        await MessageModel.deleteMany({ roomId: { $in: roomIds } }, { session });
                        await RequestModel.deleteMany({ roomId: { $in: roomIds } }, { session });
                        await InvitationModel.deleteMany({ roomId: { $in: roomIds } }, { session });
                        await RoomModel.deleteMany({ projectId }, { session });
                    }
                    await CollaborationUpdateModel.deleteMany({ projectId }, { session });
                    await CollaborationSnapshotModel.deleteMany({ projectId }, { session });
                    await this._discoverRepository.deleteOne({ projectId }, session);
                    if (!await this._projectRepository.delete(projectId, session)) throw new HttpError(404, "Project not found");
                });
            } finally { await session.endSession(); }
            this.events.resetProjectRoom(projectId, "project:deleted");
            await LiveKitMediaService.fromEnv().close("project-" + projectId).catch(error => logger.warn({ err: error }, "Could not close deleted project media room"));
            await redis.del("project:" + projectId + ":collaboration-enabled", "project:" + projectId + ":roles", "huddle:" + projectId, "room:" + projectId + ":users");
            await redis.publish("collab:project-reset:" + projectId, "");
            return { message: "Project and associated room deleted successfully." };
        });
    }

    async getSavedCode(id: string): Promise<IProject> {
        try {
            const project = await this._projectRepository.findById(id);
            if (project) {
                return project;
            } else {
                throw new HttpError(404, "Project not found");
            }
        } catch (err) {
            console.log("Error saving code", err);
            if (err instanceof HttpError) {
                throw err;
            }
            throw new HttpError(500, "Failed to save code. Please try again.");
        }
    }

    async getUsedLanguages(userId: mongoose.Types.ObjectId): Promise<{ name: string; count: number }[]> {
        try {
            const userProjects = await this._projectRepository.find({ userId })
            const contributedProjects = await this._roomService.getContributedProjectsOld(String(userId));
            userProjects.push(...contributedProjects);

            const languageCount: Record<string, number> = {}
            for (const project of userProjects) {
                if (languageCount[project.projectLanguage]) {
                    languageCount[project.projectLanguage] = languageCount[project.projectLanguage] + 1
                } else {
                    languageCount[project.projectLanguage] = 1
                }
            }
            const language = Object.entries(languageCount).map(([name, count]) => ({ name, count }))
            return language
        } catch (error) {
            if (error instanceof HttpError) {
                throw error
            }
            console.log(error)
            throw new HttpError(500, "Error while getting used languages")
        }
    }

    async adminDashboardProjectData(): Promise<{ title: string, value: string, icon: string, change: string, positive: boolean }> {
        try {
            const totalProjects = await this._projectRepository.count({});

            const now = new Date();
            const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
            const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);

            const projectsThisMonth = await this._projectRepository.count({ createdAt: { $gte: startOfThisMonth } });

            const projectsLastMonth = await this._projectRepository.count({ createdAt: { $gte: startOfLastMonth, $lt: startOfThisMonth } });

            let change = '0%';
            let positive = true;
            if (projectsLastMonth > 0) {
                const percentChange = ((projectsThisMonth - projectsLastMonth) / projectsLastMonth) * 100;
                change = `${percentChange >= 0 ? '+' : ''}${percentChange.toFixed(2)}%`;
                positive = percentChange >= 0;
            } else if (projectsThisMonth > 0) {
                change = '+100%';
                positive = true;
            }

            const icon = 'Projects';

            return {
                title: 'Total Projects',
                value: totalProjects.toLocaleString(),
                icon,
                change,
                positive
            };
        } catch (error) {
            console.log(error);
            throw new HttpError(500, "Server error while getting dashboard user data");
        }
    }

    async getUsersGraphByYear(year: number): Promise<{ month: string, projects: number }[]> {
        try {
            return await this._projectRepository.getProjectsByYear(year)
        } catch (error) {
            if (error instanceof HttpError) {
                throw error
            }
            console.log(error);
            logger.error("Error while Fetching projects graph")
            throw new HttpError(500, "Server error while Fetching projects graph");
        }
    }

    async getMontlyDataForGraphOverview(year: number): Promise<{ _id: number; count: number; }[]> {
        return this._projectRepository.getMontlyDataForGraphOverview(year)
    }

    async getYearlyDataForGraphOverview(): Promise<{ _id: number; count: number; }[]> {
        return this._projectRepository.getYearlyDataForGraphOverview()
    }
}
