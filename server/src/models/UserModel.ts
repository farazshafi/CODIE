import mongoose, { Schema, Document, Model } from "mongoose";
import { hashPassword, comparePassword } from "../utils/password";

export interface IUserBase {
    name: string;
    email: string;
    password?: string;
    isAdmin: boolean;
    isBlocked: boolean;
    googleId?: string;
    googleSubject?: string;
    authVersion?: number;
    avatarUrl: string;
    bio?: string;
    github: string;
    portfolio: string;
    isPublic?: boolean;
}

export interface IUser extends IUserBase, Document {
    comparePassword(candidatePassword: string): Promise<boolean>
    isModified(field: string): boolean;
}


const userSchema: Schema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: true,
        },
        email: {
            type: String,
            required: true,
            unique: true,
        },
        password: {
            type: String,
            required: function (this: IUser) {
                return !this.googleId && !this.googleSubject;
            },
        },
        isAdmin: {
            type: Boolean,
            default: false,
        },
        isBlocked: {
            type: Boolean,
            default: false,
        },
        googleId: {
            type: String,
            default: null,
        },
        googleSubject: { type: String, unique: true, sparse: true },
        authVersion: { type: Number, default: 0 },
        resetTokenHash: { type: String, select: false },
        resetExpiresAt: { type: Date, select: false },
        avatarUrl: {
            type: String,
            default: "https://encrypted-tbn0.gstatic.com/images?q=tbn:ANd9GcTcDdrIJuxsoeWIjwPqSfcL9PFqVdc5-F6Urm4CjOcfCMPH752K-36Xj0tjyazZqKWWk8g"
        },
        bio: {
            type: String,
            default: null
        },
        github: {
            type: String,
            default: null
        },
        portfolio: {
            type: String,
            default: null
        },
        isPublic:{
            type: Boolean,
            default: true
        }
    },
    { timestamps: true }
);

// password hashing middleware
userSchema.pre<IUser>("save", async function (next) {
    if (this.$locals.passwordPreHashed || !this.isModified("password") || !this.password) {
        return next();
    }
    this.password = await hashPassword(this.password);
    next();
});

// Password comparison method
userSchema.methods.comparePassword = async function (candidatePassword: string): Promise<boolean> {
    if (!this.password) return false;
    return comparePassword(candidatePassword, this.password);
};

export const UserModel: Model<IUser> = mongoose.models.User || mongoose.model<IUser>('User', userSchema);
export default UserModel;
