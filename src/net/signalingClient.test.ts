import { describe, expect, it, vi } from "vitest";
import { SignalingClient, type WebSocketLike } from "./signalingClient.ts";

/** A fake socket that records what was sent and lets a test push messages in
 * as if the server had replied, without a real WebSocket or server. */
function fakeSocket() {
  const sent: unknown[] = [];
  const listeners: Record<string, ((ev?: { data: string }) => void)[]> = {};
  const socket: WebSocketLike = {
    send: (data: string) => sent.push(JSON.parse(data)),
    close: vi.fn(),
    addEventListener: (type, listener) => {
      (listeners[type] ??= []).push(listener as (ev?: { data: string }) => void);
    },
  };
  return {
    socket,
    sent,
    emitOpen: () => listeners.open?.forEach((l) => l()),
    emitMessage: (msg: unknown) =>
      listeners.message?.forEach((l) => l({ data: JSON.stringify(msg) })),
    emitRawMessage: (raw: string) =>
      listeners.message?.forEach((l) => l({ data: raw })),
  };
}

describe("SignalingClient", () => {
  it("sends a normalized-shape create message", () => {
    const fake = fakeSocket();
    const client = new SignalingClient("ws://x", {}, () => fake.socket);
    client.create();
    expect(fake.sent).toEqual([{ type: "create" }]);
  });

  it("uppercases and trims a room code before sending join", () => {
    const fake = fakeSocket();
    const client = new SignalingClient("ws://x", {}, () => fake.socket);
    client.join(" ab3d ");
    expect(fake.sent).toEqual([{ type: "join", room: "AB3D" }]);
  });

  it("dispatches each server message type to its own handler", () => {
    const fake = fakeSocket();
    const onCreated = vi.fn();
    const onJoined = vi.fn();
    const onPeerJoined = vi.fn();
    const onPeerLeft = vi.fn();
    const onSignal = vi.fn();
    const onError = vi.fn();
    new SignalingClient(
      "ws://x",
      { onCreated, onJoined, onPeerJoined, onPeerLeft, onSignal, onError },
      () => fake.socket
    );

    fake.emitMessage({ type: "created", room: "AAAA", you: "p1" });
    expect(onCreated).toHaveBeenCalledWith("AAAA", "p1");

    fake.emitMessage({ type: "joined", room: "AAAA", you: "p2", peers: ["p1"] });
    expect(onJoined).toHaveBeenCalledWith("AAAA", "p2", ["p1"]);

    fake.emitMessage({ type: "peer-joined", peer: "p2" });
    expect(onPeerJoined).toHaveBeenCalledWith("p2");

    fake.emitMessage({ type: "peer-left", peer: "p2" });
    expect(onPeerLeft).toHaveBeenCalledWith("p2");

    const data = { kind: "ice", candidate: { candidate: "x" } } as const;
    fake.emitMessage({ type: "signal", from: "p1", data });
    expect(onSignal).toHaveBeenCalledWith("p1", data);

    fake.emitMessage({ type: "error", reason: "room-full" });
    expect(onError).toHaveBeenCalledWith("room-full");
  });

  it("calls onOpen when the socket opens", () => {
    const fake = fakeSocket();
    const onOpen = vi.fn();
    new SignalingClient("ws://x", { onOpen }, () => fake.socket);
    fake.emitOpen();
    expect(onOpen).toHaveBeenCalled();
  });

  it("does not throw on a malformed frame from the server", () => {
    const fake = fakeSocket();
    const onError = vi.fn();
    new SignalingClient("ws://x", { onError }, () => fake.socket);
    expect(() => fake.emitRawMessage("not json")).not.toThrow();
    expect(onError).not.toHaveBeenCalled();
  });
});
