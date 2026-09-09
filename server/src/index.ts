// Entry point: `npm start` inside server/ (or `node --experimental-strip-types
// src/index.ts` in dev). Separate from server.ts so tests can import
// startSignalingServer without also binding a port.

import { startSignalingServer } from "./server.ts";

const port = Number(process.env.PORT ?? 8080);
startSignalingServer({ port });
// eslint-disable-next-line no-console
console.log(`Signaling server listening on ws://localhost:${port}`);
