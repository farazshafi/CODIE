import mongoose, { Schema } from "mongoose";

const schema = new Schema({
    challengeId: { type: String, required: true, unique: true },
    email: { type: String, required: true },
    name: { type: String, required: true },
    passwordHash: { type: String, required: true },
    otpHash: { type: String, required: true },
    attempts: { type: Number, default: 0 },
    sends: { type: Number, default: 1 },
    otpExpiresAt: { type: Date, required: true },
    resendAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true, expires: 0 },
});

export default mongoose.model("RegistrationChallenge", schema);
