import { Model } from 'mongoose';
import { IUser } from '../models/UserModel';
import { BaseRepository } from './BaseRepository';
import { IUserRepository } from './interface/IUserRepository';
import { hashPassword } from "../utils/password";

export class UserRepository extends BaseRepository<IUser> implements IUserRepository {
    constructor(model: Model<IUser>) {
        super(model);
    }

    async findByEmail(email: string): Promise<IUser | null> {
        return this.model.findOne({ email });
    }

    async createWithPasswordHash(data: { name: string; email: string; passwordHash: string }): Promise<IUser> {
        const user = new this.model({ name: data.name, email: data.email, password: data.passwordHash,
            isAdmin: false, isBlocked: false });
        user.$locals.passwordPreHashed = true;
        return user.save();
    }

    async issuePasswordReset(id: string, hash: string, expiresAt: Date) {
        await this.model.updateOne({ _id: id, isAdmin: false, isBlocked: false, googleId: null, googleSubject: null },
            { $set: { resetTokenHash: hash, resetExpiresAt: expiresAt } });
    }

    async resetPassword(email: string, hash: string, password: string): Promise<string | null> {
        const filter = { email, resetTokenHash: hash, isAdmin: false, isBlocked: false, googleId: null, googleSubject: null };
        if (!await this.model.exists({ ...filter, resetExpiresAt: { $gt: new Date() } })) return null;
        const passwordHash = await hashPassword(password);
        const result = await this.model.findOneAndUpdate({ ...filter, resetExpiresAt: { $gt: new Date() } }, {
            $set: { password: passwordHash },
            $unset: { resetTokenHash: "", resetExpiresAt: "" },
            $inc: { authVersion: 1 },
        });
        return result?.id ?? null;
    }

    async findMany(filter: Record<string, unknown>, skip: number, limit: number): Promise<IUser[]> {
        return this.model
            .find(filter)
            .skip(skip)
            .limit(limit)
            .select('name email isBlocked avatarUrl')
    }

    async count(filter: Record<string, unknown>): Promise<number> {
        return this.model.countDocuments(filter);
    }

    async getMonthlyUsers(monthsBack: number = 6): Promise<{ month: string; year: number; users: number }[]> {
        const now = new Date();
        const startDate = new Date(now.getFullYear(), now.getMonth() - monthsBack + 1, 1);

        const data = await this.model.aggregate([
            {
                $match: {
                    isAdmin: false,
                    createdAt: { $gte: startDate }
                }
            },
            {
                $group: {
                    _id: { month: { $month: '$createdAt' }, year: { $year: '$createdAt' } },
                    users: { $sum: 1 }
                }
            },
            { $sort: { '_id.year': 1, '_id.month': 1 } }
        ]);

        return data.map(d => {
            const monthName = new Date(d._id.year, d._id.month - 1, 1).toLocaleString('default', { month: 'short' });
            return {
                month: monthName,
                year: d._id.year,
                users: d.users
            };
        });
    }

    async getUsersGraphByYear(year: number): Promise<{ month: string, users: number }[]> {
        const now = new Date();
        const currentMonth = (year === now.getFullYear()) ? now.getMonth() + 1 : 12;

        const userData = await this.model.aggregate([
            {
                $match: {
                    createdAt: {
                        $gte: new Date(`${year}-01-01T00:00:00.000Z`),
                        $lte: new Date(`${year}-12-31T23:59:59.999Z`)
                    }
                }
            },
            {
                $group: {
                    _id: { $month: "$createdAt" },
                    users: { $sum: 1 }
                }
            },
            {
                $project: {
                    _id: 0,
                    month: "$_id",
                    users: 1
                }
            },
            {
                $sort: { month: 1 }
            }
        ]);

        const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

        const result = monthNames.slice(0, currentMonth).map((name, index) => {
            const monthData = userData.find(d => d.month === index + 1);
            return { month: name, users: monthData ? monthData.users : 0 };
        });

        return result;
    }

    async getMontlyUserForGraphOverview(year: number): Promise<{ _id: number, count: number }[]> {
        return await this.model.aggregate([
            {
                $match: {
                    createdAt: {
                        $gte: new Date(`${year}-01-01T00:00:00.000Z`),
                        $lte: new Date(`${year}-12-31T23:59:59.999Z`)
                    }
                }
            },
            {
                $group: {
                    _id: { $month: "$createdAt" },
                    count: { $sum: 1 }
                }
            }
        ]);

    }
    
    async getYearlyDataForGraphOverview(): Promise<{ _id: number, count: number }[]> {
        return await this.model.aggregate([
            {
                $group: {
                    _id: { $year: "$createdAt" },
                    count: { $sum: 1 }
                }
            }
        ]);
    }
}
