import { NextFunction, Request, Response } from "express";
import { ClassroomExamService } from "../services/ClassroomExamService";
import { ApiResponse } from "../utils/ApiResponse";
import { examDraftSchema, examGenerationSchema, examStartSchema } from "../validation/classroomExamValidation";

const discardSchema = examDraftSchema.pick({ revision: true });

export class ClassroomExamController {
  constructor(private readonly service: ClassroomExamService) {}

  get = this.handle((req) => this.service.get(req.params.id, req.user.id));
  prepare = this.handle((req) => this.service.prepare(req.params.id, req.user.id));
  save = this.handle((req) => this.service.save(req.params.id, req.user.id, examDraftSchema.parse(req.body)));
  start = this.handle((req) => this.service.save(req.params.id, req.user.id, examStartSchema.parse(req.body), true));
  discard = this.handle((req) => this.service.discard(req.params.id, req.user.id, discardSchema.parse(req.body).revision));
  generate = this.handle((req) => this.service.generate(req.params.id, req.user.id, examGenerationSchema.parse(req.body)));

  private handle(operation: (req: Request) => Promise<unknown>) {
    return async (req: Request, res: Response, next: NextFunction) => {
      try {
        res.set("Cache-Control", "no-store");
        res.status(200).json(new ApiResponse(200, (await operation(req)) ?? null));
      } catch (error) {
        next(error);
      }
    };
  }
}
