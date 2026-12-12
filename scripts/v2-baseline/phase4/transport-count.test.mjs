// Unit checks for the transport byte classifier. Run:
//   node --test scripts/v2-baseline/phase4/transport-count.test.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  classifyReceivedFrame,
  createTransportCounter,
  mergeTransportSnapshots,
  msgpackStringAt,
  msgpackIntegerValueAt,
} from "./transport-count.mjs";

const u8 = (...xs) => new Uint8Array(xs);
const str = (s) => [...Buffer.from(s, "utf8")];

test("patch frames: plain, timed, empty and unreliable prefixes", () => {
  assert.deepEqual(classifyReceivedFrame(u8(15, 1, 2, 3)), {
    category: "patch",
    bytes: 4,
    overheadBytes: 1,
    payloadBytes: 3,
    trailingBytes: 0,
    empty: false,
  });
  const timed = classifyReceivedFrame(u8(15 | 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 9));
  assert.equal(timed.category, "patch");
  assert.equal(timed.overheadBytes, 9);
  assert.equal(timed.payloadBytes, 1);
  const unreliable = classifyReceivedFrame(u8(15 | 0x40, 7, 0, 9, 9));
  assert.equal(unreliable.overheadBytes, 3);
  assert.equal(unreliable.payloadBytes, 2);
  const empty = classifyReceivedFrame(u8(15));
  assert.equal(empty.payloadBytes, 0);
  assert.equal(empty.empty, true);
});

test("initial state frames are their own category", () => {
  const c = classifyReceivedFrame(u8(14, 1, 2, 3, 4));
  assert.equal(c.category, "initial_state");
  assert.equal(c.overheadBytes, 1);
  assert.equal(c.payloadBytes, 4);
});

test("join_room splits token/serializer overhead, reflection payload and trailing sections", () => {
  // [10][rtLen=2 "rt"][sidLen=3 "sid"][reflectionLen=0xcd 0x01 0x2c = 300][300 bytes][2 trailing]
  const frame = u8(10, 2, ...str("rt"), 3, ...str("sid"), 0xcd, 0x01, 0x2c, ...new Array(300).fill(7), 9, 9);
  const c = classifyReceivedFrame(frame);
  assert.equal(c.category, "join_room");
  assert.equal(c.bytes, frame.length);
  assert.equal(c.overheadBytes, 1 + 1 + 2 + 1 + 3 + 3);
  assert.equal(c.payloadBytes, 300);
  assert.equal(c.trailingBytes, 2);
  assert.equal(c.overheadBytes + c.payloadBytes + c.trailingBytes, c.bytes);
});

test("room_data type names route zone_event and other messages; payloads stay opaque", () => {
  const zone = classifyReceivedFrame(u8(13, 0xa0 | 10, ...str("zone_event"), 0x81, 0xa3));
  assert.equal(zone.category, "zone_event");
  assert.equal(zone.overheadBytes, 1 + 1 + 10);
  assert.equal(zone.payloadBytes, 2);

  const chat = classifyReceivedFrame(u8(13, 0xa0 | 4, ...str("chat"), 1, 2, 3));
  assert.equal(chat.category, "data:chat");
  assert.equal(chat.overheadBytes, 1 + 1 + 4);
  assert.equal(chat.payloadBytes, 3);

  const bytesMsg = classifyReceivedFrame(u8(17, 0xa0 | 4, ...str("blob"), 5, 6));
  assert.equal(bytesMsg.category, "data_bytes:blob");
});

test("msgpack string and integer readers cover the forms the wire uses", () => {
  assert.equal(msgpackStringAt(u8(0xa3, ...str("abc")), 0).value, "abc");
  assert.equal(msgpackStringAt(u8(0xd9, 3, ...str("abc")), 0).totalBytes, 5);
  assert.equal(msgpackStringAt(u8(0x05), 0), null);
  assert.equal(msgpackIntegerValueAt(u8(0x05), 0), 5);
  assert.equal(msgpackIntegerValueAt(u8(0xcc, 200), 0), 200);
  assert.equal(msgpackIntegerValueAt(u8(0xcd, 0x01, 0x2c), 0), 300);
  assert.equal(msgpackIntegerValueAt(u8(0xca, 0, 0, 0, 0), 0), null);
});

test("counter buckets by phase and merges across clients", () => {
  const counter = createTransportCounter(1_000, 2_000);
  counter.recordFrame(u8(15, 1, 2), 500); // joinWarmup
  counter.recordFrame(u8(15, 1, 2, 3), 1_500); // steady
  counter.recordFrame(u8(14, 9), 1_500); // steady initial_state (late joiner)
  counter.recordFrame(u8(15), 2_500); // post, empty patch
  counter.recordSent(13, 21, 1_500);
  counter.recordSent(10, 1, 500);

  const snap = counter.snapshot();
  assert.equal(snap.joinWarmup.received.bytes, 3);
  assert.equal(snap.joinWarmup.sent.byCode["13"], undefined);
  assert.equal(snap.joinWarmup.sent.byCode["10"].bytes, 1);
  assert.equal(snap.steady.received.bytes, 6);
  assert.equal(snap.steady.received.categories.patch.bytes, 4);
  assert.equal(snap.steady.received.categories.initial_state.bytes, 2);
  assert.equal(snap.steady.sent.byCode["13"].bytes, 21);
  assert.equal(snap.post.received.categories.patch.emptyFrames, 1);

  const merged = mergeTransportSnapshots([snap, snap]);
  assert.equal(merged.steady.received.bytes, 12);
  assert.equal(merged.steady.received.categories.patch.frames, 2);
  assert.equal(merged.joinWarmup.sent.bytes, 2);
});
