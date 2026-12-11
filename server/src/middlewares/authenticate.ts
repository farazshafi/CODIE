import { RequestHandler } from "express";
import { authenticateSession } from "../services/UserSessions";
import { HttpError } from "../utils/HttpError";

export const authenticate: RequestHandler = async (req, res, next) => {
    const authorization = req.get("Authorization") || "";
    const [scheme, token, extra] = authorization.split(" ");
    if (scheme.toLowerCase() !== "bearer" || !token || extra !== undefined) {
        res.status(401).json({ message: "Unauthorized" });
        return;
    }
    try {
        req.user = await authenticateSession(token);
        next();
    } catch (error) {
        if (error instanceof HttpError) next(error);
        else next(new HttpError(503, "Authentication temporarily unavailable"));
    }
};
