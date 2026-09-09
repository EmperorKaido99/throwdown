import { describe, expect, it } from "vitest";
import { MAX_PEERS_PER_ROOM } from "../../src/net/protocol.ts";
import { RoomRegistry } from "./rooms.ts";

describe("RoomRegistry", () => {
  it("creates a room with the creator as its sole occupant", () => {
    const reg = new RoomRegistry(() => "AAAA");
    const room = reg.create("p1");
    expect(room).toBe("AAAA");
    expect(reg.roomOf("p1")).toBe("AAAA");
    expect(reg.peersWith("p1")).toEqual([]);
  });

  it("lets a second peer join by code, and tells each about the other", () => {
    const reg = new RoomRegistry(() => "AAAA");
    reg.create("p1");
    const result = reg.join("p2", "AAAA");
    expect(result).toEqual({ ok: true, room: "AAAA", peers: ["p1"] });
    expect(reg.peersWith("p1")).toEqual(["p2"]);
    expect(reg.peersWith("p2")).toEqual(["p1"]);
  });

  it("rejects a join to a room that does not exist", () => {
    const reg = new RoomRegistry();
    const result = reg.join("p1", "ZZZZ");
    expect(result).toEqual({ ok: false, reason: "room-not-found" });
  });

  it(`rejects a join once the room holds ${MAX_PEERS_PER_ROOM} peers`, () => {
    const reg = new RoomRegistry(() => "AAAA");
    reg.create("p1");
    reg.join("p2", "AAAA");
    const result = reg.join("p3", "AAAA");
    expect(result).toEqual({ ok: false, reason: "room-full" });
  });

  it("rejects a peer joining while already in a room", () => {
    const reg = new RoomRegistry();
    reg.create("p1"); // random code, doesn't matter here
    const otherCode = new RoomRegistry(() => "BBBB").create("p2");
    // p1 is already in a room (from the first registry's create call above,
    // same registry instance) — join must be rejected regardless of target.
    const result = reg.join("p1", otherCode);
    expect(result).toEqual({ ok: false, reason: "already-in-room" });
  });

  it("retries on a room-code collision instead of overwriting the room", () => {
    let calls = 0;
    // First call collides with the room already created below, second call
    // succeeds.
    const reg = new RoomRegistry(() => (++calls === 1 ? "AAAA" : "BBBB"));
    reg.create("first"); // consumes "AAAA"
    calls = 0; // reset so the next create() sees the same sequence
    const second = reg.create("second");
    expect(second).toBe("BBBB");
    expect(reg.roomOf("first")).toBe("AAAA");
    expect(reg.roomOf("second")).toBe("BBBB");
  });

  it("removes a leaving peer and reports who is left behind", () => {
    const reg = new RoomRegistry(() => "AAAA");
    reg.create("p1");
    reg.join("p2", "AAAA");
    const remaining = reg.leave("p1");
    expect(remaining).toEqual(["p2"]);
    expect(reg.roomOf("p1")).toBeUndefined();
    expect(reg.peersWith("p2")).toEqual([]);
  });

  it("deletes an empty room once its last occupant leaves", () => {
    const reg = new RoomRegistry(() => "AAAA");
    reg.create("p1");
    expect(reg.roomCount).toBe(1);
    reg.leave("p1");
    expect(reg.roomCount).toBe(0);
    // The code is free again.
    const result = reg.join("p2", "AAAA");
    expect(result).toEqual({ ok: false, reason: "room-not-found" });
  });

  it("leaving a peer that is in no room is a harmless no-op", () => {
    const reg = new RoomRegistry();
    expect(reg.leave("nobody")).toEqual([]);
  });

  it("creating again for a peer already in a room moves them, not duplicates", () => {
    let calls = 0;
    const reg = new RoomRegistry(() => (++calls === 1 ? "AAAA" : "BBBB"));
    reg.create("p1");
    const second = reg.create("p1");
    expect(second).toBe("BBBB");
    expect(reg.roomOf("p1")).toBe("BBBB");
    expect(reg.roomCount).toBe(1); // "AAAA" was cleaned up, not left dangling
  });
});
