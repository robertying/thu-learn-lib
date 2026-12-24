// SM2 public key encryption (GB/T 32918.4-2016), which id.tsinghua.edu.cn's login form encrypts the password with.

import { weierstrass } from '@noble/curves/abstract/weierstrass.js';
import { bytesToHex, bytesToNumberBE, concatBytes, randomBytes } from '@noble/curves/utils.js';

import { sm3 } from './sm3.ts';

/** the curve every SM2 key is on (GB/T 32918.5-2017) */
export const Sm2Point = weierstrass({
  p: 0xfffffffeffffffffffffffffffffffffffffffff00000000ffffffffffffffffn,
  a: 0xfffffffeffffffffffffffffffffffffffffffff00000000fffffffffffffffcn,
  b: 0x28e9fa9e9d9f5e344d5a9e4bcf6509a7f39789f515ab8f92ddbcbd414d940e93n,
  n: 0xfffffffeffffffffffffffffffffffff7203df6b21c6052b53bbf40939d54123n,
  h: 1n,
  Gx: 0x32c4ae2c1f1981195f9904466a39c9948fe30bbff2660be1715a4589334c74c7n,
  Gy: 0xbc3736a2f4f6779c59bdcee36b692153d0a9877cc62a474002df32e52139f0a0n,
});

/** a secret number for the curve, from 1 to its order minus 1 */
export const randomScalar = (): bigint =>
  // 64 bits more than the order, so that the remainder is as good as uniform (FIPS 186-5, A.2.1)
  (bytesToNumberBE(randomBytes(40)) % (Sm2Point.Fn.ORDER - 1n)) + 1n;

/** the key stream of `length` bytes that the text is XORed with, from the shared point's coordinates */
export const deriveKeyStream = (shared: Uint8Array, length: number): Uint8Array => {
  const stream = new Uint8Array(length);
  for (let counter = 1, offset = 0; offset < length; counter++, offset += 32) {
    const suffix = new Uint8Array(4);
    new DataView(suffix.buffer).setUint32(0, counter);
    stream.set(sm3(concatBytes(shared, suffix)).subarray(0, length - offset), offset);
  }
  return stream;
};

/**
 * `encryptSm2` with the one-time secret `k` given, only for checking it against known answers: a `k` used twice gives
 * the text away
 */
export const encryptSm2With = (k: bigint, text: string, publicKey: string): string => {
  const message = new TextEncoder().encode(text);
  const recipient = Sm2Point.fromHex(publicKey);

  const c1 = Sm2Point.BASE.multiply(k).toBytes(false);
  // without the leading 04 that marks an uncompressed point
  const shared = recipient.multiply(k).toBytes(false).subarray(1);
  const stream = deriveKeyStream(shared, message.length);
  const c2 = message.map((byte, i) => byte ^ stream[i]);
  const c3 = sm3(concatBytes(shared.subarray(0, 32), message, shared.subarray(32)));

  return bytesToHex(concatBytes(c1, c3, c2));
};

/**
 * Encrypt `text` to the holder of `publicKey` (an uncompressed point in hex). The result is hex in the standard's
 * C1C3C2 order, C1 being an uncompressed point with its leading `04`. Needs the global `crypto.getRandomValues`, and
 * throws without it or when `publicKey` isn't a point of the curve.
 */
export const encryptSm2 = (text: string, publicKey: string): string => encryptSm2With(randomScalar(), text, publicKey);
