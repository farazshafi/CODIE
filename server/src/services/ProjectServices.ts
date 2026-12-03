import {entitlements} from './EntitlementService';
import {withClassroomLock} from './classroomLock';
import mongoose from 'mongoose';
import { IProjectRepository } from '../repositories/interface/IProjectRepository';
import { CreateProjectType } from '../types/projectType';
import { HttpError } from '../utils/HttpError';
import { IProjectService } from './interface/IProjectService';
import { IProject } from '../models/ProjectModel';
import * as Y from 'yjs';
import { CollaborationSnapshotModel } from '../models/CollaborationSnapshotModel';
import { CollaborationUpdateModel } from '../models/CollaborationUpdateModel';
import { IRoomRepository } from '../repositories/interface/IRoomRepository';
import { ISubscriptionRepository } from '../repositories/interface/ISubscriptionRepository';
import { IUserSubscriptionRepository } from '../repositories/interface/IUserSubscriptionRepository';
import { IRoomService } from './interface/IRoomService';
import redis from '../config/redis';
import { IDiscoverRepository } from '../repositories/interface/IDiscoverRepository';
import { logger } from '../utils/logger';

export class ProjectService implements IProjectService {
    constructor(
        private readonly _projectRepository: IProjectRepository,
        private readonly _roomRepository: IRoomRepository,
        private readonly _subscriptionRepository: ISubscriptionRepository,
        private readonly _userSubscriptionRepository: IUserSubscriptionRepository,
        private readonly _roomService: IRoomService,
        private readonly _discoverRepository: IDiscoverRepository,
    ) { }

    async createProject(data: CreateProjectType): Promise<IProject> {
        return withClassroomLock("projects:"+String(data.userId),async()=>{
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
            const totalProjects = (await this._projectRepository.find({ userId: data.userId })).length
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
            throw new HttpError(400, "Project name already exists for this language.");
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

    async saveCode(id: string, updatedCode: string): Promise<IProject> {
        try {
            const project = await this._projectRepository.findById(id);
            if (project) {
                if (project.collaborationEnabled) throw new HttpError(409, "This project uses collaborative persistence. Save through the collaboration connection.");
                return await this._projectRepository.updateCode(project.id, updatedCode);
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

    async setCollaborationEnabled(id: string, enabled: boolean): Promise<IProject> {
        const current = await this._projectRepository.findById(id);
        if (!current) throw new HttpError(404, "Project not found");
        if (!enabled && current.collaborationEnabled) {
            // Stop new Yjs writes first, then allow the one-second persistence batches to land
            // before materializing the durable document for the legacy editor/save path.
            await this._projectRepository.setCollaborationEnabled(id, false);
            await redis.del(`project:${id}:collaboration-enabled`);
            await new Promise(resolve => setTimeout(resolve, 1100));
            const doc = new Y.Doc();
            const snapshot = await CollaborationSnapshotModel.findOne({ projectId: id }).lean();
            if (snapshot?.state) Y.applyUpdate(doc, new Uint8Array(snapshot.state));
            else if (current.projectCode) doc.getText("code").insert(0, current.projectCode);
            const query = snapshot?.throughAt ? { projectId: id, createdAt: { $gt: snapshot.throughAt } } : { projectId: id };
            const updates = await CollaborationUpdateModel.find(query).sort({ createdAt: 1, _id: 1 }).lean();
            for (const row of updates) Y.applyUpdate(doc, new Uint8Array(row.update));
            await this._projectRepository.updateCode(id, doc.getText("code").toString());
            doc.destroy();
            return (await this._projectRepository.findById(id))!;
        }
        const project = await this._projectRepository.setCollaborationEnabled(id, enabled);
        if (!project) throw new HttpError(404, "Project not found");
        await redis.del(`project:${id}:collaboration-enabled`);
        return project;
    }

    async deleteProject(projectId: string): Promise<{ message: string }> {
        const project = await this._projectRepository.findById(projectId);
        if (!project) {
            throw new HttpError(404, "Project not found.");
        }

        const session = await mongoose.startSession();
        session.startTransaction();
        try {
            const room = await this._roomRepository.getRoomByProjectId(projectId);
            if (room) {
                const isRoomDeleted = await this._roomRepository.delete(room._id as string, session);
                if (!isRoomDeleted) {
                    throw new HttpError(500, `Failed to delete room with ID: ${room._id} for project ID: ${projectId}`);
                }
            }

            const snippet = await this._discoverRepository.findOne({ projectId });
            if (snippet) {
                await this._discoverRepository.deleteOne({ projectId }, session);
            }

            const isProjectDeleted = await this._projectRepository.delete(projectId, session);
            if (!isProjectDeleted) {
                throw new HttpError(500, "Failed to delete the project.");
            }

            await session.commitTransaction();
        } catch (error) {
            await session.abortTransaction();
            session.endSession();
            if (error instanceof HttpError) {
                throw error;
            }
            throw new HttpError(500, "Transaction failed. All changes rolled back.");
        }
        session.endSession();


        return { message: "Project and associated room deleted successfully." };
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
