// Client-side transport byte counting for the Phase 4 bandwidth runs (V2-4A.2).
//
// Why: the 4A.1 ladder counted sandbox loopback bytes in aggregate. Before
// changing any product replication this module attributes the bytes a real
// benchmark client RECEIVES, by Colyseus protocol category, at the WebSocket
// layer — before the SDK decodes anything. Only frame sizes and message-type
// names (never payloads) are looked at, so artifacts hold no record content.
//
// Wire facts this relies on (installed @colyseus/sdk 0.18.9 / core 0.18.23 /
// schema 5.0.42, read in the sandbox; @colyseus/shared-types Protocol):
//   JOIN_ROOM 10, ERROR 11, LEAVE_ROOM 12, ROOM_DATA 13, ROOM_STATE 14,
//   ROOM_STATE_PATCH 15, ROOM_DATA_BYTES 17, PING 18, ROOM_RESPONSE 22.
//   The low 5 bits of byte 0 are the code; bit 7 (0x80) is the TIMED modifier
//   (8-byte prefix follows) and bit 6 (0x40) UNRELIABLE (2-byte prefix).
//   The SDK dispatches exactly one protocol message per WebSocket frame
//   (Room.#dispatchFrame reads buffer[0] once), and the server's ws transport
//   sends one frame per protocol message, so a received frame is classified
//   by its first byte. A frame can therefore never carry two categories here;
//   TCP coalescing does not merge WebSocket frames.
//   ROOM_DATA / ROOM_DATA_BYTES frames carry the message type as a msgpack
//   string (or number); "zone_event" gets its own category.
//
// "Protocol overhead" per category is the framing inside the WebSocket
// payload: the protocol byte (+ TIMED/UNRELIABLE prefix when present), and
// for ROOM_DATA the encoded message-type name; for JOIN_ROOM the
// reconnection-token / serializer-id length prefixes and the reflection
// length varint. The rest is payload (schema bytes, msgpack body, schema
// reflection). WebSocket/TCP/IP framing is NOT in these numbers; it shows up
// in the loopback TX cross-check in run-scenario.mjs.
//
// Frames are bucketed by arrival time against the shared measurement window:
// "joinWarmup" (before the window: joins, initial state, warm-up movement),
// "steady" (inside the window) and "post" (the short grace after it).

import { TextDecoder, TextEncoder } from "node:util";

export const PROTOCOL = {
  JOIN_ROOM: 10,
  ERROR: 11,
  LEAVE_ROOM: 12,
  ROOM_DATA: 13,
  ROOM_STATE: 14,
  ROOM_STATE_PATCH: 15,
  ROOM_DATA_BYTES: 17,
  PING: 18,
  ROOM_RESPONSE: 22,
};

const CODE_MASK = 0x1f;
const TIMED = 0x80;
const UNRELIABLE = 0x40;

const textDecoder = new TextDecoder();

/** Length in bytes of a msgpack string at `offset`, or null (not a string). */
export function msgpackStringAt(bytes, offset) {
  const b = bytes[offset];
  if (b === undefined) return null;
  let len;
  let header;
  if (b >= 0xa0 && b <= 0xbf) {
    len = b & 0x1f; // fixstr
    header = 1;
  } else if (b === 0xd9) {
    len = bytes[offset + 1]; // str 8
    header = 2;
  } else if (b === 0xda) {
    len = (bytes[offset + 1] << 8) | bytes[offset + 2]; // str 16
    header = 3;
  } else if (b === 0xdb) {
    len =
      ((bytes[offset + 1] << 24) |
        (bytes[offset + 2] << 16) |
        (bytes[offset + 3] << 8) |
        bytes[offset + 4]) >>>
      0; // str 32
    header = 5;
  } else {
    return null;
  }
  if (len === undefined || offset + header + len > bytes.length) return null;
  return {
    value: textDecoder.decode(bytes.subarray(offset + header, offset + header + len)),
    headerBytes: header,
    totalBytes: header + len,
  };
}

/**
 * Length in bytes of one msgpack-encoded number at `offset` (the format
 * @colyseus/schema encode.number writes; used for the JOIN_ROOM reflection
 * length). Value is returned for small integers; wider/float forms report
 * their byte length only.
 */
export function msgpackNumberLengthAt(bytes, offset) {
  const b = bytes[offset];
  if (b === undefined) return null;
  let len;
  if (b < 0x80) len = 1; // positive fixint
  else if (b >= 0xe0) len = 1; // negative fixint
  else if (b === 0xcc || b === 0xd0) len = 2; // uint8 / int8
  else if (b === 0xcd || b === 0xd1) len = 3; // uint16 / int16
  else if (b === 0xce || b === 0xd2) len = 5; // uint32 / int32
  else if (b === 0xca) len = 5; // float32
  else if (b === 0xcf || b === 0xd3 || b === 0xcb) len = 9; // uint64/int64/float64
  else return null;
  if (offset + len > bytes.length) return null;
  return { length: len };
}

/** Integer value of a msgpack number at `offset` for the small integer forms, else null. */
export function msgpackIntegerValueAt(bytes, offset) {
  const b = bytes[offset];
  if (b === undefined) return null;
  if (b < 0x80) return b;
  if (b >= 0xe0) return b - 0x100;
  if (b === 0xcc) return bytes[offset + 1];
  if (b === 0xd0) return bytes[offset + 1] > 0x7f ? bytes[offset + 1] - 0x100 : bytes[offset + 1];
  if (b === 0xcd) return (bytes[offset + 1] << 8) | bytes[offset + 2];
  if (b === 0xce) {
    return (
      ((bytes[offset + 1] << 24) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 8) | bytes[offset + 4]) >>>
      0
    );
  }
  return null;
}

/**
 * Classify one received WebSocket payload (Uint8Array).
 * Returns {category, bytes, overheadBytes, payloadBytes, trailingBytes, empty}.
 */
export function classifyReceivedFrame(bytes) {
  const total = bytes.length;
  if (total === 0) {
    return { category: "empty_frame", bytes: 0, overheadBytes: 0, payloadBytes: 0, trailingBytes: 0, empty: true };
  }
  const raw = bytes[0];
  const code = raw & CODE_MASK;
  const prefixBytes = 1 + (raw & TIMED ? 8 : 0) + (raw & UNRELIABLE ? 2 : 0);
  const base = { bytes: total, trailingBytes: 0, empty: false };

  if (code === PROTOCOL.JOIN_ROOM) {
    // [code][rtLen][rt][sidLen][sid][reflectionLen varint][reflection][sections]
    let offset = 1;
    const rtLen = bytes[offset++];
    offset += rtLen;
    const sidLen = bytes[offset++];
    offset += sidLen;
    const lenField = msgpackNumberLengthAt(bytes, offset);
    const headerBytes = offset + (lenField ? lenField.length : 1);
    // Split reflection payload from any trailing handshake sections when the
    // length decodes as a small integer (the only forms a reflection length
    // takes in practice); otherwise everything after the header is payload.
    const reflectionLen = msgpackIntegerValueAt(bytes, offset);
    const afterHeader = Math.max(0, total - headerBytes);
    const reflectionBytes = reflectionLen === null ? afterHeader : Math.min(reflectionLen, afterHeader);
    return {
      ...base,
      category: "join_room",
      overheadBytes: headerBytes,
      payloadBytes: reflectionBytes,
      trailingBytes: afterHeader - reflectionBytes,
    };
  }
  if (code === PROTOCOL.ROOM_STATE) {
    return { ...base, category: "initial_state", overheadBytes: prefixBytes, payloadBytes: total - prefixBytes };
  }
  if (code === PROTOCOL.ROOM_STATE_PATCH) {
    const payloadBytes = Math.max(0, total - prefixBytes);
    return {
      ...base,
      category: "patch",
      overheadBytes: prefixBytes,
      payloadBytes,
      empty: payloadBytes === 0,
    };
  }
  if (code === PROTOCOL.ROOM_DATA || code === PROTOCOL.ROOM_DATA_BYTES) {
    const type = msgpackStringAt(bytes, 1);
    const typeBytes = type ? type.totalBytes : 1;
    const name = type ? type.value : "unknown_type";
    // Message-type names are protocol labels (zone_event, chat, ...); payload
    // bytes are never decoded or retained.
    const category =
      code === PROTOCOL.ROOM_DATA && name === "zone_event"
        ? "zone_event"
        : code === PROTOCOL.ROOM_DATA
          ? `data:${name}`
          : `data_bytes:${name}`;
    return {
      ...base,
      category,
      overheadBytes: 1 + typeBytes,
      payloadBytes: Math.max(0, total - 1 - typeBytes),
    };
  }
  const categoryByCode = {
    [PROTOCOL.ERROR]: "error",
    [PROTOCOL.LEAVE_ROOM]: "leave_room",
    [PROTOCOL.PING]: "ping",
    [PROTOCOL.ROOM_RESPONSE]: "response",
  };
  return {
    ...base,
    category: categoryByCode[code] ?? `other_code_${code}`,
    overheadBytes: 1,
    payloadBytes: Math.max(0, total - 1),
  };
}

function emptyCategoryStats() {
  return { frames: 0, bytes: 0, overheadBytes: 0, payloadBytes: 0, trailingBytes: 0, emptyFrames: 0 };
}

function emptyPhaseStats() {
  return {
    received: { frames: 0, bytes: 0, overheadBytes: 0, payloadBytes: 0, categories: {} },
    sent: { frames: 0, bytes: 0, byCode: {} },
  };
}

/** One socket's counters. `now` defaults to Date.now() at record time. */
export function createTransportCounter(windowStartEpochMs, windowEndEpochMs) {
  const phases = { joinWarmup: emptyPhaseStats(), steady: emptyPhaseStats(), post: emptyPhaseStats() };
  const phaseOf = (now) => (now < windowStartEpochMs ? "joinWarmup" : now <= windowEndEpochMs ? "steady" : "post");

  return {
    recordFrame(bytes, now = Date.now()) {
      const c = classifyReceivedFrame(bytes);
      const phase = phases[phaseOf(now)];
      const cat = (phase.received.categories[c.category] ??= emptyCategoryStats());
      cat.frames += 1;
      cat.bytes += c.bytes;
      cat.overheadBytes += c.overheadBytes;
      cat.payloadBytes += c.payloadBytes;
      cat.trailingBytes += c.trailingBytes;
      if (c.empty) cat.emptyFrames += 1;
      phase.received.frames += 1;
      phase.received.bytes += c.bytes;
      phase.received.overheadBytes += c.overheadBytes;
      phase.received.payloadBytes += c.payloadBytes;
    },
    recordTextFrame(text, now = Date.now()) {
      const bytes = new TextEncoder().encode(text).length;
      const phase = phases[phaseOf(now)];
      const cat = (phase.received.categories.text_frame ??= emptyCategoryStats());
      cat.frames += 1;
      cat.bytes += bytes;
      cat.payloadBytes += bytes;
      phase.received.frames += 1;
      phase.received.bytes += bytes;
      phase.received.payloadBytes += bytes;
    },
    recordBlobFrame(sizeBytes, now = Date.now()) {
      const phase = phases[phaseOf(now)];
      const cat = (phase.received.categories.blob_frame ??= emptyCategoryStats());
      cat.frames += 1;
      cat.bytes += sizeBytes;
      cat.payloadBytes += sizeBytes;
      phase.received.frames += 1;
      phase.received.bytes += sizeBytes;
      phase.received.payloadBytes += sizeBytes;
    },
    recordSent(firstByte, byteCount, now = Date.now()) {
      const phase = phases[phaseOf(now)];
      const key = firstByte === undefined || firstByte === null ? "unknown" : String(firstByte & CODE_MASK);
      const slot = (phase.sent.byCode[key] ??= { frames: 0, bytes: 0 });
      slot.frames += 1;
      slot.bytes += byteCount;
      phase.sent.frames += 1;
      phase.sent.bytes += byteCount;
    },
    snapshot() {
      return phases;
    },
  };
}

/** Merge counter snapshots (per-client or per-shard) into phase totals. */
export function mergeTransportSnapshots(snapshots) {
  const merged = { joinWarmup: emptyPhaseStats(), steady: emptyPhaseStats(), post: emptyPhaseStats() };
  for (const snap of snapshots ?? []) {
    if (!snap) continue;
    for (const phaseName of Object.keys(merged)) {
      const src = snap[phaseName];
      if (!src) continue;
      const dst = merged[phaseName];
      dst.received.frames += src.received?.frames ?? 0;
      dst.received.bytes += src.received?.bytes ?? 0;
      dst.received.overheadBytes += src.received?.overheadBytes ?? 0;
      dst.received.payloadBytes += src.received?.payloadBytes ?? 0;
      for (const [name, cat] of Object.entries(src.received?.categories ?? {})) {
        const d = (dst.received.categories[name] ??= emptyCategoryStats());
        d.frames += cat.frames ?? 0;
        d.bytes += cat.bytes ?? 0;
        d.overheadBytes += cat.overheadBytes ?? 0;
        d.payloadBytes += cat.payloadBytes ?? 0;
        d.trailingBytes += cat.trailingBytes ?? 0;
        d.emptyFrames += cat.emptyFrames ?? 0;
      }
      dst.sent.frames += src.sent?.frames ?? 0;
      dst.sent.bytes += src.sent?.bytes ?? 0;
      for (const [code, slot] of Object.entries(src.sent?.byCode ?? {})) {
        const d = (dst.sent.byCode[code] ??= { frames: 0, bytes: 0 });
        d.frames += slot.frames ?? 0;
        d.bytes += slot.bytes ?? 0;
      }
    }
  }
  return merged;
}

function sentByteInfo(data) {
  if (data === undefined || data === null) return { firstByte: undefined, byteCount: 0 };
  if (typeof data === "string") {
    return { firstByte: data.length ? data.charCodeAt(0) : undefined, byteCount: new TextEncoder().encode(data).length };
  }
  if (data instanceof ArrayBuffer) {
    const view = new Uint8Array(data);
    return { firstByte: view[0], byteCount: data.byteLength };
  }
  if (ArrayBuffer.isView(data)) {
    const view = new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
    return { firstByte: view[0], byteCount: data.byteLength };
  }
  return { firstByte: undefined, byteCount: 0 };
}

/**
 * Replace globalThis.WebSocket with a counting subclass BEFORE the SDK module
 * is first loaded (the SDK captures globalThis.WebSocket at import time).
 * Returns {available, counters: Map<socket, counter>}. Each socket created
 * afterwards gets its own counter; load-clients maps socket -> client record
 * via room.connection.transport.ws after join. If there is no global
 * WebSocket (Node < 22), available=false and nothing is patched.
 */
export function installCountingWebSocket(windowStartEpochMs, windowEndEpochMs) {
  const Original = globalThis.WebSocket;
  const counters = new Map();
  if (typeof Original !== "function") {
    return { available: false, counters };
  }
  class CountingWebSocket extends Original {
    constructor(...args) {
      super(...args);
      const counter = createTransportCounter(windowStartEpochMs, windowEndEpochMs);
      counters.set(this, counter);
      if (typeof this.addEventListener === "function") {
        this.addEventListener("message", (event) => {
          const data = event.data;
          if (data instanceof ArrayBuffer) {
            counter.recordFrame(new Uint8Array(data));
          } else if (ArrayBuffer.isView(data)) {
            counter.recordFrame(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
          } else if (typeof data === "string") {
            counter.recordTextFrame(data);
          } else if (data && typeof data === "object" && typeof data.size === "number") {
            counter.recordBlobFrame(data.size);
          }
        });
      }
    }

    send(data, ...rest) {
      const counter = counters.get(this);
      if (counter) {
        const { firstByte, byteCount } = sentByteInfo(data);
        counter.recordSent(firstByte, byteCount);
      }
      return super.send(data, ...rest);
    }
  }
  globalThis.WebSocket = CountingWebSocket;
  return { available: true, counters };
}
