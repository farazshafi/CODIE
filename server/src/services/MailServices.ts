import { ENV } from "../config/env";
import { HttpError } from "../utils/HttpError";
import { IMailService } from "./interface/IMailService";

export class MailService implements IMailService {

    private async sendEmail(to: string, subject: string, html: string): Promise<void> {
        if (!ENV.RESEND_API_KEY || !ENV.RESEND_FROM) {
            console.error("Resend email configuration is missing");
            throw new HttpError(500, "Email service is not configured");
        }

        let response: Response;
        try {
            response = await fetch("https://api.resend.com/emails", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${ENV.RESEND_API_KEY}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify({ from: ENV.RESEND_FROM, to, subject, html }),
            });

        } catch (error) {
            console.error("Resend email request failed:", error);
            throw new HttpError(502, "Failed to send email");
        }

        if (!response.ok) {
            const responseBody = await response.text();
            console.error(`Resend email request failed (${response.status}): ${responseBody}`);
            throw new HttpError(502, "Failed to send email");
        }
    }

    async sendMail(to: string, otp: string): Promise<void> {
        await this.sendEmail(to, "Your OTP for Codie Online Collabrative Editor", `<p>Your OTP is: <b>${otp}</b></p>`);
    }

    async sendResetLink(to: string, link: string): Promise<void> {
        await this.sendEmail(to, "Password Reset Link for Codie Online Collaborative Editor", `<p>Click the following link to reset your password: <a href="${link}">${link}</a></p>
                       <p>If this was not you, please ignore this email.</p>`);
    }

    async sendJoinRequest(to: string, requesterEmail: string, projectName: string): Promise<void> {
        await this.sendEmail(to, "New Collaboration Request on Codie Online Collaborative Editor", `<h1>Collaboration Request</h1>
                       <p>A ${requesterEmail} has requested to collaborate on the project: <b>${projectName}</b>.</p>
                       <p>Requester Email: <b>${requesterEmail}</b></p>
                       <p>Please review the request and take the necessary action.</p>
                    <p>For more details, visit: <a href="${process.env.CLIENT_URL}/dashboard">Check Notifications</a></p>`);
    }

    async sendInvitation(to: string, invitationFrom: string): Promise<void> {
        await this.sendEmail(to, "Invitation to Contribute on Codie Online Collaborative Editor", `<h1>You're Invited!</h1>
                <p>${invitationFrom} has invited you to contribute to their project on Codie Online Collaborative Editor.</p>
                <p>To accept the invitation and start collaborating, please visit the following link:</p>
                <p><a href="${process.env.CLIENT_URL}/dashboard">Accept Invitation</a></p>
                <p>If you did not expect this invitation, you can safely ignore this email.</p>`);
    }

    async sendPlanExpiryNotification(to: string, expiryDate: string): Promise<void> {
        await this.sendEmail(to, "Your Plan Expiry Notice - Codie Online Collaborative Editor", `<h1>Plan Expiry Reminder</h1>
                       <p>Your current plan is set to expire on <b>${expiryDate}</b>.</p>
                       <p>Please renew your subscription to continue enjoying uninterrupted service.</p>
                       <p>If you have already renewed, please ignore this message.</p>`);
    }

    async sendCommonEmail(to: string, subject: string, content: string): Promise<void> {
        await this.sendEmail(to, subject || "New Notification from Codie", content);
    }

}
