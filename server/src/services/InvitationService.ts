import { requireRoomAccess, requireOpenProjectRoom } from "./projectAccess";
import {entitlements} from '../services/EntitlementService';
import mongoose from "mongoose";
import { IInvitation } from "../models/InvitationModel";
import { IInvitationRepository } from "../repositories/interface/IInvitationRepository";
import { IInvitationService } from "./interface/IInvitationService";
import { HttpError } from "../utils/HttpError";
import { IMailService } from "./interface/IMailService";
import { IUserRepository } from "../repositories/interface/IUserRepository";
import { IRoomRepository } from "../repositories/interface/IRoomRepository";
import { IUserSubscriptionRepository } from "../repositories/interface/IUserSubscriptionRepository";
import { ISubscriptionRepository } from "../repositories/interface/ISubscriptionRepository";


export class InvitationService implements IInvitationService {
    constructor(
        private readonly _invitationRepository: IInvitationRepository,
        private readonly _mailService: IMailService,
        private readonly _userRepository: IUserRepository,
        private readonly _roomRepository: IRoomRepository,
        private readonly _userSubscriptionRepository: IUserSubscriptionRepository,
        private readonly _subscriptionRepository: ISubscriptionRepository,
    ) { }

    async createInvitation(senderId: string, reciverId: string, roomId: string): Promise<IInvitation> {
        try {
            const { projectId } = await requireRoomAccess(roomId, senderId, "owner");
            await requireOpenProjectRoom(projectId);
            const invitation = {
                senderId: new mongoose.Types.ObjectId(senderId),
                reciverId: new mongoose.Types.ObjectId(reciverId),
                roomId,
            }

            const isExist = await this.isInvitaionExist(reciverId, roomId)
            if (isExist) {
                throw new HttpError(400, "Already sended Invitation.");
            }

            const room = await this._roomRepository.findOne({ roomId })
            const currentContributers = room.collaborators.length - 1
            const maxContributers = (await entitlements.current(String(room.owner))).plan.maxCollaborators
            if (currentContributers >= maxContributers) {
                throw new HttpError(400, "Maximum number of collaborators reached for this room. Please upgrade your plan");
            }

            const saved = await this._invitationRepository.create(invitation);
            Promise.resolve().then(async () => {
                try {
                    const reciverMail = (await this._userRepository.findById(reciverId))?.email;
                    const senderName = (await this._userRepository.findById(senderId))?.name;
                    if (reciverMail && senderName) {
                        await this._mailService.sendInvitation(reciverMail, senderName);
                    }
                } catch (mailErr) {
                    console.error("Failed to send invitation email:", mailErr);
                }
            });

            return saved;
        } catch (error) {
            if (error instanceof HttpError) {
                throw error
            }
            console.log("Error while creating invitation", error)
            throw new HttpError(500, "Error while creating invitation")
        }

    }

    async isInvitaionExist(reciverId: string, roomId: string): Promise<boolean> {
        const isExist = await this._invitationRepository.findOne({ reciverId: new mongoose.Types.ObjectId(reciverId), roomId });
        return !!isExist;
    }

    async getAllRecivedInvitationByUserId(userId: string): Promise<IInvitation[]> {
        try {
            const data = await this._invitationRepository.getAllRecivedInvitations(userId)
            return data
        } catch (error) {
            console.log("Cannot get Recived Invitations", error)
            throw new HttpError(500, "Cannot get Recived Invitations")
        }
    }
}
