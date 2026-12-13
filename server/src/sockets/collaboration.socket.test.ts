import assert from "node:assert/strict";
import http from "node:http";
import { test } from "node:test";
import { AddressInfo } from "node:net";
import { io as createClient, Socket as ClientSocket } from "socket.io-client";
import { Server } from "socket.io";
import { SocketEventPublisher } from "./SocketEventPublisher";
import * as Y from "yjs";
import redis from "../config/redis";
import { EditorEvents } from "./events/EditorEvents";
import { YjsCollaborationEvents } from "./events/YjsCollaborationEvents";
import { CollaborationDocumentManager } from "./CollaborationDocumentManager";
import { IEditorService } from "./services/interface/IEditorService";

const projectId = "507f1f77bcf86cd799439011";
const remoteOrigin = "received-yjs-update";

function waitForEvent<T>(socket: ClientSocket, eventName: string, timeoutMs = 5000): Promise<T> {
    return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
            socket.off(eventName, onEvent);
            reject(new Error(`Timed out waiting for ${eventName}`));
        }, timeoutMs);
        const onEvent = (data: T) => {
            clearTimeout(timeout);
            resolve(data);
        };
        socket.once(eventName, onEvent);
    });
}

function connectClient(url: string, userId: string): Promise<ClientSocket> {
    const socket = createClient(url, {
        autoConnect: false,
        transports: ["websocket"],
        auth: { token: userId },
    });
    const connected = waitForEvent<void>(socket, "connect");
    socket.connect();
    return connected.then(() => socket);
}

async function joinAndSync(socket: ClientSocket, role: string): Promise<SyncState> {
    const joined = new Promise<{ ok: boolean; role?: string; error?: string }>(resolve => {
        socket.emit("join-project", { projectId }, resolve);
    });
    const ack = await joined;
    assert.equal(ack.ok, true, ack.error);
    assert.equal(ack.role, role);

    const synced = waitForEvent<SyncState>(socket, "collab:sync-state");
    socket.emit("collab:request-sync", { projectId });
    return synced;
}

interface SyncState {
    projectId: string;
    state: Uint8Array | ArrayBuffer | number[];
    language: string;
}

test("Socket.io collaboration syncs concurrent edits and rejects a viewer update", async () => {
    delete process.env.YJS_COLLABORATION_ENABLED;
    delete process.env.YJS_COLLABORATION_LAB_ENABLED;
    const originalHgetall = redis.hgetall;
    const originalHset = redis.hset;
    const originalExpire = redis.expire;
    const originalGet = redis.get;
    const originalSet = redis.set;
    const originalPublish = redis.publish;
    redis.hgetall = (async () => ({})) as typeof redis.hgetall;
    redis.hset = (async () => 1) as typeof redis.hset;
    redis.expire = (async () => 1) as typeof redis.expire;
    redis.get = (async () => null) as typeof redis.get;
    redis.set = (async () => "OK") as typeof redis.set;
    redis.publish = (async () => 1) as typeof redis.publish;

    const roles: Record<string, "owner" | "editor" | "viewer"> = {
        teacher: "owner",
        studentA: "editor",
        studentB: "editor",
        observer: "viewer",
    };
    const onlineUsers = new Set<string>();
    const editorService = {
        getProjectRole: async (_project: string, userId: string) => roles[userId] || null,
        getCachedProjectRole: async (_project: string, userId: string) => roles[userId] || null,
        cacheProjectRole: async () => undefined,
        joinRoom: async (_project: string, userId: string) => {
            onlineUsers.add(userId);
            return [...onlineUsers];
        },
        leaveRoom: async (_project: string, userId: string) => {
            onlineUsers.delete(userId);
            return [...onlineUsers];
        },
    } as unknown as IEditorService;
    const httpServer = http.createServer();
    const io = new Server(httpServer, { cors: { origin: "*" } });
    const sharedDoc = new Y.Doc();
    sharedDoc.getText("code").insert(0, "const value = 0;");
    const documentManager = {
        isProjectEnabled: async () => false,
        syncProject: async () => ({ state: Y.encodeStateAsUpdate(sharedDoc), language: "javascript" }),
        getAwarenessState: async () => new Uint8Array(),
        acceptUpdate: async (_id: string, update: Uint8Array) => {
            Y.applyUpdate(sharedDoc, update);
            io.to(projectId).emit("collab:update", { projectId, update });
        },
    } as unknown as CollaborationDocumentManager;
    const handlers = [
        new EditorEvents(editorService, async (_id, operate) => operate()),
        new YjsCollaborationEvents(editorService, documentManager),
    ];

    io.use((socket, next) => {
        const userId = socket.handshake.auth.token;
        if (typeof userId !== "string" || !roles[userId]) return next(new Error("unauthorized"));
        socket.data.userId = userId;
        socket.data.userName = userId;
        next();
    });
    io.on("connection", socket => handlers.forEach(handler => handler.register(socket)));

    let alice: ClientSocket | undefined;
    let aliceReconnect: ClientSocket | undefined;
    let bob: ClientSocket | undefined;
    let viewer: ClientSocket | undefined;
    let aliceDoc: Y.Doc | undefined;
    let bobDoc: Y.Doc | undefined;
    let viewerDoc: Y.Doc | undefined;

    try {
        await new Promise<void>(resolve => httpServer.listen(0, "127.0.0.1", resolve));
        const address = httpServer.address() as AddressInfo;
        const url = `http://127.0.0.1:${address.port}`;

        alice = await connectClient(url, "teacher");
        bob = await connectClient(url, "studentB");
        const [aliceState, bobState] = await Promise.all([
            joinAndSync(alice, "owner"),
            joinAndSync(bob, "editor"),
        ]);

        aliceDoc = new Y.Doc();
        bobDoc = new Y.Doc();
        Y.applyUpdate(aliceDoc, Uint8Array.from(aliceState.state as Uint8Array));
        Y.applyUpdate(bobDoc, Uint8Array.from(bobState.state as Uint8Array));

        aliceDoc.on("update", (update, origin) => {
            if (origin !== remoteOrigin) alice?.emit("collab:update", { projectId, update });
        });
        bobDoc.on("update", (update, origin) => {
            if (origin !== remoteOrigin) bob?.emit("collab:update", { projectId, update });
        });
        alice.on("collab:update", (payload: { update: Uint8Array }) => Y.applyUpdate(aliceDoc!, payload.update, remoteOrigin));
        bob.on("collab:update", (payload: { update: Uint8Array }) => Y.applyUpdate(bobDoc!, payload.update, remoteOrigin));

        aliceDoc.getText("code").insert(6, "alpha-");
        bobDoc.getText("code").insert(6, "beta-");
        const convergenceDeadline = Date.now() + 2000;
        while (aliceDoc.getText("code").toString() !== bobDoc.getText("code").toString() && Date.now() < convergenceDeadline) {
            await new Promise(resolve => setTimeout(resolve, 10));
        }

        const mergedCode = aliceDoc.getText("code").toString();
        assert.equal(bobDoc.getText("code").toString(), mergedCode);
        assert.ok(mergedCode.includes("alpha-"));
        assert.ok(mergedCode.includes("beta-"));

        const disconnected = waitForEvent<string>(alice, "disconnect");
        alice.disconnect();
        await disconnected;
        aliceReconnect = await connectClient(url, "studentA");
        const resumedState = await joinAndSync(aliceReconnect, "editor");
        const resumedDoc = new Y.Doc();
        Y.applyUpdate(resumedDoc, Uint8Array.from(resumedState.state as Uint8Array));
        assert.equal(resumedDoc.getText("code").toString(), mergedCode);
        resumedDoc.destroy();

        viewer = await connectClient(url, "observer");
        const viewerState = await joinAndSync(viewer, "viewer");
        viewerDoc = new Y.Doc();
        Y.applyUpdate(viewerDoc, Uint8Array.from(viewerState.state as Uint8Array));
        const serverDoc = sharedDoc;
        const beforeRejectedWrite = serverDoc.getText("code").toString();
        const rejected = waitForEvent<{ message: string }>(viewer, "collaboration-error");
        viewerDoc.getText("code").insert(0, "forbidden-");
        viewer.emit("collab:update", { projectId, update: Y.encodeStateAsUpdate(viewerDoc) });
        const rejection = await rejected;
        assert.match(rejection.message, /permission/);
        assert.equal(serverDoc.getText("code").toString(), beforeRejectedWrite);
    } finally {
        alice?.disconnect();
        aliceReconnect?.disconnect();
        bob?.disconnect();
        viewer?.disconnect();
        await new Promise<void>(resolve => io.close(() => resolve()));
        aliceDoc?.destroy();
        bobDoc?.destroy();
        viewerDoc?.destroy();
        redis.hgetall = originalHgetall;
        redis.hset = originalHset;
        redis.expire = originalExpire;
        redis.get = originalGet;
        redis.set = originalSet;
        redis.publish = originalPublish;
        sharedDoc.destroy();
        redis.disconnect();
    }
});


test("enabling sharing notifies editors without removing room memberships", () => {
    const events: unknown[] = [];
    const publisher = new SocketEventPublisher();
    publisher.attach({
        to: () => ({ emit: (event: string, data: unknown) => events.push({ event, data }) }),
    } as unknown as Server);
    publisher.enableProjectSharing(projectId);
    assert.deepEqual(events, [{ event: "project:collaboration-enabled", data: { projectId } }]);
});
