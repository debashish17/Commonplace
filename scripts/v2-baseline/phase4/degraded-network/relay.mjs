// Isolated loopback TCP relay adding bounded one-way latency + jitter to
// the impaired cohort only (Phase 4A.3 degraded-network check).
//
// The relay is a raw byte-stream proxy: it never parses HTTP, WebSocket
// frames or Colyseus payloads. Clients connect to the relay port exactly
// as they would to the server (matchmaking HTTP and the WebSocket upgrade
// both flow through as TCP bytes), so the SDK clients stay unmodified.
//
// Per direction and per connection, chunks are released in arrival order
// after baseDelayMs + uniform[0, jitterMs] (seeded PRNG). Release times
// are clamped to be non-decreasing, so a low-jitter chunk can never
// overtake an earlier high-jitter chunk: byte order is preserved exactly
// (the TCP property a real receiver also sees). When the queued bytes for
// a direction exceed maxQueueBytes the source socket is paused and only
// resumed below a low watermark, and a slow destination write pauses the
// pump until drain — backpressure is propagated, not buffered away.
// There is deliberately NO packet loss, reordering, duplication or
// bandwidth cap here: those are different impairments (see README) and
// TCP already guarantees loss-free ordered delivery on loopback.
//
// Actual added delay is measured at write time (releaseAt dequeue ->
// dst.write) per chunk and summarised in stats(), so the artifact reports
// the delay that was really applied, not just the configured target.
import net from "node:net";
import { summarise } from "../recovery/server-env.mjs";

/** mulberry32: small deterministic PRNG so jitter draws are reproducible. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

class Direction {
  constructor({ baseDelayMs, jitterMs, rng, maxQueueBytes, shared }) {
    this.baseDelayMs = baseDelayMs;
    this.jitterMs = jitterMs;
    this.rng = rng;
    this.maxQueueBytes = maxQueueBytes;
    this.shared = shared; // {chunks, bytes, delayRawMs, backpressurePauses}
    this.src = null;
    this.dst = null;
    this.queue = [];
    this.head = 0;
    this.bytesQueued = 0;
    this.lastReleaseAt = 0;
    this.timer = null;
    this.blockedOnDrain = false;
    this.pausedByBound = false;
    this.destroyed = false;
    this.srcEnded = false;
    this.endSent = false;
  }

  bind(src, dst) {
    this.src = src;
    this.dst = dst;
    src.on("data", (buf) => this.enqueue(buf));
    // Half-close: the peer has sent FIN. Queued bytes must still be
    // delivered (in order, after their delay) before FIN is propagated
    // to dst — otherwise a delayed queue would be silently truncated.
    src.on("end", () => this.markEnded());
    src.on("close", () => this.markEnded());
  }

  markEnded() {
    if (this.destroyed) return;
    this.srcEnded = true;
    this.maybeFinish();
  }

  maybeFinish() {
    if (this.destroyed || this.endSent || !this.srcEnded) return;
    if (this.head < this.queue.length) return; // still flushing delayed data
    this.endSent = true;
    try { this.dst.end(); } catch { /* dst already gone */ }
  }

  enqueue(buf) {
    if (this.destroyed) return;
    const now = Date.now();
    const intended = now + this.baseDelayMs + Math.floor(this.rng() * (this.jitterMs + 1));
    // Monotonic clamp: preserve byte order under jitter.
    const releaseAt = Math.max(intended, this.lastReleaseAt);
    this.lastReleaseAt = releaseAt;
    this.queue.push({ buf, enqueuedAt: now, releaseAt });
    this.bytesQueued += buf.length;
    this.shared.chunks += 1;
    this.shared.bytes += buf.length;
    if (this.bytesQueued > this.maxQueueBytes && !this.pausedByBound) {
      this.pausedByBound = true;
      this.shared.backpressurePauses += 1;
      this.src?.pause();
    }
    this.schedule();
  }

  schedule() {
    if (this.destroyed || this.timer || this.blockedOnDrain || this.head >= this.queue.length) return;
    const wait = Math.max(0, this.queue[this.head].releaseAt - Date.now());
    this.timer = setTimeout(() => {
      this.timer = null;
      this.flush();
    }, wait);
  }

  flush() {
    if (this.destroyed) return;
    while (this.head < this.queue.length) {
      const item = this.queue[this.head];
      if (item.releaseAt > Date.now()) break;
      this.queue[this.head] = null;
      this.head += 1;
      this.bytesQueued -= item.buf.length;
      this.shared.delayRawMs.push(Date.now() - item.enqueuedAt);
      let ok = true;
      try {
        ok = this.dst.write(item.buf);
      } catch {
        this.destroy();
        return;
      }
      if (!ok) {
        this.blockedOnDrain = true;
        this.dst.once("drain", () => {
          this.blockedOnDrain = false;
          this.maybeResumeSource();
          this.flush();
        });
        break;
      }
    }
    if (this.head > 1024 && this.head * 2 >= this.queue.length) {
      this.queue = this.queue.slice(this.head);
      this.head = 0;
    }
    this.maybeResumeSource();
    this.maybeFinish();
    this.schedule();
  }

  maybeResumeSource() {
    if (this.pausedByBound && this.bytesQueued < this.maxQueueBytes / 4) {
      this.pausedByBound = false;
      this.src?.resume();
    }
  }

  destroy() {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.queue = [];
    this.head = 0;
    this.bytesQueued = 0;
  }
}

/**
 * Start a delayed relay on 127.0.0.1:<listenPort> forwarding every accepted
 * TCP connection to 127.0.0.1:<targetPort> with independent per-direction
 * delay/jitter. Returns { port, stats(), close() }.
 */
export function createDelayedRelay({
  listenPort,
  targetPort,
  baseDelayMs = 75,
  jitterMs = 50,
  seed = 1,
  maxQueueBytes = 1024 * 1024,
}) {
  const shared = {
    connectionsAccepted: 0,
    activeConnections: 0,
    errors: 0,
    up: { chunks: 0, bytes: 0, delayRawMs: [], backpressurePauses: 0 },
    down: { chunks: 0, bytes: 0, delayRawMs: [], backpressurePauses: 0 },
  };
  const live = new Set(); // {clientSock, upstream, up, down, closed}

  // allowHalfOpen on both sides: a peer FIN must not auto-end our writable
  // side, or delayed downstream bytes queued behind it would be truncated.
  // FIN is propagated manually per direction after the queue flushes.
  const server = net.createServer({ allowHalfOpen: true }, (clientSock) => {
    shared.connectionsAccepted += 1;
    shared.activeConnections += 1;
    const connIndex = shared.connectionsAccepted;
    const upstream = net.connect({ host: "127.0.0.1", port: targetPort, allowHalfOpen: true });
    const up = new Direction({
      baseDelayMs, jitterMs,
      rng: mulberry32(seed + connIndex * 1013904223),
      maxQueueBytes, shared: shared.up,
    });
    const down = new Direction({
      baseDelayMs, jitterMs,
      rng: mulberry32((seed ^ 0x9e3779b9) + connIndex * 2654435761),
      maxQueueBytes, shared: shared.down,
    });
    up.bind(clientSock, upstream);
    down.bind(upstream, clientSock);
    const rec = { clientSock, upstream, up, down, closed: false };
    live.add(rec);
    const teardown = () => {
      if (rec.closed) return;
      rec.closed = true;
      up.destroy();
      down.destroy();
      try { clientSock.destroy(); } catch { /* already gone */ }
      try { upstream.destroy(); } catch { /* already gone */ }
      live.delete(rec);
      shared.activeConnections = Math.max(0, shared.activeConnections - 1);
    };
    rec.teardown = teardown;
    clientSock.on("error", () => { shared.errors += 1; teardown(); });
    upstream.on("error", () => { shared.errors += 1; teardown(); });
    // A single side closing is a half-close, handled per-direction above
    // (flush queued bytes, then propagate FIN). Only when both sockets
    // are fully closed is the connection torn down.
    let closedSides = 0;
    const onSideClosed = () => {
      closedSides += 1;
      if (closedSides >= 2) teardown();
    };
    clientSock.on("close", onSideClosed);
    upstream.on("close", onSideClosed);
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(listenPort, "127.0.0.1", () => {
      server.removeListener("error", reject);
      resolve({
        port: server.address().port,
        stats() {
          const one = (s) => ({
            chunks: s.chunks,
            bytes: s.bytes,
            backpressurePauses: s.backpressurePauses,
            actualDelayMs: summarise(s.delayRawMs),
          });
          return {
            baseDelayMs,
            jitterMs,
            maxQueueBytesPerDirection: maxQueueBytes,
            connectionsAccepted: shared.connectionsAccepted,
            activeConnections: shared.activeConnections,
            errors: shared.errors,
            clientToServer: one(shared.up),
            serverToClient: one(shared.down),
          };
        },
        async close() {
          for (const rec of [...live]) rec.teardown();
          await new Promise((done) => server.close(() => done()));
        },
      });
    });
  });
}
