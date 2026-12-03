// cheerio's main entry also exports its fetch/stream loaders, which import undici and node:stream and break React Native
// bundlers. `cheerio/slim` parses with htmlparser2 only.
import * as cheerio from 'cheerio/slim';
import { decodeHTML as _decodeHTML } from 'entities';

import type { ApiError, DetailFailure, DetailSelector, Fetch } from './types.ts';
import { FailReason } from './types.ts';

/**
 * htmlparser2 in HTML mode, so void tags (`<br>`, `<input>`) don't swallow what follows them, and `.html()` writes
 * characters as they are (only `&`, `<`, `>`, quotes and `&nbsp;` as entities) instead of `&#x4e2d;`. XML mode would
 * nest everything after a `<br>` inside it and close it with `</br>`, which browsers read as a second line break.
 */
const CHEERIO_CONFIG: cheerio.CheerioOptions = {
  xml: { xmlMode: false, decodeEntities: true, encodeEntities: 'utf8' },
};

/**
 * The error every API rejects with: a plain `{ reason, extra }` object (not an `Error`), so callers can compare
 * `reason` with `FailReason`. `extra` is left out when not given.
 */
export const apiError = (reason: FailReason, extra?: unknown): ApiError =>
  extra === undefined ? { reason } : { reason, extra };

/**
 * `promise`, but a `TypeError` it rejects with becomes `INVALID_RESPONSE` (with the error's text in `extra.error`):
 * a parser that reads a field of something the server left out, or sent in another shape, then rejects with an
 * `ApiError` like every other failure. The fetch's own `TypeError` is `NETWORK_ERROR` already.
 */
export const parsed = <T>(promise: Promise<T>): Promise<T> =>
  promise.catch((err: unknown) => {
    throw err instanceof TypeError ? apiError(FailReason.INVALID_RESPONSE, { error: String(err) }) : err;
  });

// failures of one request that say nothing about the session, so the other requests of a list can still succeed
const ITEM_FAILURES: ReadonlySet<unknown> = new Set<FailReason>([
  FailReason.INVALID_RESPONSE,
  FailReason.UNEXPECTED_STATUS,
  FailReason.REQUEST_TIMEOUT,
  FailReason.NETWORK_ERROR,
]);

/** one list item's detail, or the `DetailFailure` its request ended in (see there); other failures reject */
export const itemDetail = <D>(detail: Promise<D>): Promise<D | Required<DetailFailure>> =>
  parsed(detail).catch((err: unknown) => {
    if (ITEM_FAILURES.has((err as ApiError | undefined)?.reason)) return { detailError: err as ApiError };
    throw err;
  });

/** throw `apiError(reason, json)` unless the server's JSON answer says `result: 'success'` */
export function expectSuccess(json: any, reason: FailReason): void {
  if (json?.result !== 'success') throw apiError(reason, json);
}

/** elements selected on a loaded page */
export type Selection = ReturnType<cheerio.CheerioAPI>;

/** load an HTML page or fragment for querying */
export const $ = (html: Parameters<typeof cheerio.load>[0]): cheerio.CheerioAPI => cheerio.load(html, CHEERIO_CONFIG);

/** what the server writes for "yes" in its flags (and 否 for "no") */
export const YES = '是';

/** the URL of a `fetch` input */
export const urlOf = (input: Parameters<Fetch>[0]): string =>
  typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

/**
 * `url` for an error's `extra`: without its query, which may hold the CSRF token or a sign-in ticket, since apps log
 * errors and may send them to crash reporting
 */
export const withoutQuery = (url: string): string => url.split('?')[0];

/** pages longer than this are taken as real pages, never as the short login / redirect page of an expired session */
const MAX_LOGIN_PAGE_LENGTH = 4096;

/**
 * Whether a 200 page is the short login or redirect page of an expired session rather than the page asked for: short,
 * and either Web Learning's "login timeout" page (what the server sends for an HTML page of an expired session, in
 * either website language: title 登录超时, image `log_fail.png`, text 您未登录或登录失效) or a page pointing at the
 * login timeout page or the SSO login.
 */
export const looksLikeLoginPage = (text: string) =>
  text.length < MAX_LOGIN_PAGE_LENGTH &&
  /登录超时|您未登录或登录失效|log_fail\.png|login_timeout|id\.tsinghua\.edu\.cn\/do\/off\/ui\/auth\/login|j_spring_security_thauth_roaming_entry/.test(
    text,
  );

export function decodeHTML(html: string): string {
  const text = _decodeHTML(html ?? '');
  // remove strange prefixes returned by web learning
  return text.startsWith('\xC2\x9E\xC3\xA9\x65')
    ? text.slice(5)
    : text.startsWith('\x9E\xE9\x65')
      ? text.slice(3)
      : text.startsWith('\xE9\x65')
        ? text.slice(2)
        : text;
}

const BEIJING_OFFSET_MS = 8 * 60 * 60 * 1000;

/**
 * A server time as an ISO 8601 string in Beijing time with its offset, e.g. `2026-11-07T18:28:00+08:00`. The server
 * sends either a Unix timestamp (a number or a string of digits; milliseconds, or seconds for a 10-digit value such as
 * a favorite's pin time) or a Beijing wall-clock time without a zone (`2026-11-07 18:28`, `2026-11-07 18:28:00`).
 * `undefined` for a missing or empty value, or a timestamp that is 0, negative or out of range; a string in any other
 * shape is returned as it is, so nothing the server sent is lost.
 */
export function toServerTime(value: unknown): string | undefined {
  if (value === null || value === undefined || value === '') return undefined;
  if (typeof value === 'number' || (typeof value === 'string' && /^\d{10,}$/.test(value))) {
    const number = Number(value);
    // 0 (or less) is the server's "no time", e.g. a homework without a late submission deadline
    if (!Number.isFinite(number) || number <= 0) return undefined;
    // seconds until the year 5138, milliseconds after 1973
    const date = new Date((number < 1e11 ? number * 1000 : number) + BEIJING_OFFSET_MS);
    if (Number.isNaN(date.getTime())) return undefined;
    return date.toISOString().replace(/(\.\d{3})?Z$/, '+08:00');
  }
  if (typeof value !== 'string') return undefined;
  const wallClock = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})(:\d{2})?(?:\.\d+)?$/.exec(value.trim());
  return wallClock ? `${wallClock[1]}T${wallClock[2]}${wallClock[3] ?? ':00'}+08:00` : value;
}

/** `toServerTime` for a time every item has; '' when the server left it out */
export const toRequiredServerTime = (value: unknown): string => toServerTime(value) ?? '';

/**
 * A string field of a JSON answer, entity-decoded (the server escapes them: `&amp;`, and for HTML fields such as a
 * homework description, `&lt;p&gt;`); `undefined` when missing or blank. Not for `.html()` of a parsed page, which
 * is markup already (`optionalHtml`).
 */
export function optionalText(text: string | undefined | null): string | undefined {
  const trimmed = text?.trim();
  return trimmed ? decodeHTML(trimmed) : undefined;
}

/**
 * The markup of a parsed page's element (`.html()`), trimmed; `undefined` when missing or blank. Not decoded again:
 * that would turn text the page escaped, such as `&lt;div&gt;`, into markup.
 */
export const optionalHtml = (html: string | undefined | null): string | undefined => html?.trim() || undefined;

export const JSONP_EXTRACTOR_NAME = 'thu_learn_lib_jsonp_extractor';

const controlEscape = (c: string) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`;

/**
 * JSON text whose double-quoted strings hold what JSON turns down but a hand-built JSONP body may: a raw control
 * character (such as a tab typed into a room or course name) is escaped, `\'` becomes `'`, and a backslash before a
 * line break (a line continuation) is dropped. Everything else is left for `JSON.parse` to judge.
 */
const relaxedJSONStrings = (text: string): string =>
  text.replace(/"(?:[^"\\]|\\[^])*"/g, (literal) =>
    // oxlint-disable-next-line no-control-regex -- control characters are what it looks for
    literal.replace(/\\([^])|[\u0000-\u001f]/g, (match, escaped: string | undefined) => {
      if (escaped === undefined) return controlEscape(match);
      if (escaped === "'") return "'";
      if (escaped === '\n' || escaped === '\r') return '';
      if (escaped < ' ') return controlEscape(escaped);
      return match;
    }),
  );

/**
 * The argument of a `thu_learn_lib_jsonp_extractor(...)` JSONP body, parsed as JSON. The body is never run as code,
 * so whatever the registrar (or anything between) sends can't execute in the app. Browsers run it as JavaScript,
 * though, so the registrar's own page still works when one event's text holds a string JSON turns down; those strings
 * are read leniently (`relaxedJSONStrings`) rather than failing the whole range.
 */
export function extractJSONPResult(jsonp: string): unknown {
  const prefix = `${JSONP_EXTRACTOR_NAME}(`;
  const body = jsonp.trim().replace(/;$/, '').trimEnd();
  if (!body.startsWith(prefix) || !body.endsWith(')')) {
    throw apiError(FailReason.INVALID_RESPONSE, jsonp.slice(0, 200));
  }
  const argument = body.slice(prefix.length, -1);
  try {
    return JSON.parse(argument);
  } catch (err) {
    try {
      return JSON.parse(relaxedJSONStrings(argument));
    } catch {
      throw apiError(FailReason.INVALID_RESPONSE, { error: String(err), text: jsonp.slice(0, 200) });
    }
  }
}

export function formatFileSize(size: number): string {
  // this logic is extracted from `judgeSize` function from Web Learning
  if (size < 1024) return size + 'B';
  if (size < 1024 * 1024) return (size / 1024).toFixed(2) + 'K';
  if (size < 1024 * 1024 * 1024) return (size / 1024 / 1024).toFixed(2) + 'M';
  return (size / 1024 / 1024 / 1024).toFixed(2) + 'G';
}

/**
 * Base64 of UTF-8 text, as the server sends notice content, questions and teacher homework descriptions; `''` when
 * missing or not base64. Uses `atob`, which Node and Hermes both have; bytes that aren't UTF-8 come back one character
 * per byte.
 */
export function decodeBase64(value: unknown): string {
  if (typeof value !== 'string' || !value) return '';
  let bytes: string;
  try {
    bytes = atob(value.replace(/\s/g, ''));
  } catch {
    return '';
  }
  return decodeUtf8(bytes) ?? bytes;
}

/**
 * Strict, so bytes that aren't UTF-8 throw instead of becoming U+FFFD; `ignoreBOM` keeps a leading U+FEFF as text.
 * `undefined` where there is no `TextDecoder`.
 */
const utf8Decoder =
  typeof TextDecoder === 'function' ? new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }) : undefined;

/**
 * `bytes` (one character per byte, as `atob` gives) read as UTF-8, or `undefined` if they aren't UTF-8. Every notice
 * of every list goes through here, so it uses `TextDecoder` where there is one and `decodeUtf8Bytes` elsewhere, both
 * several times faster than percent-encoding each byte for `decodeURIComponent`.
 */
function decodeUtf8(bytes: string): string | undefined {
  if (!utf8Decoder) return decodeUtf8Bytes(bytes);
  const array = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) array[i] = bytes.charCodeAt(i);
  try {
    return utf8Decoder.decode(array);
  } catch {
    return undefined;
  }
}

/** how many code units `decodeUtf8Bytes` collects before turning them into a string (well under engines' argument limits) */
const CHUNK = 8192;

/**
 * `bytes` (one character per byte) read as UTF-8 in plain JavaScript, or `undefined` if they aren't UTF-8. As strict
 * as `TextDecoder`'s fatal mode and `decodeURIComponent`: no overlong forms, surrogates, code points past U+10FFFF or
 * cut-off sequences. Exported for tests.
 */
export function decodeUtf8Bytes(bytes: string): string | undefined {
  let text = '';
  const units: number[] = [];
  for (let i = 0; i < bytes.length;) {
    const lead = bytes.charCodeAt(i);
    let point: number;
    if (lead < 0x80) {
      point = lead;
      i += 1;
    } else {
      // the continuation bytes the lead byte asks for, and the least code point that needs that many
      let count: number;
      let least: number;
      if (lead >= 0xc2 && lead <= 0xdf) {
        count = 1;
        least = 0x80;
      } else if (lead >= 0xe0 && lead <= 0xef) {
        count = 2;
        least = 0x800;
      } else if (lead >= 0xf0 && lead <= 0xf4) {
        count = 3;
        least = 0x10000;
      } else {
        return undefined;
      }
      // the lead byte's payload: the bits after its `count + 1` leading ones and a zero
      point = lead & (0x3f >> count);
      if (i + count >= bytes.length) return undefined;
      for (let k = 1; k <= count; k++) {
        const next = bytes.charCodeAt(i + k);
        if ((next & 0xc0) !== 0x80) return undefined;
        point = (point << 6) | (next & 0x3f);
      }
      if (point < least || point > 0x10ffff || (point >= 0xd800 && point <= 0xdfff)) return undefined;
      i += count + 1;
    }
    if (point > 0xffff) units.push(0xd800 + ((point - 0x10000) >> 10), 0xdc00 + ((point - 0x10000) & 0x3ff));
    else units.push(point);
    if (units.length >= CHUNK) {
      text += String.fromCharCode(...units);
      units.length = 0;
    }
  }
  return text + String.fromCharCode(...units);
}

/** whether `item` is selected by a `DetailSelector` (`undefined` means `'none'`) */
export const isSelected = <T>(selector: DetailSelector<T> | undefined, item: T): boolean =>
  selector === 'all' || (typeof selector === 'function' && selector(item));

/** a 0 / 1 flag, which the server sends as a number, a string or (in older answers) a boolean */
export const isSet = (flag: unknown): boolean => flag === true || Number(flag) === 1;

/** a count or size, which the server sends as a number or a string */
export const toNumber = (value: unknown): number => Number(value ?? 0) || 0;

/**
 * A descriptive field typed as text (a name, a file type, a place): a number becomes its digits, and anything else
 * that isn't a string (missing, `null`) is `''`, so callers can use it as the string its type says it is.
 */
export const toText = (value: unknown): string =>
  typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';

/** `isFavorite` (`sfsc`) and `comment` (`bznr`), which every list item carries */
export const favoriteFields = (raw: { sfsc?: unknown; bznr?: unknown }): { isFavorite: boolean; comment?: string } => ({
  isFavorite: raw.sfsc === YES,
  comment: typeof raw.bznr === 'string' ? raw.bznr : undefined,
});
