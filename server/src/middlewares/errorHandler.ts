import { Request, Response, NextFunction } from "express";
import { ZodError } from "zod";
import { HttpError } from "../utils/HttpError";
import { HttpStatusCode } from "../utils/httpStatusCodes";

export const errorHandler = (err: unknown, req: Request, res: Response, next: NextFunction): void => {
    if (res.headersSent) { next(err); return; }
    if (!(err instanceof ZodError) && !(err instanceof HttpError)) {
        console.error("Unhandled request error", err instanceof Error ? err.name : "UnknownError");
    }

    if (err instanceof ZodError) {
        res.status(HttpStatusCode.BAD_REQUEST).json({
            message: "Validation failed",
            errors: err.errors.map(e => ({ field: e.path.join("."), message: e.message }))
        });
    } else if (err instanceof HttpError) {
        res.status(err.statusCode).json({ message: err.message });
    } else {
        res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json({ message: "Internal Server Error" });
    }
};
