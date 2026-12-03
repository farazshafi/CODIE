# Classroom media and activity verification

Verified in three isolated Chromium browser contexts, using a dedicated local MongoDB test database and the real Socket.IO/Redis transport. Cameras and microphone input were simulated by Chromium. Audio input was a generated tone; reception was checked using inbound RTP bytes, decoded video frames and nonzero audio energy.

## Fixes

- Opening a classroom no longer joins an invisible call. Teachers can configure microphone/camera before explicitly starting/joining; viewers explicitly join to watch/listen.
- Existing peers from the join acknowledgement are connected. New connections attach current microphone, camera or screen tracks, including devices enabled before joining.
- Receive-only viewer offers/answers are authorized without allowing unpermitted publishing. Sender/recipient classroom membership and active status are checked for signaling.
- Perfect negotiation handles simultaneous renegotiation. Early ICE candidates are queued until a remote description is available.
- Audio/video tracks are retained in one stable remote stream; playback has an explicit Enable sound action when browser autoplay is blocked.
- Grants/revocations rebuild media access while preserving viewer reception. Disconnects rebuild peer connections only for users who chose to join.
- Header activity shows live call counts, call-start notifications, unread chat counts and a glowing typing/message indicator. Typing is authorized on the server and expires automatically.

## Passed browser checks

- No automatic call on classroom entry.
- Teacher camera/microphone setup before joining.
- Live-call indicator in the other sessions.
- Teacher audio and decoded video received by both students.
- Camera off/on after joining.
- Authorized student audio/video received by teacher and other student.
- Typing glow, unread count and unread reset when opening chat.
- Revocation disables publishing while preserving reception.
- Forced signaling connection closure plus offline/online transition rebuilds peer connections and resumes media reception.

See checks.json for measured RTP results and the screenshots for final interface state.

## Network configuration

Local reception was verified. For restrictive NAT/firewalls across different networks, configure a TURN relay on the backend:

- CLASSROOM_TURN_URLS: comma-separated turn:/turns: URLs
- CLASSROOM_TURN_USERNAME
- CLASSROOM_TURN_CREDENTIAL

The authenticated media join response supplies ICE configuration to participants. No external TURN relay was configured or tested in this run. The existing eight-connection mesh limit remains; larger classroom calls require an SFU.
