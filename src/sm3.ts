// The SM3 hash (GB/T 32905-2016), which SM2 encryption is built on.

const BLOCK = 64;
const IV = [0x7380166f, 0x4914b2b9, 0x172442d7, 0xda8a0600, 0xa96f30bc, 0x163138aa, 0xe38dee4d, 0xb0fb0e4e] as const;

const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));

/** the message with its padding: a 1 bit, zeros, and its length in bits as 64-bit big-endian */
const pad = (message: Uint8Array): DataView => {
  const padded = new Uint8Array(Math.ceil((message.length + 9) / BLOCK) * BLOCK);
  padded.set(message);
  padded[message.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setBigUint64(padded.length - 8, BigInt(message.length) * 8n);
  return view;
};

/** the 32-byte SM3 hash of `message` */
export const sm3 = (message: Uint8Array): Uint8Array => {
  const view = pad(message);
  const state = Uint32Array.from(IV);
  const w = new Uint32Array(68);

  for (let block = 0; block < view.byteLength; block += BLOCK) {
    for (let j = 0; j < 16; j++) w[j] = view.getUint32(block + j * 4);
    for (let j = 16; j < 68; j++) {
      const x = w[j - 16] ^ w[j - 9] ^ rotl(w[j - 3], 15);
      w[j] = x ^ rotl(x, 15) ^ rotl(x, 23) ^ rotl(w[j - 13], 7) ^ w[j - 6];
    }

    let [a, b, c, d, e, f, g, h] = state;
    for (let j = 0; j < 64; j++) {
      const early = j < 16;
      const ss1 = rotl((rotl(a, 12) + e + rotl(early ? 0x79cc4519 : 0x7a879d8a, j % 32)) | 0, 7);
      const ss2 = ss1 ^ rotl(a, 12);
      const ff = early ? a ^ b ^ c : (a & b) | (a & c) | (b & c);
      const gg = early ? e ^ f ^ g : (e & f) | (~e & g);
      const tt1 = (ff + d + ss2 + (w[j] ^ w[j + 4])) | 0;
      const tt2 = (gg + h + ss1 + w[j]) | 0;
      [a, b, c, d] = [tt1, a, rotl(b, 9), c];
      [e, f, g, h] = [tt2 ^ rotl(tt2, 9) ^ rotl(tt2, 17), e, rotl(f, 19), g];
    }
    [a, b, c, d, e, f, g, h].forEach((word, i) => (state[i] ^= word));
  }

  const digest = new Uint8Array(32);
  const out = new DataView(digest.buffer);
  state.forEach((word, i) => out.setUint32(i * 4, word));
  return digest;
};
