// Signaling server: room create/join and SDP/ICE relay, and nothing past
// that. Per docs/04-NETWORKING-AND-NETCODE.md, this carries no gameplay data
// — once two peers exchange offer/answer/ICE through it, everything else runs
// peer-to-peer over the WebRTC data channel and this server is out of the
// picture until someone leaves or reconnects.
//
// A lightweight WebSocket service, per the doc's suggested implementation
// choice. It needs its own always-on host — static hosting (what serves the
// client, per vercel.json) cannot hold a socket open — see the deploy note in
// server/README.md.

import { randomUUID } from "node:crypto";
import { WebSocketServer, type WebSocket } from "ws";
import {
  isClientMessage,
  normalizeRoomCode,
  type ClientMessage,
  type ErrorReason,
  type PeerId,
  type ServerMessage,
} from "../../src/net/protocol.ts";
import { RoomRegistry } from "./rooms.ts";

export interface SignalingServerOptions {
  port: number;
  /** Overridable so tests can inject a deterministic registry. */
  registry?: RoomRegistry;
}

export function startSignalingServer({
  port,
  registry = new RoomRegistry(),
}: SignalingServerOptions): WebSocketServer {
  const wss = new WebSocketServer({ port });
  const sockets = new Map<PeerId, WebSocket>();

  wss.on("connection", (ws) => {
    const peer: PeerId = randomUUID();
    sockets.set(peer, ws);

    ws.on("message", (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw.toString());
      } catch {
        send(ws, { type: "error", reason: "malformed" });
        return;
      }
      if (!isClientMessage(parsed)) {
        send(ws, { type: "error", reason: "malformed" });
        return;
      }
      handleMessage(peer, parsed);
    });

    ws.on("close", () => {
      const remaining = registry.leave(peer);
      sockets.delete(peer);
      for (const other of remaining) {
        sendTo(other, { type: "peer-left", peer });
      }
    });
  });

  function handleMessage(peer: PeerId, msg: ClientMessage): void {
    switch (msg.type) {
      case "create": {
        const room = registry.create(peer);
        sendTo(peer, { type: "created", room, you: peer });
        return;
      }
      case "join": {
        const result = registry.join(peer, normalizeRoomCode(msg.room));
        if (!result.ok) {
          sendTo(peer, { type: "error", reason: result.reason });
          return;
        }
        sendTo(peer, {
          type: "joined",
          room: result.room,
          you: peer,
          peers: result.peers,
        });
        for (const other of result.peers) {
          sendTo(other, { type: "peer-joined", peer });
        }
        return;
      }
      case "signal": {
        // Relay only to a peer that actually shares a room with the sender —
        // the one thing this server DOES enforce, since otherwise a socket
        // could signal an arbitrary peer id and use this as an open relay.
        if (!registry.peersWith(peer).includes(msg.to)) {
          sendTo(peer, { type: "error", reason: "unknown-peer" });
          return;
        }
        sendTo(msg.to, { type: "signal", from: peer, data: msg.data });
        return;
      }
      case "leave": {
        const remaining = registry.leave(peer);
        for (const other of remaining) {
          sendTo(other, { type: "peer-left", peer });
        }
        return;
      }
    }
  }

  function sendTo(peer: PeerId, msg: ServerMessage): void {
    const ws = sockets.get(peer);
    if (ws) send(ws, msg);
  }

  return wss;
}

function send(ws: WebSocket, msg: ServerMessage): void {
  ws.send(JSON.stringify(msg));
}

// Convenience for surfacing a typed reason in logs/tests without importing
// ErrorReason everywhere it's only used for its type.
export type { ErrorReason };
