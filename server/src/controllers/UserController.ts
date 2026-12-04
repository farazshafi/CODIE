import { NextFunction, Request, Response } from "express";
import { UserInput } from "../validation/userValidation";
import { comparePassword } from "../utils/password";
import { IUserService } from "../services/interface/IUserService";
import { OtpService } from "../services/OtpServices";
import { createHash, randomBytes } from "crypto";
import { IMailService } from "../services/interface/IMailService";
import { HttpStatusCode } from "../utils/httpStatusCodes";
import { logger } from "../utils/logger";
import { HttpError } from "../utils/HttpError";
import { ApiResponse } from "../utils/ApiResponse";
import { getRefreshTokenCookieOptions } from "../utils/authCookie";
import { verifyFirebaseGoogle } from "../utils/firebaseGoogle";
import { createSession, refreshSession, revokeSession, sha256 } from "../services/UserSessions";
import { SocketEventPublisher } from "../sockets/SocketEventPublisher";
import { IUser } from "../models/UserModel";

const dummyPasswordHash = "$2b$10$N9qo8uLOickgx2ZMRZoMyeIjZAgcfl7p92ldGxad68LJZdL17lhWy";

export class UserController {
    constructor(
        private readonly _userService: IUserService,
        private readonly _otpService: OtpService,
        private readonly _mailService: IMailService,
        private readonly sockets: SocketEventPublisher,
    ) {}

    private respond(res: Response, status: number, data: unknown, message: string) {
        res.set("Cache-Control", "no-store").status(status).json(new ApiResponse(status, data, message));
    }

    private async signIn(res: Response, user: IUser, status = 200) {
        const { refreshToken, accessToken, maxAge } = await createSession(user);
        res.cookie("refreshToken", refreshToken, getRefreshTokenCookieOptions(maxAge));
        this.respond(res, status, {
            id: user.id, name: user.name, email: user.email, avatar: user.avatarUrl,
            isAdmin: false, isPublic: user.isPublic, github: user.github, portfolio: user.portfolio, accessToken,
        }, status === 201 ? "User registered successfully" : "Signed in successfully");
    }

    createUser = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const data: UserInput = req.body;
            if (await this._userService.findUserByEmail(data.email)) throw new HttpError(409, "Registration could not be started. Try signing in.");
            const challenge = await this._otpService.start(data);
            this.respond(res, 200, challenge, "OTP sent to email. Please verify to complete registration.");
        } catch (error) { next(error); }
    };

    verifyOtp = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const challenge = await this._otpService.consume(req.body.challengeId, req.body.otp);
            const user = await this._userService.createVerifiedUser(challenge);
            await this.signIn(res, user, 201);
        } catch (error) { next(error); }
    };

    resendOtp = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const timing = await this._otpService.resend(req.body.challengeId);
            this.respond(res, 200, timing, "OTP resent to email.");
        } catch (error) { next(error); }
    };

    resetLink = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const user = await this._userService.findUserByEmail(req.body.email);
            if (user?.password && !user.googleId && !user.googleSubject && !user.isBlocked && !user.isAdmin) {
                const token = randomBytes(32).toString("hex");
                const link = new URL("/reset-password", process.env.CLIENT_URL);
                link.searchParams.set("token", token);
                link.searchParams.set("email", user.email);
                await this._userService.issuePasswordReset(user.id, sha256(token), new Date(Date.now() + 3600_000));
                try { await this._mailService.sendResetLink(user.email, link.toString()); }
                catch { logger.warn("Password reset email could not be sent"); }
            }
            this.respond(res, 200, null, "If the account is eligible, you’ll receive an email with a reset link.");
        } catch (error) { next(error); }
    };

    loginUser = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { email, password } = req.body;
            const user = await this._userService.findUserByEmail(email);
            const matches = await comparePassword(password, user?.password || dummyPasswordHash);
            if (!matches || !user?.password || user.googleId || user.googleSubject || user.isAdmin) {
                throw new HttpError(401, "Invalid email or password");
            }
            if (user.isBlocked) throw new HttpError(403, "User is blocked");
            await this.signIn(res, user);
        } catch (error) { next(error); }
    };

    logoutUser = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const bearer = /^Bearer ([^ ]+)$/i.exec(req.get("Authorization") || "")?.[1];
            const revoked = await Promise.all([revokeSession(bearer, false), revokeSession(req.cookies.refreshToken, true)]);
            for (const sid of new Set(revoked)) if (sid) this.sockets.disconnectAuthSession(sid);
            const { maxAge: _maxAge, ...options } = getRefreshTokenCookieOptions();
            res.clearCookie("refreshToken", options);
            this.respond(res, 200, null, "Logged out successfully");
        } catch (error) { next(error); }
    };

    private googleAuth = (register: boolean) => async (req: Request, res: Response, next: NextFunction) => {
        try {
            const identity = await verifyFirebaseGoogle(req.body.credential);
            const user = await this._userService.googleUser(identity, register);
            await this.signIn(res, user);
        } catch (error) { next(error); }
    };

    googleRegisterAuth = this.googleAuth(true);
    googleLoginAuth = this.googleAuth(false);

    refreshAccessToken = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const token = req.cookies.refreshToken;
            if (typeof token !== "string") throw new HttpError(401, "Session expired. Please sign in again.");
            const result = await refreshSession(token, req.body.userId, sid => this.sockets.disconnectAuthSession(sid));
            if (result.refreshToken) res.cookie("refreshToken", result.refreshToken, getRefreshTokenCookieOptions(result.maxAge));
            this.respond(res, 200, { accessToken: result.accessToken }, "Access token refreshed");
        } catch (error) { next(error); }
    };

    setNewPassword = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { email, password, token } = req.body;
            const userId = await this._userService.resetPassword(email, sha256(token), password);
            if (!userId) {
                throw new HttpError(400, "Invalid or expired reset link.");
            }
            this.sockets.disconnectAuthUser(userId);
            this.respond(res, 200, null, "Password has been reset successfully.");
        } catch (error) { next(error); }
    };

    searchUsers = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const { email, userId } = req.body
            const allUsers = await this._userService.searchAllUsers(email, userId)
            const userEmails = allUsers.map(user => ({ email: user.email, name: user.name, id: user._id }));

            const response = new ApiResponse(HttpStatusCode.OK, userEmails, "Users fetched successfully")
            res.status(response.statusCode).json(response)

        } catch (err) {
            next(err)
        }
    }

    updateUser = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const userId = req.user.id
            const userData = req.body
            const updatedUser = await this._userService.updateUser(userId, userData)

            const response = new ApiResponse(
                HttpStatusCode.OK,
                {
                    name: updatedUser.name,
                    email: updatedUser.email,
                    avatar: updatedUser.avatarUrl,
                    id: updatedUser._id,
                    isAdmin: updatedUser.isAdmin,
                    isPublic: updatedUser.isPublic,
                    github: updatedUser.github,
                    portfolio: updatedUser.portfolio,
                },
                "User updated successfully"
            )
            res.status(response.statusCode).json(response)

        } catch (err) {
            next(err)
        }
    }

    getUserData = async (req: Request, res: Response, next: NextFunction) => {
        try {
            const userId = req.user.id
            const updatedUser = await this._userService.getUserData(userId)

            const response = new ApiResponse(
                HttpStatusCode.OK,
                {
                    name: updatedUser.name,
                    email: updatedUser.email,
                    avatar: updatedUser.avatarUrl,
                    id: updatedUser._id,
                    isAdmin: updatedUser.isAdmin,
                    isPublic: updatedUser.isPublic,
                    github: updatedUser.github,
                    portfolio: updatedUser.portfolio,
                },
                "User data fetched successfully"
            )
            res.status(response.statusCode).json(response)

        } catch (err) {
            next(err)
        }
    }

    getContributerDetails = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const { id } = req.params

            const contributer = await this._userService.getContributorData(id)
            const response = new ApiResponse(
                HttpStatusCode.OK,
                {
                    name: contributer.name,
                    email: contributer.email,
                    avatar: contributer.avatarUrl,
                    id: contributer._id,
                    github: contributer.github,
                    portfolio: contributer.portfolio,
                    isPublic: contributer.isPublic,
                },
                "Contributer data fetched successfully"
            )
            res.status(response.statusCode).json(response)

        } catch (err) {
            next(err)
        }
    }

    updateProfileVisiblility = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const { isVisible } = req.body
            const id = req.user.id

            await this._userService.updateProfileVisiblity(id, isVisible)
            const response = new ApiResponse(HttpStatusCode.OK, null, "successfully updated profile visibility")
            res.status(response.statusCode).json(response)

        } catch (err) {
            next(err)
        }
    }

    getProfileVisibility = async (req: Request, res: Response, next: NextFunction) => {
        try {

            const { id } = req.params

            const user = await this._userService.findUserById(id)
            const result = {
                isVisible: user.isPublic
            }
            const response = new ApiResponse(HttpStatusCode.OK, result, "successfully fetched profile visibility")
            res.status(response.statusCode).json(response)

        } catch (err) {
            next(err)
        }
    }

    uploadAvatar = async (req: Request, res: Response, next: NextFunction) => {
        try {
            if (!req.file) {
                const response = new ApiResponse(HttpStatusCode.BAD_REQUEST, null, "No file uploaded")
                res.status(response.statusCode).json(response)
                return
            }

            const userId = req.user.id

            const cloudName = process.env.CLOUDINARY_CLOUD_NAME!
            const apiKey = process.env.CLOUDINARY_API_KEY!
            const apiSecret = process.env.CLOUDINARY_SECRET!

            // Build signed upload request manually to expose the real Cloudinary error body
            const timestamp = Math.floor(Date.now() / 1000).toString()
            const folder = "avatars"

            // SHA-1 signature: sign "folder=avatars&timestamp=<ts>" + api_secret
            const sigString = `folder=${folder}&timestamp=${timestamp}${apiSecret}`
            const signature = createHash("sha1").update(sigString).digest("hex")

            // Build multipart form
            const formData = new FormData()
            const blob = new Blob([new Uint8Array(req.file.buffer)], { type: req.file.mimetype })
            formData.append("file", blob, req.file.originalname || "avatar")
            formData.append("api_key", apiKey)
            formData.append("timestamp", timestamp)
            formData.append("folder", folder)
            formData.append("signature", signature)

            const uploadUrl = `https://api.cloudinary.com/v1_1/${cloudName}/image/upload`

            const axiosInstance = (await import("axios")).default
            let cloudinaryResponse: { secure_url: string }
            try {
                const res2 = await axiosInstance.post(uploadUrl, formData)
                cloudinaryResponse = res2.data
                console.log("[Cloudinary] Upload success:", cloudinaryResponse.secure_url)
            } catch (axiosErr: unknown) {
                const e = axiosErr as { response?: { status: number; data: unknown }; message?: string }
                console.error("[Cloudinary Raw Error] status:", e?.response?.status)
                console.error("[Cloudinary Raw Error] body:", JSON.stringify(e?.response?.data, null, 2))
                const errBody = e?.response?.data as { error?: { message?: string } }
                const msg = errBody?.error?.message ?? e?.message ?? "Upload failed"
                const response = new ApiResponse(HttpStatusCode.INTERNAL_SERVER_ERROR, null, `Cloudinary: ${msg}`)
                res.status(response.statusCode).json(response)
                return
            }

            const updatedUser = await this._userService.updateAvatarUrl(userId, cloudinaryResponse.secure_url)

            const response = new ApiResponse(
                HttpStatusCode.OK,
                { avatar: updatedUser.avatarUrl },
                "Avatar uploaded successfully"
            )
            res.status(response.statusCode).json(response)

        } catch (err) {
            console.error("[uploadAvatar] Unexpected error:", err)
            next(err)
        }
    }

}
