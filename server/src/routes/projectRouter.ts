import { Router } from 'express';
import { validate } from '../middlewares/validate';
import { createProjectSchema } from '../validation/projectValidation';
import { authenticate } from '../middlewares/authenticate';
import { updateCodeSchema } from '../validation/editorValidation';
import { projectController } from '../container';
import { isPrivate } from '../middlewares/isPrivate';

const projectRouter = Router();

projectRouter.post('/create_project', authenticate, validate(createProjectSchema), projectController.createProject);
projectRouter.delete('/delete_project/:id', authenticate, projectController.deleteProject);
projectRouter.get('/project_by_room_id/:roomId', authenticate, projectController.getProjectByRoomId);
projectRouter.put("/save_code", authenticate, validate(updateCodeSchema), projectController.saveCode)
projectRouter.get("/get_code/:id", authenticate, projectController.getSavedCode)
projectRouter.put("/collaboration/:id", authenticate, projectController.setCollaborationEnabled)
projectRouter.get("/get_used_languages/:userId", authenticate, isPrivate, projectController.getUsedLangauges)
projectRouter.get("/get_projects", authenticate, projectController.getProjects)
projectRouter.get("/get_contributed_projects/:userId", authenticate, isPrivate, projectController.getContributedProjects)
projectRouter.get("/get_contributor_details/:userId", authenticate, isPrivate, projectController.getContributorDeatils)
projectRouter.get("/get_projects_details/:userId", authenticate, isPrivate, projectController.getProjectsByUserId)

export default projectRouter
