import { IUser } from "../../models/UserModel";
import { IBaseRepository } from "./IBaseRepository";

export interface IUserRepository extends IBaseRepository<IUser> {
    findByEmail(email: string): Promise<IUser | null>;
    createWithPasswordHash(data: { name: string; email: string; passwordHash: string }): Promise<IUser>;
    issuePasswordReset(id: string, hash: string, expiresAt: Date): Promise<void>;
    resetPassword(email: string, hash: string, password: string): Promise<string | null>;
    findMany(filter: Record<string, unknown>, skip: number, limit: number): Promise<IUser[]>;
    count(filter: Record<string, unknown>): Promise<number>;
    getMonthlyUsers(monthsBack: number): Promise<{ month: string; year: number; users: number }[]>;
    getUsersGraphByYear(year: number): Promise<{ month: string, users: number }[]>
    getMontlyUserForGraphOverview(year: number): Promise<{ _id: number, count: number }[]>
    getYearlyDataForGraphOverview(): Promise<{ _id: number, count: number }[]>
}
