import { NextFunction, Request, Response } from "express";
import { IClassroomService } from "../services/interface/IClassroomService";
import { ApiResponse } from "../utils/ApiResponse";
import { HttpStatusCode } from "../utils/httpStatusCodes";

export class ClassroomController {
  constructor(private readonly service: IClassroomService) { }
  create = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.CREATED).json(new ApiResponse(HttpStatusCode.CREATED, await this.service.create(req.user.id, req.body), "Classroom created")));
  list = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.service.list(req.user.id))));
  get = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.service.get(req.params.id, req.user.id))));
  join = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.service.join(req.user.id, req.body.joinCode), "Join request processed")));
  participants = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.service.participants(req.params.id, req.user.id))));
  manageParticipant = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.service.manageParticipant(req.params.id, req.params.userId, req.user.id, req.body.action))));
  updateSettings = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.service.updateSettings(req.params.id, req.user.id, req.body))));
  leave = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => { await this.service.leave(req.params.id, req.user.id); res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, null, "Left classroom")); });
  end = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.service.end(req.params.id, req.user.id), "Classroom ended")));
  private async run(next: NextFunction, operation: () => Promise<unknown>) { try { await operation(); } catch (error) { next(error); } }
}
