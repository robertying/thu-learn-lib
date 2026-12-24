import { createHash } from 'node:crypto';

import { concatBytes, hexToBytes } from '@noble/curves/utils.js';

import { deriveKeyStream, randomScalar, Sm2Point } from '../../src/sm2.ts';

/** a new key pair, as id.tsinghua.edu.cn has one: the public key goes in its login form */
export const generateSm2Keys = () => {
  const privateKey = randomScalar();
  return { privateKey, publicKey: Sm2Point.BASE.multiply(privateKey).toHex(false) };
};

/** the text of a C1C3C2 ciphertext in hex, or `undefined` when it isn't one for `privateKey` */
export const decryptSm2 = (ciphertext: string, privateKey: bigint): string | undefined => {
  const bytes = hexToBytes(ciphertext);
  const c3 = bytes.subarray(65, 97);
  const c2 = bytes.subarray(97);
  const shared = Sm2Point.fromBytes(bytes.subarray(0, 65)).multiply(privateKey).toBytes(false).subarray(1);
  const stream = deriveKeyStream(shared, c2.length);
  const message = c2.map((byte, i) => byte ^ stream[i]);
  const hash = createHash('sm3')
    .update(concatBytes(shared.subarray(0, 32), message, shared.subarray(32)))
    .digest();
  return hash.equals(c3) ? new TextDecoder().decode(message) : undefined;
};
