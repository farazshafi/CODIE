# Module 2 synchronization investigation

## Confirmed causes and fixes

- Monaco received a literal `readOnly: true` option on every render. The editor now derives read-only state from the current synchronized permission, classroom status, connection and completed workspace subscription.
- Permission events changed Monaco imperatively but left stale viewer state in React. Individual, selected-student and reset events now update the permission state; the participant panel also refreshes on permission events.
- Socket instances were published through a ref, which did not reliably notify consumers on initialization or replacement. The provider now publishes its socket through React state.
- Server connection handling waited for Redis user registration before installing event handlers. Clients could emit a workspace join during that gap. Handlers are now installed synchronously.
- Workspace joins and leaves could interleave during initialization/reconnection. Per-socket serialization preserves their ordering and returns operation failures through acknowledgements.
- Workspace joins used `classroom:workspace:<id>` while the Redis relay broadcast to `classroom:<id>`. Code and awareness now broadcast to the workspace room.
- The Redis relay sent binary updates but the classroom client decoded base64 strings. Classroom updates now use base64 consistently.
- MongoDB lean snapshot and update-log queries return BSON Binary. Constructing a Uint8Array directly from that object produced empty data and prevented loading persisted Yjs documents. A shared decoder now supports BSON Binary and Buffer in all restore/snapshot paths.
- Windows Monaco line endings shifted Y.Text offsets. The model is populated and switched to LF before binding. Switching line endings after binding is also unsafe: Monaco emits a replacement event, creating private Yjs edits in a read-only viewer. Initialization now completes before Yjs listeners attach.
- Document binding was tied to socket lifecycle and complete sync objects. It now has its own lifecycle tied to the Monaco editor; output/permission changes do not destroy it.

## Resulting flow

1. Load workspace metadata through the authorized REST endpoint.
2. Join the authenticated classroom workspace socket room and receive persisted Yjs state plus current permissions.
3. Prepare the Monaco model with LF line endings, bind it once to the classroom Y.Text, and enable editing only after synchronization and permission checks.
4. Monaco changes produce Yjs updates; authorized local updates are base64 encoded and sent through Socket.IO.
5. The server validates membership, active classroom, current teacher/editor permission, payload and rate limit. Updates are applied to the shared document and queued through the existing MongoDB update/snapshot persistence mechanism.
6. Redis publishes the update to all server instances. Each instance applies it and emits base64 into the authorized workspace room.
7. Clients apply the update with a remote origin; MonacoBinding updates the editor without sending an echo.
8. Reconnection rejoins and obtains current state/permissions. Permission changes update the editor state; the server independently checks every write.

## Verification on 1 December 2026

A fresh classroom was exercised in three isolated Chromium browser contexts: one teacher, Student A and Student B. The running Next.js client was tested against an isolated local MongoDB test database and the real Redis transport, using a dedicated backend process. Application authentication, membership, APIs, Monaco, Yjs, Socket.IO and Redis were exercised without mocking these paths.

Passed: teacher insertion, replacement and deletion; default student read-only state; individual grants to A and B through the teacher UI; edits from each authorized student reaching both other sessions; revocation of A; subsequent teacher editing; refresh of A restoring code and viewer permission; subsequent B editing reaching all three sessions. A separate real socket request from revoked A was rejected for lack of editing permission.

Screenshots and the browser result are in `artifacts/classroom-sync/`. The browser run reported no uncaught page errors. The local test database contains disposable fixture accounts only.

The server suite includes regression checks for BSON snapshot/update decoding and the classroom Redis relay room/base64 contract, alongside existing permission, execution, communication and Yjs convergence checks.
