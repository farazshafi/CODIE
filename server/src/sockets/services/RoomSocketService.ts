import { requireRoomAccess, requireOpenProjectRoom, validateProjectId } from "../../services/projectAccess";
import { withProjectLock } from "../../services/projectLock";
import {entitlements} from '../../services/EntitlementService';
import { IRoomRepository } from '../../repositories/interface/IRoomRepository';
import { RequestData } from '../../types/roomTypes';
import { IUserSocketRepository } from '../repositories/interface/IUserSocketRepository';
import { IRoomSocketService } from './interface/IRoomSocketService';
import { IRequestService } from '../../services/interface/IRequestService';
import { IRequestRepository } from '../../repositories/interface/IRequestRepository';
import { ApproveInvitationResult, ApproveRequestData, ApproveUserResult, RejectUserResult } from '../../types/socketType';
import { IUserRepository } from '../../repositories/interface/IUserRepository';
import { IMailService } from '../../services/interface/IMailService';
import { IProjectRepository } from '../../repositories/interface/IProjectRepository';
import { IInvitationRepository } from '../../repositories/interface/IInvitationRepository';
import { IUserSubscriptionRepository } from '../../repositories/interface/IUserSubscriptionRepository';
import { ISubscriptionRepository } from '../../repositories/interface/ISubscriptionRepository';

export class RoomSocketService implements IRoomSocketService {
    constructor(
        private readonly _roomRepository: IRoomRepository,
        private readonly _requestService: IRequestService,
        private readonly _requestRepository: IRequestRepository,
        private readonly _userSocketRepository: IUserSocketRepository,
        private readonly _userRepository: IUserRepository,
        private readonly _mailService: IMailService,
        private readonly _projectRepository: IProjectRepository,
        private readonly _invitationRepository: IInvitationRepository,
        private readonly _userSubscriptionRepository: IUserSubscriptionRepository,
        private readonly _subscriptionRepository: ISubscriptionRepository,
    ) { }

    async handleJoinRequest(data: RequestData): Promise<{ requestId: string, ownerSocketId: string, ownerUserId?: string } | { error: string }> {
        const { roomId, userId } = data;
        if (typeof roomId !== "string" || !/^[a-f0-9]{8}$/i.test(roomId)) return { error: "Invalid room code" };

        if (typeof roomId !== "string" || !/^[a-f0-9]{8}$/i.test(roomId)) return { error: "Invalid room code" };
        return withProjectLock("join:" + userId + ":" + roomId, async () => {
        const room = await this._roomRepository.findRoomById(roomId);
        if (!room) {
            return { error: "Room not found" };
        }

        await requireOpenProjectRoom(String(room.projectId));
        const existingRequest = await this._requestRepository.findRequestByUserAndRoom(userId, roomId);
        if (existingRequest) {
            return { error: "You have already sent a request to join this room." };
        }


        const currentContributers = room.collaborators.length - 1
        const maxContributers = (await entitlements.current(String(room.owner))).plan.maxCollaborators
        if (currentContributers >= maxContributers) {
            return { error: "Room is full" }
        }

        const request = await this._requestService.createRequest({
            roomId,
            senderId: userId
        });

        const ownderId = room.owner.toString();

        // Send email asynchronously so SMTP delays/failures don't block the real-time socket response
        Promise.resolve().then(async () => {
            try {
                const getOwnderDetails = await this._userRepository.findById(ownderId);
                const sender = (await this._userRepository.findById(userId)).email;
                const projectName = (await this._projectRepository.findById((room.projectId).toString())).projectName;
                if (getOwnderDetails?.email && sender && projectName) {
                    await this._mailService.sendJoinRequest(getOwnderDetails.email, sender, projectName);
                }
            } catch (mailErr) {
                console.error("Failed to send join request email:", mailErr);
            }
        });


        const ownerSocketId = await this._userSocketRepository.getSocketId(room.owner.toString());
        return {
            requestId: request._id as string,
            ownerSocketId,
            ownerUserId: room.owner.toString()
        };
        });
    }

    async handleApproveUser(data: ApproveRequestData, actorId: string): Promise<ApproveUserResult> {
        validateProjectId(data?.requestId);
        return withProjectLock("request:" + data.requestId, async () => {
            if (typeof data.roomId !== "string") return { success: false, error: "Invalid room code" };
            const room = await this._roomRepository.findRoomById(data.roomId);
            if (!room) {
                return { success: false, error: "Room not found!" };
            }

            const request = await this._requestRepository.getRequestById(data.requestId);
            if (String(room.owner) !== actorId || !request || request.status !== "pending" || request.roomId !== data.roomId) {
                return { success: false, error: "Invalid request!" };
            }

            const projectId = String(room.projectId);
            return withProjectLock(projectId, async () => {
            await requireOpenProjectRoom(projectId);
            const requestedUser = request.senderId.toString();

            const updatedRoom = await this._roomRepository.addUserToCollabrators(
                requestedUser,
                data.roomId
            );


            await this._requestRepository.updateRequestStatus(
                "accepted",
                data.requestId,
            );

            if (!updatedRoom) {
                return { success: false, error: "Failed to update room." };
            }

            return {
                success: true,
                approvedUserId: requestedUser,
                roomId: data.roomId,
                projectId,
            };
            });
        });
    }

    async handleRejectUser(data: { requestId: string }, actorId: string): Promise<RejectUserResult> {
        validateProjectId(data?.requestId);
        return withProjectLock("request:" + data.requestId, async () => {

            const request = await this._requestRepository.getRequestById(data.requestId);
            if (!request || request.status !== "pending") return { success: false, error: "Request is no longer pending" };
            await requireRoomAccess(request.roomId, actorId, "owner");
            const requestedUser = request.senderId.toString();

            const updatedRoom = await this._requestRepository.updateRequestStatus(
                "rejected",
                data.requestId,
            );

            if (!updatedRoom) {
                return { success: false, error: "Failed to update room." };
            }

            return {
                success: true,
                rejectedUserId: requestedUser,
            };
        });
    }

    async handleApproveInvitation(data: { invitationId: string; roomId: string }, actorId: string): Promise<ApproveInvitationResult> {
        validateProjectId(data?.invitationId);
        return withProjectLock("invitation:" + data.invitationId, async () => {
            const invitation = await this._invitationRepository.findById(data.invitationId)
            if (!invitation || invitation.status !== "pending" || String(invitation.reciverId) !== actorId) {
                return { success: false, error: "Invitation is unavailable" };
            }
            const senderId = invitation.senderId.toString()
            const reciverId = invitation.reciverId.toString()
            const reciverName = (await this._userRepository.findById(reciverId)).name

            if (data.roomId !== invitation.roomId) return { success: false, error: "Invalid invitation room" };
            const { projectId } = await requireRoomAccess(invitation.roomId, senderId, "owner");
            return withProjectLock(projectId, async () => {
            await requireOpenProjectRoom(projectId);
            const addUser = await this._roomRepository.addUserToCollabrators(reciverId, invitation.roomId)
            if (!addUser) {
                return { success: false, error: "Failed to add user to collabration" }
            }

            const updatedRoom = await this._invitationRepository.updateStatus(invitation._id as string, "accepted")
            if (!updatedRoom) {
                return { success: false, error: "Failed to update room." };
            }

            return {
                success: true,
                senderId,
                roomId: invitation.roomId,
                reciverName,
                projectId,
            };
            });
        });
    }

    async handleRejectInvitation(data: { invitationId: string }, actorId: string): Promise<ApproveInvitationResult> {
        validateProjectId(data?.invitationId);
        return withProjectLock("invitation:" + data.invitationId, async () => {
            const invitation = await this._invitationRepository.findById(data.invitationId)
            if (!invitation || invitation.status !== "pending" || String(invitation.reciverId) !== actorId) {
                return { success: false, error: "Invitation is unavailable" };
            }
            const senderId = invitation.senderId.toString()
            const reciverId = invitation.reciverId.toString()

            const reciverName = (await this._userRepository.findById(reciverId)).name

            const updatedRoom = await this._invitationRepository.updateStatus(invitation._id as string, "rejected")

            if (!updatedRoom) {
                return { success: false, error: "Failed to update room." };
            }

            return {
                success: true,
                senderId,
                roomId: invitation.roomId,
                reciverName,
            };
        });
    }
}