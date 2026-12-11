

import { Router } from "express"
import { validate } from "../middlewares/validate"
import { createInvitationValidation } from "../validation/invitationValidation"
import { invitationController } from "../container"
import { authenticate } from "../middlewares/authenticate"

const invitationRouter = Router()

invitationRouter.post("/create-invitation", authenticate, validate(createInvitationValidation), invitationController.createInvitation)
invitationRouter.get("/recived-invitation/:userId", authenticate, invitationController.getRecivedInvitation)

export default invitationRouter