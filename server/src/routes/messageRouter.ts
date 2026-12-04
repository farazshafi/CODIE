import { authenticate } from "../middlewares/authenticate";
import { protect } from "../middlewares/protectMiddleware";
import { Router } from "express";
import { messageController } from "../container";

const messageRouter = Router();
messageRouter.use(authenticate, protect);

messageRouter.get("/:roomId", messageController.getByRoomId);
messageRouter.post("/", messageController.createMessage);

export default messageRouter