import { useCallback, useEffect, useRef, useState } from "react";
import { SignalingClient } from "../net/signalingClient";
import { PeerConnection } from "../net/rtcConnection";
import type { PeerId, RoomCode } from "../net/protocol";

// Milestone 4's actual done-when, per 02-IMPLEMENTATION-PLAN.md: "two clients
// on the same LAN can find each other via the signaling server and exchange
// messages over an unordered/unreliable data channel, with measured
// round-trip latency logged." This harness is how a human checks that,
// the same way PunchHarness existed before the Fight screen could claim the
// camera worked — reachable only by deep link (?screen=nettest), not from the
// main menu, until it has actually been run on two devices.
//
// server/ is a separate Node process this harness does not start — run
// `npm start` inside server/ first (see server/README.md).

interface LogLine {
  at: number;
  text: string;
}

/** Default assumes the signaling server runs on the same host the page was
 * loaded from, port 8080 — true for `npm run dev:lan` plus `server && npm
 * start` on one laptop. Override with ?signal=ws://host:port for anything
 * else (a server on a different machine, a deployed instance). */
function defaultSignalingUrl(): string {
  const override = new URLSearchParams(window.location.search).get("signal");
  if (override) return override;
  return `ws://${window.location.hostname}:8080`;
}

type Phase = "idle" | "connecting-signal" | "waiting" | "negotiating" | "connected" | "error";

export function NetTestHarness() {
  const [serverUrl, setServerUrl] = useState(defaultSignalingUrl);
  const [phase, setPhase] = useState<Phase>("idle");
  const [room, setRoom] = useState<RoomCode | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [log, setLog] = useState<LogLine[]>([]);
  const [rtts, setRtts] = useState<number[]>([]);

  const signaling = useRef<SignalingClient | null>(null);
  const pc = useRef<PeerConnection | null>(null);

  const append = useCallback((text: string) => {
    setLog((l) => [...l.slice(-49), { at: performance.now(), text }]);
  }, []);

  const teardown = useCallback(() => {
    pc.current?.close();
    signaling.current?.close();
    pc.current = null;
    signaling.current = null;
  }, []);

  useEffect(() => teardown, [teardown]);

  const handleMessage = useCallback(
    (data: string) => {
      const msg = JSON.parse(data) as { kind: "ping" | "pong"; t: number };
      if (msg.kind === "ping") {
        pc.current?.send(JSON.stringify({ kind: "pong", t: msg.t }));
        return;
      }
      const rtt = performance.now() - msg.t;
      setRtts((r) => [...r.slice(-19), rtt]);
      append(`pong: ${rtt.toFixed(1)}ms round trip`);
    },
    [append]
  );

  const startPeerConnection = useCallback(
    (sig: SignalingClient) => {
      const connection = new PeerConnection(sig, {
        onOpen: () => {
          setPhase("connected");
          append("data channel open");
        },
        onClose: () => append("data channel closed"),
        onMessage: handleMessage,
        onConnectionStateChange: (s) => append(`connection state: ${s}`),
      });
      pc.current = connection;
      return connection;
    },
    [append, handleMessage]
  );

  const connect = useCallback(
    (mode: "create" | "join", code?: RoomCode) => {
      teardown();
      setPhase("connecting-signal");
      setRtts([]);

      const sig = new SignalingClient(serverUrl, {
        onOpen: () => {
          append(`connected to signaling server at ${serverUrl}`);
          if (mode === "create") sig.create();
          else sig.join(code!);
        },
        onClose: () => append("signaling connection closed"),
        onCreated: (r, you) => {
          setRoom(r);
          setPhase("waiting");
          append(`room ${r} created — you are ${you.slice(0, 8)}. Waiting for the other device to join.`);
        },
        onJoined: (r, you, peers) => {
          setRoom(r);
          append(`joined room ${r} as ${you.slice(0, 8)}`);
          const connection = startPeerConnection(sig);
          if (peers.length > 0) {
            setPhase("negotiating");
            append(`initiating connection to ${peers[0].slice(0, 8)}`);
            void connection.initiate(peers[0]);
          }
        },
        onPeerJoined: (peer: PeerId) => {
          append(`peer ${peer.slice(0, 8)} joined — waiting for their offer`);
          setPhase("negotiating");
        },
        onPeerLeft: (peer: PeerId) => append(`peer ${peer.slice(0, 8)} left`),
        onSignal: (from, data) => {
          const connection = pc.current ?? startPeerConnection(sig);
          void connection.handleSignal(from, data);
        },
        onError: (reason) => {
          setPhase("error");
          append(`error: ${reason}`);
        },
      });
      signaling.current = sig;
    },
    [append, serverUrl, startPeerConnection, teardown]
  );

  const sendPing = useCallback(() => {
    if (!pc.current) return;
    pc.current.send(JSON.stringify({ kind: "ping", t: performance.now() }));
  }, []);

  const meanRtt =
    rtts.length > 0 ? rtts.reduce((a, b) => a + b, 0) / rtts.length : null;

  return (
    <div className="screen">
      <h2>Network test (Milestone 4)</h2>
      <p className="screen-lead">
        Signaling server + data channel connectivity check. Open this on two
        devices on the same network: one creates a room, the other joins with
        the code, then either side can send pings and log the round trip.
      </p>

      <div className="row">
        <label>
          Signaling server:{" "}
          <input
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            disabled={phase !== "idle"}
            size={28}
          />
        </label>
      </div>

      {phase === "idle" && (
        <div className="row">
          <button className="btn" onClick={() => connect("create")}>
            Create room
          </button>
          <input
            placeholder="room code"
            value={joinCode}
            onChange={(e) => setJoinCode(e.target.value)}
            maxLength={4}
            size={6}
          />
          <button
            className="btn"
            disabled={joinCode.trim().length === 0}
            onClick={() => connect("join", joinCode)}
          >
            Join room
          </button>
        </div>
      )}

      {phase !== "idle" && (
        <div className="row">
          <p>
            Status: <strong>{phase}</strong>
            {room && <> — room {room}</>}
          </p>
          <button
            className="btn"
            onClick={() => {
              teardown();
              setPhase("idle");
              setRoom(null);
            }}
          >
            Disconnect
          </button>
        </div>
      )}

      {phase === "connected" && (
        <div className="row">
          <button className="btn" onClick={sendPing}>
            Send ping
          </button>
          {meanRtt !== null && (
            <p className="muted small">
              mean round trip over last {rtts.length}: {meanRtt.toFixed(1)}ms
            </p>
          )}
        </div>
      )}

      <h3>Log</h3>
      <pre className="net-log">
        {log.map((l) => `[${l.at.toFixed(0)}ms] ${l.text}`).join("\n")}
      </pre>
    </div>
  );
}
