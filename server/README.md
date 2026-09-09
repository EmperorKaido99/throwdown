# Signaling server

Room create/join and SDP/ICE relay for Throwdown's online play — Milestone 4
in `../docs/02-IMPLEMENTATION-PLAN.md`, scoped per `../docs/04-NETWORKING-AND-NETCODE.md`.
It carries no gameplay data: once two peers exchange offer/answer/ICE through
it, everything else (Milestone 5's punch and dodge events) runs peer-to-peer
over the WebRTC data channel, and this server is out of the picture until
someone leaves or reconnects.

## Why this is a separate package

It needs its own always-on host — a WebSocket server holds connections open,
which static hosting (what `vercel.json` serves the client from) cannot do.
Kept as its own `package.json` so it can be deployed independently of the
client build, to whatever small always-on Node host is chosen later (a
Fly.io/Render/Railway-style box, or a VPS) — that choice hasn't been made yet
and isn't blocking this milestone.

## Running it

```sh
cd server
npm install --legacy-peer-deps   # see note below
npm start                        # ws://localhost:8080
# or, for auto-restart on change:
npm run dev
```

`PORT` env var overrides the default 8080.

**`--legacy-peer-deps` note:** a plain `npm install` here currently hits an
npm/arborist bug (`Cannot read properties of null (reading 'edgesOut')`) when
resolving vitest 4's optional peers from a clean lockfile — reproduces even in
an empty scratch project with only `vitest` as a dependency, so it is an npm
bug triggered by this specific resolution, not something wrong with this
package's dependencies. `--legacy-peer-deps` sidesteps it. Worth rechecking
whether a newer npm fixes this before it causes confusion for someone else
setting this up.

## Testing it

```sh
npm test         # room logic (rooms.test.ts) + a real WebSocket server exercised
                  # end-to-end by real client sockets (server.test.ts)
npm run typecheck
```

Both suites pass as of this writing (17 tests). Room logic is tested as pure
state (no socket involved); the server itself is tested by actually starting
it on an ephemeral port and connecting real `ws` clients — not mocked.

## Manually verifying a live connection

The client ships a small harness for exactly this — `../src/ui/NetTestHarness.tsx`,
reachable at `?screen=nettest` (not on the main menu; it's dev/measurement
tooling, same category as `PunchHarness` before Milestone 1 had numbers). With
this server running and the client dev server up (`npm run dev` at the repo
root, or `npm run dev:lan` to reach it from another device), open
`http://<host>:5174/?screen=nettest` on two browsers: one clicks **Create
room**, the other enters the code and **Join room**. Once both report "data
channel open", **Send ping** logs a measured round trip.

Verified working end-to-end in this environment with two headless Chromium
tabs on localhost (round trip ~50ms) — that proves the signaling, offer/
answer/ICE relay, and data-channel wiring all function together, but it is
**not** the actual Milestone 4 done-when. That requires two separate devices
on the same LAN, which this environment cannot provide. Someone needs to run
this on two real machines and record the measured round-trip latency in
`../docs/05-TECH-SETUP-AND-RISK-LOG.md` before Milestone 4 is called done.

## Protocol

Defined once, in `../src/net/protocol.ts`, and imported here by relative path
rather than duplicated — see that file for the message shapes. Room codes are
4 characters, uppercase, and drop the 0/O/1/I pairs people misread. A room
holds exactly two peers; a third join attempt is rejected with `room-full`.
