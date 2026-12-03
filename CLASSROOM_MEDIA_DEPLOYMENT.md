# Classroom media on LiveKit Cloud

Vercel serves the classroom UI. Render checks classroom membership, issues short-lived join tokens, and manages SFU rooms and permissions. Browsers connect directly to LiveKit Cloud for microphone, camera, and screen sharing. Classroom chat and personal project calls continue through their existing paths.

## Setup

1. Create a LiveKit Cloud project on the free **Build** plan and generate an API key and secret.
2. In LiveKit Cloud project settings, **turn off Automatically create rooms on participant join**. CODIE creates rooms explicitly. This setting prevents an earlier join token from reopening a room after the teacher ends the classroom. [LiveKit room settings](https://docs.livekit.io/intro/basics/rooms-participants-tracks/rooms/#automatic-room-creation)
3. Set these values on the existing Render API service and redeploy.

| Render variable | Value |
| --- | --- |
| `LIVEKIT_URL` | The Cloud project WebSocket URL, for example `wss://your-project.livekit.cloud` |
| `LIVEKIT_API_KEY` | The LiveKit Cloud API key |
| `LIVEKIT_API_SECRET` | The matching secret |
| `CLASSROOM_MEDIA_MAX_PARTICIPANTS` | Optional room guard. Defaults to 8, including the teacher. |

4. In LiveKit Cloud webhooks, register `https://<render-api-domain>/api/livekit/webhook` and select the same signing key used on Render. CODIE authenticates the raw request body. The classroom socket updates the call indicator after verified joins and departures. Signed webhooks reconcile activity and permissions, including abrupt disconnects. [LiveKit webhooks](https://docs.livekit.io/intro/basics/rooms-participants-tracks/webhooks-events/)
5. On Vercel, keep `NEXT_PUBLIC_API_BASE_URL=https://<render-api-domain>/api` and `NEXT_PUBLIC_SOCKET_URL=https://<render-api-domain>`. Vercel needs no LiveKit variables. Set Render's `CLIENT_URL` to the Vercel deployment origin. [Existing Render and Vercel settings](DEPLOYMENT_VERCEL_RENDER.md)

## Free tier

Build currently includes 5,000 WebRTC participant-minutes and 50 GB of downstream transfer per month, with a 100-participant concurrency limit across rooms. A 30-minute call with eight connected users consumes about 240 participant-minutes. The plan applies hard caps, so media requests can fail once allowances are used. Check Usage and limits in the LiveKit dashboard. Keep the eight-person room guard until a larger classroom has been validated. [LiveKit pricing](https://livekit.com/pricing) · [Quotas and limits](https://docs.livekit.io/deploy/admin/quotas-and-limits/)

## Verify after deployment

- Join with a teacher and a student. Check microphone, camera, and screen share. The student should receive media immediately and publish only after the teacher grants permission.
- Revoke publishing while the student is sharing. Their tracks should stop and the student should rejoin as a viewer after a brief reconnect. A cached publisher token should be rejected.
- Reconnect after briefly going offline. Remove the student and confirm both cached-token replay and a fresh CODIE join fail.
- End the classroom. Confirm connected users are disconnected and an old token cannot reopen the room.
- Confirm personal project communication still works and LiveKit reports the signed webhook as delivered.
