import { describe, expect, it, vi } from "vitest";
import { PeerConnection, type PeerConnectionFactory } from "./rtcConnection.ts";
import type { SignalingClient } from "./signalingClient.ts";

// No real WebRTC stack exists in this test environment (vitest runs in Node,
// and jsdom does not implement RTCPeerConnection either), so both the peer
// connection and the data channel are faked. What's under test is the
// NEGOTIATION LOGIC — who offers, who answers, what gets relayed through
// signaling — not the browser's WebRTC implementation itself.

class FakeDataChannel {
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  readyState: RTCDataChannelState = "connecting";
  sent: string[] = [];

  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.readyState = "closed";
  }
  open() {
    this.readyState = "open";
    this.onopen?.();
  }
}

class FakePeerConnection {
  onicecandidate: ((e: { candidate: RTCIceCandidate | null }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ondatachannel: ((e: { channel: FakeDataChannel }) => void) | null = null;
  connectionState: RTCPeerConnectionState = "new";
  localDescription: RTCSessionDescriptionInit | null = null;
  remoteDescription: RTCSessionDescriptionInit | null = null;
  addedCandidates: RTCIceCandidateInit[] = [];
  channel: FakeDataChannel | null = null;

  createDataChannel(): FakeDataChannel {
    this.channel = new FakeDataChannel();
    return this.channel;
  }
  async createOffer(): Promise<RTCSessionDescriptionInit> {
    return { type: "offer", sdp: "fake-offer" };
  }
  async createAnswer(): Promise<RTCSessionDescriptionInit> {
    return { type: "answer", sdp: "fake-answer" };
  }
  async setLocalDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.localDescription = desc;
  }
  async setRemoteDescription(desc: RTCSessionDescriptionInit): Promise<void> {
    this.remoteDescription = desc;
  }
  async addIceCandidate(c: RTCIceCandidateInit): Promise<void> {
    this.addedCandidates.push(c);
  }
  close() {
    this.connectionState = "closed";
  }
}

function fakeSignaling() {
  return {
    signal: vi.fn(),
  } as unknown as SignalingClient;
}

function factoryFor(fake: FakePeerConnection): PeerConnectionFactory {
  return () => fake as unknown as RTCPeerConnection;
}

describe("PeerConnection", () => {
  it("initiate() creates an unordered/unreliable channel and sends an offer", async () => {
    const fake = new FakePeerConnection();
    const signaling = fakeSignaling();
    const pc = new PeerConnection(signaling, {}, factoryFor(fake));

    await pc.initiate("remote-1");

    expect(fake.channel).not.toBeNull();
    expect(fake.localDescription).toEqual({ type: "offer", sdp: "fake-offer" });
    expect(signaling.signal).toHaveBeenCalledWith("remote-1", {
      kind: "offer",
      sdp: { type: "offer", sdp: "fake-offer" },
    });
  });

  it("handleSignal(offer) answers and sends the answer back to the same peer", async () => {
    const fake = new FakePeerConnection();
    const signaling = fakeSignaling();
    const pc = new PeerConnection(signaling, {}, factoryFor(fake));

    const offer: RTCSessionDescriptionInit = { type: "offer", sdp: "their-offer" };
    await pc.handleSignal("remote-2", { kind: "offer", sdp: offer });

    expect(fake.remoteDescription).toEqual(offer);
    expect(signaling.signal).toHaveBeenCalledWith("remote-2", {
      kind: "answer",
      sdp: { type: "answer", sdp: "fake-answer" },
    });
  });

  it("handleSignal(answer) sets the remote description without replying", async () => {
    const fake = new FakePeerConnection();
    const signaling = fakeSignaling();
    const pc = new PeerConnection(signaling, {}, factoryFor(fake));

    const answer: RTCSessionDescriptionInit = { type: "answer", sdp: "their-answer" };
    await pc.handleSignal("remote-1", { kind: "answer", sdp: answer });

    expect(fake.remoteDescription).toEqual(answer);
    expect(signaling.signal).not.toHaveBeenCalled();
  });

  it("handleSignal(ice) adds the candidate", async () => {
    const fake = new FakePeerConnection();
    const pc = new PeerConnection(fakeSignaling(), {}, factoryFor(fake));

    const candidate: RTCIceCandidateInit = { candidate: "x", sdpMid: "0" };
    await pc.handleSignal("remote-1", { kind: "ice", candidate });

    expect(fake.addedCandidates).toEqual([candidate]);
  });

  it("relays a local ICE candidate to the remote peer once one is known", async () => {
    const fake = new FakePeerConnection();
    const signaling = fakeSignaling();
    const pc = new PeerConnection(signaling, {}, factoryFor(fake));
    await pc.initiate("remote-1");

    const candidate = { toJSON: () => ({ candidate: "abc" }) } as RTCIceCandidate;
    fake.onicecandidate?.({ candidate });

    expect(signaling.signal).toHaveBeenCalledWith("remote-1", {
      kind: "ice",
      candidate: { candidate: "abc" },
    });
  });

  it("fires onOpen when the data channel opens, on the initiating side", async () => {
    const fake = new FakePeerConnection();
    const onOpen = vi.fn();
    const pc = new PeerConnection(fakeSignaling(), { onOpen }, factoryFor(fake));
    await pc.initiate("remote-1");

    fake.channel!.open();
    expect(onOpen).toHaveBeenCalled();
  });

  it("fires onOpen on the answering side via ondatachannel", () => {
    const fake = new FakePeerConnection();
    const onOpen = vi.fn();
    new PeerConnection(fakeSignaling(), { onOpen }, factoryFor(fake));

    const channel = new FakeDataChannel();
    fake.ondatachannel?.({ channel });
    channel.open();

    expect(onOpen).toHaveBeenCalled();
  });

  it("send() throws if the channel has not opened yet", async () => {
    const fake = new FakePeerConnection();
    const pc = new PeerConnection(fakeSignaling(), {}, factoryFor(fake));
    await pc.initiate("remote-1");

    expect(() => pc.send("too early")).toThrow();
  });

  it("send() writes to the channel once open", async () => {
    const fake = new FakePeerConnection();
    const pc = new PeerConnection(fakeSignaling(), {}, factoryFor(fake));
    await pc.initiate("remote-1");
    fake.channel!.open();

    pc.send("hello");
    expect(fake.channel!.sent).toEqual(["hello"]);
  });
});
