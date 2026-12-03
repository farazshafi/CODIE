import { NextFunction, Request, Response } from "express";
import { ClassroomWorkspaceService } from "../services/ClassroomWorkspaceService";
import { ClassroomExecutionService } from "../services/ClassroomExecutionService";
import { ApiResponse } from "../utils/ApiResponse";
import { HttpStatusCode } from "../utils/httpStatusCodes";
import { ClassroomMessageService } from "../services/ClassroomMessageService";

export class ClassroomWorkspaceController {
  constructor(private readonly workspace: ClassroomWorkspaceService, private readonly execution: ClassroomExecutionService, private readonly messages: ClassroomMessageService) { }
  get = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.workspace.get(req.params.id, req.user.id))));
  execute = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.execution.execute(req.params.id, req.user.id), "Execution completed")));
  getPractice = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.workspace.getPractice(req.params.id, req.user.id))));
  savePractice = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.workspace.savePractice(req.params.id, req.user.id, req.body.code))));
  executePractice = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.execution.executePractice(req.params.id, req.user.id), "Practice execution completed")));
  output = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => {
    const result = await this.workspace.get(req.params.id, req.user.id);
    res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, { latestExecution: result.workspace.latestExecution || null }));
  });
  permission = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.workspace.setPermission(req.params.id, req.user.id, req.params.userId, req.body.workspacePermission))));
  bulkPermission = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.workspace.setManyPermissions(req.params.id, req.user.id, req.body.userIds, req.body.workspacePermission))));
  resetPermissions = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.workspace.resetPermissions(req.params.id, req.user.id))));
  mediaPermission = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.workspace.setMediaPermission(req.params.id, req.user.id, req.params.userId, req.body.source, req.body.allowed))));
  listMessages = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.OK).json(new ApiResponse(HttpStatusCode.OK, await this.messages.list(req.params.id, req.user.id))));
  sendMessage = async (req: Request, res: Response, next: NextFunction) => this.run(next, async () => res.status(HttpStatusCode.CREATED).json(new ApiResponse(HttpStatusCode.CREATED, await this.messages.send(req.params.id, req.user.id, req.body.content))));
  private async run(next: NextFunction, operation: () => Promise<unknown>) { try { await operation(); } catch (error) { next(error); } }
}
