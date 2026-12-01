import assert from "node:assert/strict";
import { test } from "node:test";
import * as Y from "yjs";

function createPeer(seed: Uint8Array) {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, seed, "initial-sync");
    const updates: Uint8Array[] = [];
    doc.on("update", (update, origin) => {
        if (origin !== "remote" && origin !== "duplicate") updates.push(update);
    });
    return { doc, updates };
}

test("concurrent inserts at the same position converge without losing either edit", () => {
    const server = new Y.Doc();
    server.getText("code").insert(0, "const value = 0;");
    const seed = Y.encodeStateAsUpdate(server);
    const alice = createPeer(seed);
    const bob = createPeer(seed);

    alice.doc.getText("code").insert(6, "first-");
    bob.doc.getText("code").insert(6, "second-");

    // Model messages arriving in different orders at the relay and peers.
    Y.applyUpdate(server, bob.updates[0]);
    Y.applyUpdate(server, alice.updates[0]);
    Y.applyUpdate(alice.doc, bob.updates[0], "remote");
    Y.applyUpdate(bob.doc, alice.updates[0], "remote");

    const finalCode = server.getText("code").toString();
    assert.equal(alice.doc.getText("code").toString(), finalCode);
    assert.equal(bob.doc.getText("code").toString(), finalCode);
    assert.ok(finalCode.includes("first-"));
    assert.ok(finalCode.includes("second-"));
    assert.equal(finalCode.match(/const/g)?.length, 1);

    server.destroy();
    alice.doc.destroy();
    bob.doc.destroy();
});

test("updates remain converged when delivered out of order or more than once", () => {
    const source = new Y.Doc();
    source.getText("code").insert(0, "abc");
    const first = Y.encodeStateAsUpdate(source);
    const alice = createPeer(first);
    const bob = createPeer(first);

    alice.doc.getText("code").insert(1, "A");
    bob.doc.getText("code").insert(2, "B");

    Y.applyUpdate(alice.doc, bob.updates[0], "remote");
    Y.applyUpdate(alice.doc, bob.updates[0], "duplicate");
    Y.applyUpdate(bob.doc, alice.updates[0], "remote");

    assert.equal(alice.doc.getText("code").toString(), bob.doc.getText("code").toString());
    assert.ok(alice.doc.getText("code").toString().includes("A"));
    assert.ok(alice.doc.getText("code").toString().includes("B"));

    source.destroy();
    alice.doc.destroy();
    bob.doc.destroy();
});

test("a concurrent insertion survives an overlapping deletion and peers converge", () => {
    const source = new Y.Doc();
    source.getText("code").insert(0, "abcdef");
    const seed = Y.encodeStateAsUpdate(source);
    const alice = createPeer(seed);
    const bob = createPeer(seed);

    alice.doc.getText("code").delete(2, 2);
    bob.doc.getText("code").insert(3, "Z");

    Y.applyUpdate(alice.doc, bob.updates[0], "remote");
    Y.applyUpdate(bob.doc, alice.updates[0], "remote");

    const finalCode = alice.doc.getText("code").toString();
    assert.equal(bob.doc.getText("code").toString(), finalCode);
    assert.ok(finalCode.includes("Z"));
    assert.ok(!finalCode.includes("cd"));

    source.destroy();
    alice.doc.destroy();
    bob.doc.destroy();
});
