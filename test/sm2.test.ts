import { afterEach, describe, expect, it, vi } from 'vitest';

import { encryptSm2, encryptSm2With } from '../src/sm2.ts';
import { decryptSm2, generateSm2Keys } from './helpers/sm2.ts';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('encryptSm2', () => {
  it("gives the standard's example answer (GB/T 32918.5-2017, C.2)", () => {
    expect(
      encryptSm2With(
        0x59276e27d506861a16680f3ad9c02dccef3cc1fa3cdbe4ce6d54b80deac1bc21n,
        'encryption standard',
        '0409f9df311e5421a150dd7d161e4bc5c672179fad1833fc076bb08ff356f35020' +
          'ccea490ce26775a52dc6ea718cc1aa600aed05fbf35e084a6632f6072da9ad13',
      ),
    ).toBe(
      '0404ebfc718e8d1798620432268e77feb6415e2ede0e073c0f4f640ecd2e149a73' +
        'e858f9d81e5430a57b36daab8f950a3c64e6ee6a63094d99283aff767e124df0' +
        '59983c18f809e262923c53aec295d30383b54e39d609d160afcb1908d0bd8766' +
        '21886ca989ca9c7d58087307ca93092d651efa',
    );
  });

  it.each(['p', 'correct horse', '密码🔑', 'x'.repeat(32), 'y'.repeat(100)])('can be decrypted: %s', (text) => {
    const { privateKey, publicKey } = generateSm2Keys();
    expect(decryptSm2(encryptSm2(text, publicKey), privateKey)).toBe(text);
  });

  it('gives another result each time', () => {
    const { publicKey } = generateSm2Keys();
    expect(encryptSm2('password', publicKey)).not.toBe(encryptSm2('password', publicKey));
  });

  it.each([
    ['nothing', '', 'bad point'],
    ['text', 'not hex', 'hex'],
    ['a point off the curve', `04${'0'.repeat(127)}1`, 'is not on curve'],
  ])('refuses %s for a key', (_, key, message) => {
    expect(() => encryptSm2('password', key)).toThrow(message);
  });

  it('refuses to encrypt without a secure random source', () => {
    const { publicKey } = generateSm2Keys();
    vi.stubGlobal('crypto', undefined);
    expect(() => encryptSm2('password', publicKey)).toThrow('crypto.getRandomValues must be defined');
  });
});
