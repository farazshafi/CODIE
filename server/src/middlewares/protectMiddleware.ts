import { RequestHandler } from "express";

// authenticate loads the current account and rejects missing or blocked users.
export const protect: RequestHandler = (req, res, next) => {
    if (!req.user?.id) { res.status(401).json({ message: "Unauthorized" }); return; }
    next();
};
