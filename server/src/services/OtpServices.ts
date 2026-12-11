import { createHmac, randomUUID } from "crypto";
import RegistrationChallenge from "../models/OtpModel";
import { IMailService } from "./interface/IMailService";
import { UserInput } from "../validation/userValidation";
import { hashPassword } from "../utils/password";
import { generateOtp } from "../utils/generateOtp";
import { HttpError } from "../utils/HttpError";

const otpFields = (id: string, otp: string, now: number) => ({
    otpHash: createHmac("sha256", String(process.env.REFRESH_TOKEN_SECRET)).update(id + ":" + otp).digest("hex"),
    otpExpiresAt: new Date(now + 120_000),
    resendAt: new Date(now + 60_000),
});
const invalid = () => new HttpError(400, "Invalid or expired code. Resend it or restart registration.");

export class OtpService {
    constructor(private readonly mail: IMailService) { }

    async start({ name, email, password }: UserInput) {
        const challengeId = randomUUID();
        const passwordHash = await hashPassword(password);
        const otp = generateOtp();
        const now = Date.now();
        await RegistrationChallenge.create({
            challengeId, email, name, passwordHash, ...otpFields(challengeId, otp, now),
            expiresAt: new Date(now + 600_000),
        });
        try { await this.mail.sendMail(email, otp); }
        catch (error) {
            await RegistrationChallenge.deleteOne({ challengeId });
            throw error;
        }
        return { challengeId, otpExpiresAt: now + 120_000, resendAt: now + 60_000 };
    }

    async resend(challengeId: string) {
        const otp = generateOtp();
        const now = Date.now();
        const fields = otpFields(challengeId, otp, now);
        const previous = await RegistrationChallenge.findOneAndUpdate({
            challengeId, expiresAt: { $gt: new Date(now) }, resendAt: { $lte: new Date(now) }, sends: { $lt: 4 }, attempts: { $lt: 5 },
        }, { $set: fields, $inc: { sends: 1 } });
        if (!previous) throw new HttpError(429, "Wait before resending or restart registration.");
        try { await this.mail.sendMail(previous.email, otp); }
        catch (error) {
            await RegistrationChallenge.updateOne({ challengeId, otpHash: fields.otpHash }, {
                $set: { otpHash: previous.otpHash, otpExpiresAt: previous.otpExpiresAt, resendAt: previous.resendAt },
                $inc: { sends: -1 },
            });
            throw error;
        }
        return { otpExpiresAt: fields.otpExpiresAt.getTime(), resendAt: fields.resendAt.getTime() };
    }

    async consume(challengeId: string, otp: string) {
        const now = Date.now();
        const otpHash = otpFields(challengeId, otp, now).otpHash;
        const filter = { challengeId, expiresAt: { $gt: new Date(now) }, otpExpiresAt: { $gt: new Date(now) }, attempts: { $lt: 5 } };
        const challenge = await RegistrationChallenge.findOneAndDelete({ ...filter, otpHash });
        if (challenge) return challenge;
        await RegistrationChallenge.updateOne({ ...filter, otpHash: { $ne: otpHash } }, { $inc: { attempts: 1 } });
        throw invalid();
    }
}
