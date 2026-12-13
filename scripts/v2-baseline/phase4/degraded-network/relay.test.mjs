// Relay checks (Phase 4A.3 degraded network): order preservation under
// jitter, added-delay bounds, and the queue bound under a burst.
// Run (in the Docker Cloud sandbox): node --test relay.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import net from "node:net";
import { createHash } from "node:crypto";
import { createDelayedRelay } from "./relay.mjs";

function startEchoServer() {
  return new Promise((resolve) => {
    const server = net.createServer((sock) => sock.on("data", (d) => sock.write(d)));
    server.listen(0, "127.0.0.1", () => resolve({ server, port: server.address().port }));
  });
}

function connect(port) {
  return new Promise((resolve, reject) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    sock.once("connect", () => resolve(sock));
    sock.once("error", reject);
  });
}

function collectUntil(sock, predicate, timeoutMs = 15_000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    const timer = setTimeout(() => reject(new Error("collect timeout")), timeoutMs);
    sock.on("data", (d) => {
      chunks.push(d);
      const all = Buffer.concat(chunks);
      if (predicate(all)) {
        clearTimeout(timer);
        resolve(all);
      }
    });
    sock.once("error", (err) => { clearTimeout(timer); reject(err); });
  });
}

test("relay preserves byte order under jitter and adds bounded delay", async () => {
  const echo = await startEchoServer();
  const relay = await createDelayedRelay({
    listenPort: 0, targetPort: echo.port, baseDelayMs: 40, jitterMs: 30, seed: 7,
  });
  try {
    const port = relay.port;
    const sock = await connect(port);
    // Single ping: round trip through the relay must take at least ~2*base
    // and at most ~2*(base+jitter) plus generous scheduling slack.
    const t0 = Date.now();
    const pingWait = collectUntil(sock, (b) => b.length >= 4);
    sock.write("ping");
    await pingWait;
    const pingMs = Date.now() - t0;
    assert.ok(pingMs >= 70, `ping took ${pingMs}ms, below 2*base-delay bound`);
    assert.ok(pingMs <= 2 * 70 + 1500, `ping took ${pingMs}ms, above bound+slack`);

    // Ordered stream: 50 numbered chunks sent 5 ms apart must echo back in
    // exactly the same byte order despite per-chunk jitter.
    const sent = Array.from({ length: 50 }, (_, i) => `chunk-${String(i).padStart(3, "0")}\n`).join("");
    // This collector starts after the ping, so its buffer holds only the
    // chunk stream (TCP may coalesce writes, so assert bytes, not chunks).
    const allWait = collectUntil(sock, (b) => b.length >= Buffer.byteLength(sent));
    for (const line of sent.split("\n").filter(Boolean)) {
      sock.write(line + "\n");
      await new Promise((r) => setTimeout(r, 5));
    }
    const echoed = (await allWait).toString("utf8");
    assert.equal(echoed, sent);
    sock.destroy();

    const stats = relay.stats();
    assert.equal(stats.clientToServer.bytes, 4 + Buffer.byteLength(sent));
    assert.equal(stats.serverToClient.bytes, 4 + Buffer.byteLength(sent));
    const up = stats.clientToServer.actualDelayMs;
    assert.ok(up.p50 >= 35 && up.p50 <= 85, `up p50 ${up.p50} outside [base, base+jitter] band`);
    const down = stats.serverToClient.actualDelayMs;
    assert.ok(down.p50 >= 35 && down.p50 <= 85, `down p50 ${down.p50} outside band`);
  } finally {
    await relay.close();
    await new Promise((r) => echo.server.close(r));
  }
});

test("relay delivers queued bytes before propagating FIN on half-close", async () => {
  // Echo that only replies after the peer half-closes (FIN), then closes.
  // The reply bytes sit in the relay's downstream delayed queue while the
  // server's FIN arrives; the relay must flush them before FIN.
  const server = net.createServer({ allowHalfOpen: true }, (sock) => {
    const chunks = [];
    sock.on("data", (d) => chunks.push(d));
    sock.on("end", () => {
      sock.write(`reply:${Buffer.concat(chunks).toString("utf8")}`);
      sock.end();
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const relay = await createDelayedRelay({
    listenPort: 0, targetPort: server.address().port, baseDelayMs: 60, jitterMs: 20, seed: 3,
  });
  try {
    const sock = await connect(relay.port);
    const received = [];
    const done = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("half-close timeout")), 10_000);
      sock.on("data", (d) => received.push(d));
      sock.once("close", () => { clearTimeout(timer); resolve(); });
      sock.once("error", (err) => { clearTimeout(timer); reject(err); });
    });
    sock.write("hello");
    sock.end(); // FIN immediately after the data
    await done;
    assert.equal(Buffer.concat(received).toString("utf8"), "reply:hello");
  } finally {
    await relay.close();
    await new Promise((r) => server.close(r));
  }
});

test("relay queue bound pauses the source under a burst and still delivers intact", async () => {
  const echo = await startEchoServer();
  const relay = await createDelayedRelay({
    listenPort: 0, targetPort: echo.port,
    baseDelayMs: 80, jitterMs: 10, seed: 11, maxQueueBytes: 1024,
  });
  try {
    const sock = await connect(relay.port);
    const payload = Buffer.alloc(256 * 1024, 0x61);
    for (let i = 0; i < payload.length; i += 4096) payload.write(String(i).padStart(8, "0"), i, "ascii");
    const expectedHash = createHash("sha256").update(payload).digest("hex");
    const wait = collectUntil(sock, (b) => b.length >= payload.length, 30_000);
    sock.write(payload);
    const echoed = await wait;
    assert.equal(echoed.length, payload.length);
    assert.equal(createHash("sha256").update(echoed).digest("hex"), expectedHash);
    sock.destroy();
    const stats = relay.stats();
    assert.ok(
      stats.clientToServer.backpressurePauses >= 1,
      `expected at least one source pause, got ${stats.clientToServer.backpressurePauses}`,
    );
  } finally {
    await relay.close();
    await new Promise((r) => echo.server.close(r));
  }
});
