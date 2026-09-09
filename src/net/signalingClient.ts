import {
  normalizeRoomCode,
  type ClientMessage,
  type ErrorReason,
  type PeerId,
  type RoomCode,
  type ServerMessage,
  type SignalData,
} from "./protocol.ts";

// Thin wrapper around a WebSocket to the signaling server (server/), typed
// against the shared protocol. Deliberately does nothing past send/receive —
// no reconnect, no retry, no game logic. That is rtcConnection.ts's job and
// the fight's job respectively; this module only exists so neither of them
// has to touch a raw WebSocket or parse JSON.

export interface SignalingHandlers {
  onOpen?(): void;
  onClose?(): void;
  onCreated?(room: RoomCode, you: PeerId): void;
  onJoined?(room: RoomCode, you: PeerId, peers: PeerId[]): void;
  onPeerJoined?(peer: PeerId): void;
  onPeerLeft?(peer: PeerId): void;
  onSignal?(from: PeerId, data: SignalData): void;
  onError?(reason: ErrorReason): void;
}

/** Minimal shape this module needs from a WebSocket, so tests can inject a
 * fake without needing a real socket or a browser. */
export interface WebSocketLike {
  send(data: string): void;
  close(): void;
  addEventListener(type: "open" | "close", listener: () => void): void;
  addEventListener(type: "message", listener: (ev: { data: string }) => void): void;
}

export class SignalingClient {
  private ws: WebSocketLike;
  private handlers: SignalingHandlers;

  constructor(
    url: string,
    handlers: SignalingHandlers,
    wsFactory: (url: string) => WebSocketLike = (u) => new WebSocket(u)
  ) {
    this.handlers = handlers;
    this.ws = wsFactory(url);
    this.ws.addEventListener("open", () => this.handlers.onOpen?.());
    this.ws.addEventListener("close", () => this.handlers.onClose?.());
    this.ws.addEventListener("message", (ev) => this.receive(ev.data));
  }

  create(): void {
    this.send({ type: "create" });
  }

  join(room: RoomCode): void {
    this.send({ type: "join", room: normalizeRoomCode(room) });
  }

  signal(to: PeerId, data: SignalData): void {
    this.send({ type: "signal", to, data });
  }

  leave(): void {
    this.send({ type: "leave" });
  }

  close(): void {
    this.ws.close();
  }

  private send(msg: ClientMessage): void {
    this.ws.send(JSON.stringify(msg));
  }

  private receive(raw: string): void {
    let msg: ServerMessage;
    try {
      msg = JSON.parse(raw) as ServerMessage;
    } catch {
      return; // Malformed frames from the server would be a server bug, not
      // something the client can act on — dropped rather than thrown.
    }
    switch (msg.type) {
      case "created":
        this.handlers.onCreated?.(msg.room, msg.you);
        return;
      case "joined":
        this.handlers.onJoined?.(msg.room, msg.you, msg.peers);
        return;
      case "peer-joined":
        this.handlers.onPeerJoined?.(msg.peer);
        return;
      case "peer-left":
        this.handlers.onPeerLeft?.(msg.peer);
        return;
      case "signal":
        this.handlers.onSignal?.(msg.from, msg.data);
        return;
      case "error":
        this.handlers.onError?.(msg.reason);
        return;
    }
  }
}
