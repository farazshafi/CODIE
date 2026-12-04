import { entitlements } from './EntitlementService';
import { ISubscription } from '../models/SubscriptionModel';
import { IUser } from '../models/UserModel';
import { IPaymentRepository } from '../repositories/interface/IPaymentRepository';
import { ISubscriptionRepository } from '../repositories/interface/ISubscriptionRepository';
import { IUserRepository } from '../repositories/interface/IUserRepository';
import { IUserSubscriptionRepository } from '../repositories/interface/IUserSubscriptionRepository';
import { HttpError } from '../utils/HttpError';
import { logger } from '../utils/logger';
import { verifyFirebaseGoogle } from "../utils/firebaseGoogle";
import { IUserService } from './interface/IUserService';
import { ObjectId } from 'mongodb';

export class UserService implements IUserService {
    constructor(
        private readonly _userRepository: IUserRepository,
        private readonly _userSubscriptionRepository: IUserSubscriptionRepository,
        private readonly _subscriptionRepository: ISubscriptionRepository,
        private readonly _paymentRepository: IPaymentRepository

    ) { }


    private async initializeAccount(user: IUser) {
        try { await entitlements.current(user.id); }
        catch { logger.warn({ userId: user.id }, "Could not initialize account entitlements"); }
        return user;
    }

    async createVerifiedUser(data: { name: string; email: string; passwordHash: string }): Promise<IUser> {
        try { return await this.initializeAccount(await this._userRepository.createWithPasswordHash(data)); }
        catch (error) {
            if (error?.code === 11000) throw new HttpError(409, "Registration could not be completed. Try signing in.");
            throw error;
        }
    }

    async findUserByEmail(email: string): Promise<IUser> {
        return this._userRepository.findByEmail(email);
    }

    async googleUser(identity: Awaited<ReturnType<typeof verifyFirebaseGoogle>>, register: boolean): Promise<IUser> {
        const { subject, uid, email, name, avatarUrl } = identity;
        const repo = this._userRepository;
        const unavailable = () => new HttpError(409, "Google sign-in is not available for this account. Use your original sign-in method.");
        let user = await repo.findOne({ googleSubject: subject });
        if (!user) {
            const legacy = await repo.findByEmail(email);
            try {
                if (legacy) {
                    if (legacy.googleId !== uid || legacy.googleSubject || legacy.password || legacy.isAdmin || legacy.isBlocked) throw unavailable();
                    user = await repo.findOneAndUpdate({
                        _id: legacy._id, googleId: uid, googleSubject: null, isAdmin: false, isBlocked: false, password: null,
                    }, { googleSubject: subject });
                    user ??= await repo.findOne({ googleSubject: subject });
                } else if (register) {
                    user = await this.initializeAccount(await repo.create({
                        email, name, avatarUrl, googleId: uid, googleSubject: subject, isAdmin: false, isBlocked: false,
                    }));
                }
            } catch (error) {
                if (error?.code !== 11000) throw error;
                user = await repo.findOne({ googleSubject: subject });
            }
        }
        if (!user || user.isAdmin) throw unavailable();
        if (user.isBlocked) throw new HttpError(403, "User is blocked");
        return user;
    }

    async issuePasswordReset(userId: string, hash: string, expiresAt: Date) {
        await this._userRepository.issuePasswordReset(userId, hash, expiresAt);
    }

    async resetPassword(email: string, hash: string, password: string) {
        return this._userRepository.resetPassword(email, hash, password);
    }

    async searchAllUsers(email: string, userId: string): Promise<IUser[]> {
        try {
            return await this._userRepository.find({ email: { "$regex": email, "$options": "i" }, isAdmin: false, _id: { "$ne": new ObjectId(userId) } });
        } catch (error) {
            console.log("Failed to get all users", error)
            throw new HttpError(500, "Filed to get all users")
        }
    }

    async findUsersWithPagination(filter: Record<string, unknown>, page: number, limit: number): Promise<IUser[]> {
        const skip = (page - 1) * limit;
        return this._userRepository.findMany(filter, skip, limit);
    }

    async countUsers(filter: Record<string, unknown>): Promise<number> {
        return this._userRepository.count(filter);
    }

    async findUserById(userId: string): Promise<IUser> {
        return await this._userRepository.findById(userId)
    }

    async blockUserById(userId: string): Promise<void> {
        await this._userRepository.findByIdAndUpdate(userId, { isBlocked: true })
    }

    async unblockUserById(userId: string): Promise<void> {
        await this._userRepository.findByIdAndUpdate(userId, { isBlocked: false })
    }

    async updateUser(userId: string, data: { name: string, portfolio: string, github: string, avatar: string }): Promise<IUser> {
        return await this._userRepository.findByIdAndUpdate(userId, {
            name: data.name,
            github: data.github,
            portfolio: data.portfolio,
            avatarUrl: data.avatar
        })
    }

    async getUserData(userId: string): Promise<IUser> {
        try {
            const userData = await this._userRepository.findById(userId)
            if (!userData) throw new HttpError(404, "User Not found")
            return userData
        } catch (error) {
            if (error instanceof error) {
                throw error
            }
            console.log(error)
            throw new HttpError(500, "server error while getting user data")
        }
    }

    async adminDashboardUserData(): Promise<{ title: string, value: string, icon: string, change: string, positive: boolean }> {
        try {
            const totalUsers = await this._userRepository.count({ isAdmin: false });

            const now = new Date();
            const startOfThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
            const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);

            const usersThisMonth = await this._userRepository.count({
                isAdmin: false,
                createdAt: { $gte: startOfThisMonth }
            });

            const usersLastMonth = await this._userRepository.count({
                isAdmin: false,
                createdAt: { $gte: startOfLastMonth, $lt: startOfThisMonth }
            });

            let change = '0%';
            let positive = true;
            if (usersLastMonth > 0) {
                const percentChange = ((usersThisMonth - usersLastMonth) / usersLastMonth) * 100;
                change = `${percentChange >= 0 ? '+' : ''}${percentChange.toFixed(2)}%`;
                positive = percentChange >= 0;
            } else if (usersThisMonth > 0) {
                change = '+100%';
                positive = true;
            }

            const icon = 'Users';

            return {
                title: 'Total Users',
                value: totalUsers.toLocaleString(),
                icon,
                change,
                positive
            };
        } catch (error) {
            console.log(error);
            throw new HttpError(500, "Server error while getting dashboard user data");
        }
    }

    async getAdminGraphData(): Promise<{ month: string; revenue: number; users: number }[]> {
        const monthsBack = 6;
        const [userData, revenueData] = await Promise.all([
            this._userRepository.getMonthlyUsers(monthsBack),
            this._paymentRepository.getMonthlyRevenue(monthsBack)
        ]);

        const result: { month: string; revenue: number; users: number }[] = [];

        for (let i = monthsBack - 1; i >= 0; i--) {
            const d = new Date(new Date().getFullYear(), new Date().getMonth() - i, 1);
            const monthName = d.toLocaleString('default', { month: 'short' });
            const year = d.getFullYear();

            const users = userData.find(u => u.month === monthName && u.year === year)?.users || 0;
            const revenue = revenueData.find(r => r.month === monthName && r.year === year)?.revenue || 0;

            result.push({ month: monthName, revenue, users });
        }

        return result;
    }

    async getContributorData(id: string): Promise<IUser> {
        try {
            const user = await this._userRepository.findById(id)
            if (!user) {
                throw new HttpError(404, "Contributer not found")
            }

            return user
        } catch (error) {
            if (error instanceof HttpError) {
                throw error
            }
            logger.error("Error while Fetching contributor")
            throw new HttpError(500, error)
        }
    }

    async updateProfileVisiblity(userId: string, status: boolean): Promise<void> {
        const user = await this._userRepository.findById(userId)
        user.isPublic = status
        user.save()
    }


    async getUsersGraphByYear(year: number): Promise<{ month: string, users: number }[]> {
        try {
            return await this._userRepository.getUsersGraphByYear(year)
        } catch (error) {
            if (error instanceof HttpError) {
                throw error
            }
            console.log(error);
            logger.error("Error while Fetching users graph")
            throw new HttpError(500, "Server error while Fetching users graph");
        }
    }

    async getMontlyUserForGraphOverview(year: number): Promise<{ _id: number; count: number; }[]> {
        return this._userRepository.getMontlyUserForGraphOverview(year)
    }

    async getYearlyDataForGraphOverview(): Promise<{ _id: number; count: number; }[]> {
        return this._userRepository.getYearlyDataForGraphOverview()
    }

    async updateAvatarUrl(userId: string, avatarUrl: string): Promise<IUser> {
        return await this._userRepository.findByIdAndUpdate(userId, { avatarUrl })
    }

}
