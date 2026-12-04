import { RequestHandler } from "express";
import { authenticateSession } from "../services/UserSessions";
import { HttpError } from "../utils/HttpError";

export const authenticate: RequestHandler = async (req, res, next) => {
    const match = /^Bearer ([^ ]+)$/i.exec(req.get("Authorization") || "");
    if (!match) { res.status(401).json({ message: "Unauthorized" }); return; }
    try {
        req.user = await authenticateSession(match[1]);
        next();
    } catch (error) {
        if (error instanceof HttpError) next(error);
        else next(new HttpError(503, "Authentication temporarily unavailable"));
    }
};
