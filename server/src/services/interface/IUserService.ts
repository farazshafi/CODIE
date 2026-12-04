import { IUser } from "../../models/UserModel";
import { verifyFirebaseGoogle } from "../../utils/firebaseGoogle";


export interface IUserService {
    createVerifiedUser(data: { name: string; email: string; passwordHash: string }): Promise<IUser>;
    findUserByEmail(email: string): Promise<IUser>;
    googleUser(identity: Awaited<ReturnType<typeof verifyFirebaseGoogle>>, register: boolean): Promise<IUser>;
    issuePasswordReset(userId: string, hash: string, expiresAt: Date): Promise<void>;
    resetPassword(email: string, hash: string, password: string): Promise<string | null>;
    searchAllUsers(input: string, userId: string): Promise<IUser[]>;
    findUsersWithPagination(filter: Record<string, unknown>, page: number, limit: number): Promise<IUser[]>;
    countUsers(filter: Record<string, unknown>): Promise<number>;
    findUserById(userId: string): Promise<IUser>;
    blockUserById(userId: string): Promise<void>;
    unblockUserById(userId: string): Promise<void>;
    updateUser(userId: string, data: { name: string, portfolio: string, github: string, avatar: string }): Promise<IUser>;
    getUserData(userId: string): Promise<IUser>;
    adminDashboardUserData(): Promise<{ title: string, value: string, icon: string, change: string, positive: boolean }>;
    getAdminGraphData(): Promise<{ month: string; revenue: number; users: number }[]>;
    getContributorData(id: string): Promise<IUser>;
    updateProfileVisiblity(userId: string, status: boolean): Promise<void>;
    getUsersGraphByYear(year: number): Promise<{ month: string, users: number }[]>;
    getMontlyUserForGraphOverview(year: number): Promise<{ _id: number, count: number }[]>
    getYearlyDataForGraphOverview(): Promise<{ _id: number, count: number }[]>
    updateAvatarUrl(userId: string, avatarUrl: string): Promise<IUser>
}
