import { RequestData } from "../../../types/roomTypes";
import { ApproveInvitationResult, ApproveRequestData, ApproveUserResult, RejectUserResult } from "../../../types/socketType";



export interface IRoomSocketService {
    handleJoinRequest(data: RequestData): Promise<{ requestId: string, ownerSocketId: string, ownerUserId?: string } | { error: string }>;
    handleApproveUser(data: ApproveRequestData, actorId: string): Promise<ApproveUserResult>;
    handleRejectUser(data: { requestId: string }, actorId: string): Promise<RejectUserResult>;
    handleApproveInvitation(data: { invitationId: string, roomId: string }, actorId: string): Promise<ApproveInvitationResult>
    handleRejectInvitation(data: { invitationId: string }, actorId: string): Promise<ApproveInvitationResult>
}