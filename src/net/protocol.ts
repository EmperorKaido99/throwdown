// Wire protocol for the signaling server (Milestone 4).
//
// Deliberately tiny, per docs/04-NETWORKING-AND-NETCODE.md's scope for this
// server: room create/join and SDP/ICE relay, nothing else. No gameplay data
// — punch and dodge events (Milestone 5) never touch this channel; they go
// over the WebRTC data channel once peers are connected.
//
// Shared, not duplicated: the server (server/src) imports this file directly
// by relative path rather than keeping its own copy, so the two sides cannot
// drift out of sync the way a duplicated protocol would.

/** Room codes are short and typeable: 4 chars, uppercase, digits — no 0/O/1/I,
 * which are the pairs people misread over voice or a photo of a screen. */
export const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 4;

export type PeerId = string;
export type RoomCode = string;

/** A room holds exactly two peers — this is 1v1, not a lobby. */
export const MAX_PEERS_PER_ROOM = 2;

// --- client -> server -------------------------------------------------

export type ClientMessage =
  | { type: "create" }
  | { type: "join"; room: RoomCode }
  | { type: "signal"; to: PeerId; data: SignalData }
  | { type: "leave" };

/**
 * Exactly what WebRTC needs relayed, per 04-NETWORKING-AND-NETCODE.md: SDP
 * offer/answer and ICE candidates. The server never inspects this payload,
 * only forwards it — so its shape is whatever the two peers' RTCPeerConnection
 * calls produce, not something this file validates.
 */
export type SignalData =
  | { kind: "offer"; sdp: RTCSessionDescriptionInit }
  | { kind: "answer"; sdp: RTCSessionDescriptionInit }
  | { kind: "ice"; candidate: RTCIceCandidateInit };

// --- server -> client -------------------------------------------------

export type ServerMessage =
  | { type: "created"; room: RoomCode; you: PeerId }
  | { type: "joined"; room: RoomCode; you: PeerId; peers: PeerId[] }
  | { type: "peer-joined"; peer: PeerId }
  | { type: "peer-left"; peer: PeerId }
  | { type: "signal"; from: PeerId; data: SignalData }
  | { type: "error"; reason: ErrorReason };

export type ErrorReason =
  | "room-not-found"
  | "room-full"
  | "not-in-room"
  | "unknown-peer"
  | "already-in-room"
  | "malformed";

/** True if `raw` parses as a well-formed ClientMessage. Guards the server's
 * only untrusted input boundary — a socket can send anything. */
export function isClientMessage(raw: unknown): raw is ClientMessage {
  if (typeof raw !== "object" || raw === null || !("type" in raw)) return false;
  const m = raw as Record<string, unknown>;
  switch (m.type) {
    case "create":
    case "leave":
      return true;
    case "join":
      return typeof m.room === "string" && m.room.length > 0;
    case "signal":
      return (
        typeof m.to === "string" &&
        m.to.length > 0 &&
        typeof m.data === "object" &&
        m.data !== null
      );
    default:
      return false;
  }
}

/** Normalizes a room code the way a player typing it would expect: case- and
 * whitespace-insensitive. Applied at every boundary that accepts one. */
export function normalizeRoomCode(input: string): RoomCode {
  return input.trim().toUpperCase();
}
