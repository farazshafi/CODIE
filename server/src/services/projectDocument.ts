import * as Y from "yjs";
import { CollaborationSnapshotModel } from "../models/CollaborationSnapshotModel";
import { CollaborationUpdateModel } from "../models/CollaborationUpdateModel";

export function persistedYjsBytes(value: unknown): Uint8Array {
    if (value instanceof Uint8Array) return value;
    if (value && typeof (value as { value?: unknown }).value === "function") {
        return new Uint8Array((value as { value(): Uint8Array }).value());
    }
    throw new Error("Invalid persisted collaboration document");
}

// Call under the project lock when also writing or removing persisted state.
export async function loadProjectDocument(projectId: string, fallback: string) {
    const doc = new Y.Doc();
    try {
        const snapshot = await CollaborationSnapshotModel.findOne({ projectId }).lean();
        const updates = await CollaborationUpdateModel.find({ projectId }).sort({ createdAt: 1, _id: 1 }).lean();
        if (snapshot?.state) Y.applyUpdate(doc, persistedYjsBytes(snapshot.state));
        else if (fallback) {
            // A stable seed lets all replicas interpret updates to the original text.
            const localId = doc.clientID;
            doc.clientID = 1;
            doc.getText("code").insert(0, fallback);
            doc.clientID = localId;
        }
        for (const row of updates) Y.applyUpdate(doc, persistedYjsBytes(row.update));
        return { doc, updates, snapshot };
    } catch (error) {
        doc.destroy();
        throw error;
    }
}
