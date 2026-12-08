'use strict';

/**
 * FF TCP gateway framing + crypto. See protocol/TCP_PROTOCOL.md.
 *
 * The gateway key/IV are advertised in MajorLoginRes.ak/aiv for OB50.
 * Only the client frame PAYLOAD is encrypted.
 *
 * Wire framing is ASYMMETRIC:
 *   client -> server:  Cmd(1) Region(1) [ if Cmd!=2: Len(4 BE) Payload ]
 *   OB50 AUTH adds AccountId(8 BE) Kts(4 BE) before Len.
 *   server -> client:  Cmd(1)          [ if Cmd!=2: Len(4 BE) Payload ]
 *   Cmd==2 is a bare 1-byte heartbeat/ack (no region/len/payload) in both
 *   directions except the client always emits its trailing Region byte.
 */

const crypto = require('crypto');

const KEY = Buffer.from('et!xHSawR^%8J2S5', 'ascii');
const IV = Buffer.from('TLRvxdrru3%PUqA6', 'ascii');

// Reserved command bytes.
const CMD = { AUTH: 1, HEARTBEAT: 2, KICK: 11 };

// Legacy heartbeat acknowledgement. OB50 AUTH is confirmed with cmd 1 + len 0.
const INIT_ACK = Buffer.from([CMD.HEARTBEAT]);
const MAX_FRAME_SIZE = 1024 * 1024;

function isHeartbeat(cmd) {
  return cmd === CMD.HEARTBEAT || (cmd >= 101 && cmd <= 255);
}

function encrypt(plain) {
  const c = crypto.createCipheriv('aes-128-cbc', KEY, IV);
  return Buffer.concat([c.update(plain), c.final()]);
}

function decrypt(cipher) {
  const d = crypto.createDecipheriv('aes-128-cbc', KEY, IV);
  return Buffer.concat([d.update(cipher), d.final()]);
}

/**
 * Parse as many complete client->server frames as are buffered.
 * Frame: Cmd(1) Region(1) [ if Cmd!=2: Len(4 BE) Payload(Len) ].
 * @returns {{frames: Array<{cmd:number,region:number,payload:Buffer|null}>, rest: Buffer}}
 */
function parseClientFrames(buf, { authFormat = 'legacy' } = {}) {
  if (authFormat !== 'legacy' && authFormat !== 'ob50') {
    throw new Error(`unsupported TCP auth format: ${authFormat}`);
  }
  const frames = [];
  let off = 0;
  while (buf.length - off >= 2) {
    const cmd = buf[off];
    const region = buf[off + 1];
    if (cmd === CMD.HEARTBEAT) {
      frames.push({ cmd, region, payload: null });
      off += 2;
      continue;
    }
    const ob50Auth = cmd === CMD.AUTH && authFormat === 'ob50';
    const headerSize = ob50Auth ? 18 : 6;
    if (buf.length - off < headerSize) break;
    const len = buf.readUInt32BE(off + headerSize - 4);
    if (len > MAX_FRAME_SIZE) throw new Error(`TCP payload too large: ${len}`);
    if (buf.length - off < headerSize + len) break;
    const frame = { cmd, region, payload: buf.subarray(off + headerSize, off + headerSize + len) };
    if (ob50Auth) {
      // Keep uint64 exact even when the account id exceeds JS safe integers.
      frame.accountId = buf.readBigUInt64BE(off + 2).toString();
      frame.kts = buf.readUInt32BE(off + 10);
    }
    frames.push(frame);
    off += headerSize + len;
  }
  return { frames, rest: buf.subarray(off) };
}

/**
 * Build a server->client frame. Server protobuf payloads are plaintext.
 * Cmd==2 collapses to a single 0x02 byte.
 */
function encodeServerFrame(cmd, payload) {
  if (cmd === CMD.HEARTBEAT) return Buffer.from([CMD.HEARTBEAT]);
  const p = payload || Buffer.alloc(0);
  const head = Buffer.alloc(5);
  head[0] = cmd;
  head.writeUInt32BE(p.length, 1);
  return Buffer.concat([head, p]);
}

module.exports = {
  KEY,
  IV,
  CMD,
  INIT_ACK,
  MAX_FRAME_SIZE,
  isHeartbeat,
  encrypt,
  decrypt,
  parseClientFrames,
  encodeServerFrame
};
