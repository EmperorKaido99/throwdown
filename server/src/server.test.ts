import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, type AddressInfo } from "ws";
import type { ServerMessage } from "../../src/net/protocol.ts";
import { startSignalingServer } from "./server.ts";

// End-to-end against a real WebSocket server on an ephemeral port ("port: 0"
// asks the OS for a free one), exercising exactly what two browser tabs would
// do: connect, create/join a room, relay a signal, and see a peer leave.

let servers: ReturnType<typeof startSignalingServer>[] = [];

afterEach(async () => {
  await Promise.all(servers.map((s) => new Promise((r) => s.close(r))));
  servers = [];
});

async function serverUrl(): Promise<string> {
  const wss = startSignalingServer({ port: 0 });
  servers.push(wss);
  await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
  const { port } = wss.address() as AddressInfo;
  return `ws://localhost:${port}`;
}

/** Opens a client and returns it once the socket is open, plus a queue of
 * every ServerMessage it receives from then on. */
async function client(url: string) {
  const ws = new WebSocket(url);
  const queue: ServerMessage[] = [];
  const waiters: ((m: ServerMessage) => void)[] = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(raw.toString()) as ServerMessage;
    const waiter = waiters.shift();
    if (waiter) waiter(msg);
    else queue.push(msg);
  });
  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });
  return {
    ws,
    send: (msg: unknown) => ws.send(JSON.stringify(msg)),
    next: (): Promise<ServerMessage> =>
      queue.length > 0
        ? Promise.resolve(queue.shift()!)
        : new Promise((resolve) => waiters.push(resolve)),
    close: () => ws.close(),
  };
}

describe("signaling server", () => {
  it("creates a room and reports the code back to the creator", async () => {
    const url = await serverUrl();
    const a = await client(url);
    a.send({ type: "create" });
    const msg = await a.next();
    expect(msg.type).toBe("created");
    if (msg.type === "created") {
      expect(msg.room).toMatch(/^[A-Z0-9]{4}$/);
    }
    a.close();
  });

  it("lets a second client join and notifies both sides of each other", async () => {
    const url = await serverUrl();
    const a = await client(url);
    const b = await client(url);

    a.send({ type: "create" });
    const created = await a.next();
    if (created.type !== "created") throw new Error("expected created");

    b.send({ type: "join", room: created.room });
    const joined = await b.next();
    expect(joined).toEqual({
      type: "joined",
      room: created.room,
      you: expect.any(String),
      peers: [created.you],
    });

    const peerJoined = await a.next();
    expect(peerJoined.type).toBe("peer-joined");

    a.close();
    b.close();
  });

  it("accepts a room code typed lowercase or with stray whitespace", async () => {
    const url = await serverUrl();
    const a = await client(url);
    const b = await client(url);

    a.send({ type: "create" });
    const created = await a.next();
    if (created.type !== "created") throw new Error("expected created");

    b.send({ type: "join", room: `  ${created.room.toLowerCase()}  ` });
    const joined = await b.next();
    expect(joined.type).toBe("joined");

    a.close();
    b.close();
  });

  it("relays a signal only to a peer sharing the sender's room", async () => {
    const url = await serverUrl();
    const a = await client(url);
    const b = await client(url);
    const c = await client(url);

    a.send({ type: "create" });
    const created = await a.next();
    if (created.type !== "created") throw new Error("expected created");

    b.send({ type: "join", room: created.room });
    const joined = await b.next();
    if (joined.type !== "joined") throw new Error("expected joined");
    await a.next(); // peer-joined, not under test here

    const offer = { kind: "offer" as const, sdp: { type: "offer", sdp: "x" } as RTCSessionDescriptionInit };
    a.send({ type: "signal", to: joined.you, data: offer });
    const received = await b.next();
    expect(received).toEqual({ type: "signal", from: created.you, data: offer });

    // c never joined the room, so signaling it is refused rather than
    // silently relayed — this is the server's one piece of real enforcement.
    c.send({ type: "signal", to: created.you, data: offer });
    const rejected = await c.next();
    expect(rejected).toEqual({ type: "error", reason: "unknown-peer" });

    a.close();
    b.close();
    c.close();
  });

  it("tells the remaining peer when the other one disconnects", async () => {
    const url = await serverUrl();
    const a = await client(url);
    const b = await client(url);

    a.send({ type: "create" });
    const created = await a.next();
    if (created.type !== "created") throw new Error("expected created");
    b.send({ type: "join", room: created.room });
    await b.next(); // joined
    await a.next(); // peer-joined

    b.close();
    const left = await a.next();
    expect(left).toEqual({ type: "peer-left", peer: expect.any(String) });

    a.close();
  });

  it("rejects a join to a full room", async () => {
    const url = await serverUrl();
    const a = await client(url);
    const b = await client(url);
    const c = await client(url);

    a.send({ type: "create" });
    const created = await a.next();
    if (created.type !== "created") throw new Error("expected created");
    b.send({ type: "join", room: created.room });
    await b.next();
    await a.next();

    c.send({ type: "join", room: created.room });
    const rejected = await c.next();
    expect(rejected).toEqual({ type: "error", reason: "room-full" });

    a.close();
    b.close();
    c.close();
  });

  it("responds to malformed input with a typed error instead of dropping the connection", async () => {
    const url = await serverUrl();
    const a = await client(url);
    a.ws.send("not json");
    const msg = await a.next();
    expect(msg).toEqual({ type: "error", reason: "malformed" });
    // The socket must still be usable afterwards.
    a.send({ type: "create" });
    const created = await a.next();
    expect(created.type).toBe("created");
    a.close();
  });
});
