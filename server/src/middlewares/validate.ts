import { Request, Response, NextFunction } from "express";
import { ZodSchema } from "zod";

export const validate = (schema: ZodSchema<unknown>, useParsedBody = false) =>
    (req: Request, res: Response, next: NextFunction) => {
        try {
            const parsed = schema.parse(req.body);
            if (useParsedBody) req.body = parsed;
            next();
        } catch (error) {
            next(error);
        }
    };
