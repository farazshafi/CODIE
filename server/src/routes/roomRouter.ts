import { Router } from "express";
import { validate } from "../middlewares/validate";
import { checkPermissionSchema, createRoomSchema, remove_from_project_Schema, updateRoleSchema } from "../validation/roomValidation";
import { authenticate } from "../middlewares/authenticate";
import { roomController } from "../container";
import { isPrivate } from "../middlewares/isPrivate";


const roomRouter = Router()

roomRouter.post("/create_room", authenticate, validate(createRoomSchema), roomController.createRoom)
roomRouter.get("/get_room/:projectId", authenticate, roomController.getRoomByProjectId)
roomRouter.get("/get_contributers/:projectId", authenticate, roomController.getContributers)
roomRouter.post("/update_role", authenticate, validate(updateRoleSchema), roomController.updateRole)
roomRouter.post("/ceck_permission_to_edit", authenticate, validate(checkPermissionSchema), roomController.checkPermission)
roomRouter.put("/remove_from_project", authenticate, validate(remove_from_project_Schema), roomController.removeUserFromContributers)
roomRouter.get("/get_all_contributers", authenticate, roomController.getAllContributorsForUser)
roomRouter.get("/contributed_Projects_graph/:userId", authenticate, isPrivate, roomController.getContributedProjectsGraph)
roomRouter.get("/recent_contributed_projects/:userId", authenticate, isPrivate, roomController.getRecentContributonProjects)

export default roomRouter