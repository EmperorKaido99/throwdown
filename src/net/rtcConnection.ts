import type { SignalingClient } from "./signalingClient.ts";
import type { PeerId, SignalData } from "./protocol.ts";

// The WebRTC half of Milestone 4: turns a signaling relay plus a remote peer
// id into a connected, unordered/unreliable data channel — the transport
// choice docs/04-NETWORKING-AND-NETCODE.md specifies for gameplay events, so a
// single lost packet never stalls delivery of a more current one behind it.
//
// No gameplay protocol lives here. This module's job ends the moment the
// channel opens; what travels over it (Milestone 5's punch/dodge events) is a
// separate concern the fight screen wires up later.
//
// Public STUN only, for now — per the doc, LAN play (Milestones 4-6) may not
// need TURN at all, and building TURN infrastructure is explicitly sequenced
// after LAN play is validated (Milestone 7).
const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: "stun:stun.l.google.com:19302" },
];

export interface RTCConnectionHandlers {
  onOpen?(): void;
  onClose?(): void;
  onMessage?(data: string): void;
  onConnectionStateChange?(state: RTCPeerConnectionState): void;
}

/** Minimal shape this module needs from an RTCPeerConnection, so tests can
 * inject a fake instead of needing a real browser WebRTC stack. */
export type PeerConnectionFactory = (config: RTCConfiguration) => RTCPeerConnection;

/**
 * One peer-to-peer connection, negotiated through a SignalingClient.
 *
 * Which side initiates is decided by room order, not a coin flip: whoever
 * JOINS an occupied room already knows the other peer's id the moment they
 * join, so they create the offer. Whoever CREATED the room only learns the
 * joiner's id when "peer-joined" arrives, so they wait for an offer instead.
 * This sidesteps needing a full glare-resolution (perfect negotiation)
 * protocol for what is, for now, always exactly two peers.
 */
export class PeerConnection {
  private pc: RTCPeerConnection;
  private channel: RTCDataChannel | null = null;
  private remotePeer: PeerId | null = null;
  private signaling: SignalingClient;
  private handlers: RTCConnectionHandlers;

  constructor(
    signaling: SignalingClient,
    handlers: RTCConnectionHandlers,
    pcFactory: PeerConnectionFactory = (config) => new RTCPeerConnection(config),
    iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS
  ) {
    this.signaling = signaling;
    this.handlers = handlers;
    this.pc = pcFactory({ iceServers });
    this.pc.onicecandidate = (e) => {
      if (e.candidate && this.remotePeer) {
        this.signaling.signal(this.remotePeer, {
          kind: "ice",
          candidate: e.candidate.toJSON(),
        });
      }
    };
    this.pc.onconnectionstatechange = () => {
      this.handlers.onConnectionStateChange?.(this.pc.connectionState);
    };
    // The answering side receives its channel here rather than creating one —
    // WebRTC data channels are negotiated as a pair, not opened independently
    // on each side.
    this.pc.ondatachannel = (e) => this.bindChannel(e.channel);
  }

  /** Call once, as the peer that joined an occupied room: creates the data
   * channel and sends the initial offer. */
  async initiate(remotePeer: PeerId): Promise<void> {
    this.remotePeer = remotePeer;
    // unordered + unreliable, per 04-NETWORKING-AND-NETCODE.md: a stale punch
    // event arriving late and out of order is worse than one that never
    // arrives at all, since the simulation would rather skip ahead.
    this.channel = this.pc.createDataChannel("game", {
      ordered: false,
      maxRetransmits: 0,
    });
    this.bindChannel(this.channel);

    const offer = await this.pc.createOffer();
    await this.pc.setLocalDescription(offer);
    this.signaling.signal(remotePeer, { kind: "offer", sdp: offer });
  }

  /** Feeds one relayed signal (offer, answer, or ICE candidate) from the
   * signaling server into the connection. Safe to call for any signal kind;
   * dispatches on `data.kind` itself so callers don't have to. */
  async handleSignal(from: PeerId, data: SignalData): Promise<void> {
    this.remotePeer = from;
    switch (data.kind) {
      case "offer": {
        await this.pc.setRemoteDescription(data.sdp);
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.signaling.signal(from, { kind: "answer", sdp: answer });
        return;
      }
      case "answer":
        await this.pc.setRemoteDescription(data.sdp);
        return;
      case "ice":
        await this.pc.addIceCandidate(data.candidate);
        return;
    }
  }

  /** Sends over the data channel. Throws if called before it has opened —
   * callers gate on onOpen rather than this silently dropping messages. */
  send(data: string): void {
    if (!this.channel || this.channel.readyState !== "open") {
      throw new Error("PeerConnection.send called before the data channel opened");
    }
    this.channel.send(data);
  }

  get connectionState(): RTCPeerConnectionState {
    return this.pc.connectionState;
  }

  close(): void {
    this.channel?.close();
    this.pc.close();
  }

  private bindChannel(channel: RTCDataChannel): void {
    this.channel = channel;
    channel.onopen = () => this.handlers.onOpen?.();
    channel.onclose = () => this.handlers.onClose?.();
    channel.onmessage = (e) => this.handlers.onMessage?.(e.data);
  }
}
