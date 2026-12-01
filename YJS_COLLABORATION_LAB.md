# Yjs collaborative editing

## Rollout

Regular editor collaboration is opt-in per project. Set `YJS_COLLABORATION_ENABLED=true` on every backend instance, then enable a project through the owner-only API:

```http
PUT /api/project/collaboration/<projectId>
Authorization: Bearer <access token>
Content-Type: application/json

{"enabled": true}
```

Disable with `{"enabled": false}`. The project must be saved to MongoDB before switching modes. While enabled, legacy full-text saves and range-based `code-delta` events are rejected to prevent overwriting the shared Yjs document.

The isolated `/collaboration-lab/<projectId>` route remains available only when `YJS_COLLABORATION_LAB_ENABLED=true` and is intended for experiments.

## Data and delivery flow

1. The server loads the project's Yjs snapshot and the update records newer than the snapshot. If neither exists, it seeds the document from `Project.projectCode`.
2. The editor binds Monaco to the shared Yjs text. Monaco changes produce CRDT updates; the client sends those binary updates as `collab:update` over the authenticated Socket.IO connection.
3. The server checks project membership and edit role, applies the update to its hot in-memory document, queues it for a one-second MongoDB batch, and publishes it to Redis Pub/Sub.
4. Each backend instance applies relayed updates to its local Y.Doc and emits them only to its local Socket.IO room. Socket.IO's Redis adapter is not used for this event to avoid double delivery.
5. Every five minutes, or after 1,000 updates / 4 MB, the server builds a snapshot from durable MongoDB state, stores it, removes update rows represented by that snapshot, and updates `Project.projectCode` for existing readers.

For cursors and selections, the regular Yjs editor uses the separate Awareness protocol. Owners and editors publish their relative selection through `collab:awareness-update`; the server checks the client session, replaces display identity with the authenticated user's name and server-assigned color, then relays the temporary state through Redis Pub/Sub. Viewers receive editor presence but cannot publish it. Awareness is removed on permission loss, project leave, or disconnect and is never stored in MongoDB. Projects using the legacy editor continue using the existing line-and-column cursor events.

MongoDB stores `CollaborationSnapshot` and `CollaborationUpdate` records; Redis carries live updates between backend processes and continues to store existing role/socket metadata. Redis is not the durable source of document content. Expected durability window is approximately one second of unflushed edits if the originating process fails.

## Operating notes

- Enable the server flag consistently across all replicas before enabling a project. Each replica must have the existing Socket.IO Redis adapter and the collaboration Pub/Sub subscriber connected.
- If MongoDB cannot accept a batch, the in-process pending batch is retained and retried on the next flush tick; clients receive a collaboration error if Redis publishing fails.
- Snapshot compaction uses a cutoff timestamp: updates newer than the snapshot cutoff remain in the log and are replayed during recovery.
- Monitor Mongo update flush errors, Redis subscriber/publisher errors, snapshot duration, and recovery log size. The current implementation has no user-facing version history; snapshots are recovery checkpoints.
