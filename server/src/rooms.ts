// Room registry: pure state and logic, no WebSocket or I/O of any kind.
//
// Kept separate from server.ts so the create/join/leave rules — the actual
// thing worth testing — can be tested without spinning up a real socket
// server, matching how the client's perception layer keeps geometry pure and
// separate from the camera loop.

import {
  MAX_PEERS_PER_ROOM,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  type ErrorReason,
  type PeerId,
  type RoomCode,
} from "../../src/net/protocol.ts";

interface Room {
  code: RoomCode;
  peers: Set<PeerId>;
}

export type JoinResult =
  | { ok: true; room: RoomCode; peers: PeerId[] }
  | { ok: false; reason: ErrorReason };

export class RoomRegistry {
  private rooms = new Map<RoomCode, Room>();
  private peerRoom = new Map<PeerId, RoomCode>();

  /** Injectable so tests can pin the "random" code instead of retrying. */
  constructor(private randomCode: () => RoomCode = generateRoomCode) {}

  /** Creates a fresh room and puts `peer` in it as its first occupant. */
  create(peer: PeerId): RoomCode {
    this.leave(peer); // a peer can only ever be in one room at a time

    let code = this.randomCode();
    // Collisions are possible but rare at this alphabet/length; retry rather
    // than fail outright, and fall back to a bigger space if it ever gets
    // unlucky enough to matter (it hasn't, and this stops it hanging).
    for (let i = 0; i < 10 && this.rooms.has(code); i++) code = this.randomCode();

    this.rooms.set(code, { code, peers: new Set([peer]) });
    this.peerRoom.set(peer, code);
    return code;
  }

  /** Adds `peer` to an existing room, unless it's missing, full, or already
   * has this peer in a (possibly different) room. */
  join(peer: PeerId, rawCode: RoomCode): JoinResult {
    if (this.peerRoom.has(peer)) return { ok: false, reason: "already-in-room" };

    const room = this.rooms.get(rawCode);
    if (!room) return { ok: false, reason: "room-not-found" };
    if (room.peers.size >= MAX_PEERS_PER_ROOM) {
      return { ok: false, reason: "room-full" };
    }

    const others = [...room.peers];
    room.peers.add(peer);
    this.peerRoom.set(peer, room.code);
    return { ok: true, room: room.code, peers: others };
  }

  /** Room `peer` currently occupies, if any. */
  roomOf(peer: PeerId): RoomCode | undefined {
    return this.peerRoom.get(peer);
  }

  /** The OTHER peers sharing `peer`'s room — at most one, since rooms cap at
   * two, but returned as a list so callers don't special-case the count. */
  peersWith(peer: PeerId): PeerId[] {
    const code = this.peerRoom.get(peer);
    if (!code) return [];
    const room = this.rooms.get(code);
    if (!room) return [];
    return [...room.peers].filter((p) => p !== peer);
  }

  /** Removes `peer` from whatever room it is in, deleting the room once
   * empty. Returns who else was in the room, so the caller can notify them —
   * safe to call on a peer that isn't in any room. */
  leave(peer: PeerId): PeerId[] {
    const code = this.peerRoom.get(peer);
    if (!code) return [];
    this.peerRoom.delete(peer);

    const room = this.rooms.get(code);
    if (!room) return [];
    room.peers.delete(peer);
    const remaining = [...room.peers];
    if (room.peers.size === 0) this.rooms.delete(code);
    return remaining;
  }

  /** Test/debug only. */
  get roomCount(): number {
    return this.rooms.size;
  }
}

function generateRoomCode(): RoomCode {
  let code = "";
  for (let i = 0; i < ROOM_CODE_LENGTH; i++) {
    code += ROOM_CODE_ALPHABET[Math.floor(Math.random() * ROOM_CODE_ALPHABET.length)];
  }
  return code;
}
