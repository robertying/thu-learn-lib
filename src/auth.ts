// Login to Web Learning through id.tsinghua.edu.cn (SSO) and logout.

import { parseHtml, select, textOf, visibleTextOf } from './html.ts';
import type { Session } from './request.ts';
import { bodyText, discard, isConnectionError } from './request.ts';
import { encryptSm2 } from './sm2.ts';
import type { Credential } from './types.ts';
import { CourseType, FailReason, Language } from './types.ts';
import * as URLS from './urls.ts';
import { apiError, withoutQuery } from './utils.ts';

/** a `Credential` with everything an SSO login needs */
export type CompleteCredential = Credential & { username: string; password: string; fingerPrint: string };

/** whether `credential` has a username, a password and a fingerprint */
export const isComplete = (credential: Credential | undefined): credential is CompleteCredential =>
  !!credential?.username && !!credential.password && !!credential.fingerPrint;

/**
 * Sign in to id.tsinghua.edu.cn, after `HelperConfig.clearLoginCookies`, and get the address that signs in to Web
 * Learning with its ticket
 */
export async function getRoamingUrl(s: Session, credential: CompleteCredential): Promise<string> {
  const { username, password, fingerPrint, fingerGenPrint = '', fingerGenPrint3 = '' } = credential;
  // start from the login form without an id.tsinghua.edu.cn session: one left in the cookies may be another user's
  try {
    await s.clearLoginCookies?.();
  } catch (err) {
    throw apiError(FailReason.ERROR_SETTING_COOKIES, err);
  }

  let page: string;
  let checkResponse: Response;
  try {
    const loginForm = await s.rawFetch(URLS.ID_LOGIN);
    const sm2publicKey = textOf(select(parseHtml(await bodyText(loginForm)), '#sm2publicKey'));

    const formData = new FormData();
    formData.append('i_user', username);
    formData.append('i_pass', encryptSm2(password, sm2publicKey));
    formData.append('singleLogin', 'on');
    formData.append('fingerPrint', fingerPrint);
    formData.append('fingerGenPrint', fingerGenPrint);
    formData.append('fingerGenPrint3', fingerGenPrint3);
    formData.append('i_captcha', '');
    checkResponse = await s.rawFetch(URLS.ID_LOGIN_CHECK, {
      method: 'POST',
      body: formData,
    });

    if (!checkResponse.ok) {
      discard(checkResponse);
      throw { code: checkResponse.status, text: checkResponse.statusText };
    }
    page = await bodyText(checkResponse);
  } catch (err) {
    // no answer at all: the device is offline or id.tsinghua.edu.cn is unreachable, not a refused login
    if (isConnectionError(err)) throw err;
    throw apiError(FailReason.ERROR_FETCH_FROM_ID, err);
  }

  // id.tsinghua.edu.cn answers with a page whose only link is the roaming URL (with the ticket), or with the login form
  // again (with its links to the password reset, guides, phone and mail) for a wrong password
  const pageUrl = checkResponse.url;
  const body = parseHtml(page);
  const roaming = roamingUrlOf(select(body, 'a[href*="ticket="]')[0]?.attribs.href);
  if (roaming) return roaming;
  if (select(body, '#theform, form[action*="/auth/login/check"]').length > 0 && select(body, '#i_pass').length > 0) {
    throw apiError(FailReason.BAD_CREDENTIAL, oneLine(textOf(select(body, '#msg_note, .alert-danger'))) || undefined);
  }
  if (asksSecondFactor(pageUrl, page, oneLine(textOf(body)))) {
    throw apiError(FailReason.DEVICE_NOT_TRUSTED, withoutQuery(pageUrl) || undefined);
  }
  // something else, e.g. a locked account, maintenance or a page added since: not a wrong password, and not a server
  // that failed to answer
  throw apiError(FailReason.UNEXPECTED_ID_RESPONSE, {
    status: checkResponse.status,
    contentType: checkResponse.headers.get('Content-Type') ?? undefined,
    length: page.length,
    text: oneLine(visibleTextOf(select(body, 'body'))).slice(0, 200),
  });
}

/** a link or script of id.tsinghua.edu.cn's second-factor pages */
const SECOND_FACTOR_PATH = /\/(b\/doubleAuth|dist\/doubleauth)\//i;

/**
 * Whether the answer is the second-factor step, where the browser also asks to be trusted, which id.tsinghua.edu.cn
 * shows instead of the ticket for a device fingerprint it doesn't trust: by the page's URL after redirects, a link or
 * script to it, or its wording. `docs/server-behavior.md` ("Login") has what the server answers.
 */
const asksSecondFactor = (url: string, page: string, text: string) =>
  SECOND_FACTOR_PATH.test(url) ||
  SECOND_FACTOR_PATH.test(page) ||
  /二次认证|二次验证|双因素认证|two-factor/i.test(text);

const oneLine = (text: string) => text.replace(/\s+/g, ' ');

/**
 * Where the link with the ticket sends the browser, when that is on Web Learning: the server's own address still
 * works after the entry moves. For a link to anywhere else, `LEARN_ROAMING_ENTRY` with the link's ticket, so the ticket
 * and the session cookies it buys only ever go to Web Learning.
 */
const roamingUrlOf = (href: string | undefined): string | undefined => {
  if (!href) return undefined;
  let url: URL;
  try {
    url = new URL(href, URLS.ID_PREFIX);
  } catch {
    return undefined;
  }
  const ticket = url.searchParams.get('ticket');
  if (!ticket) return undefined;
  return url.origin === URLS.LEARN_PREFIX ? url.href : URLS.LEARN_AUTH_ROAM(ticket);
};

/** log in with the `CredentialProvider`; `NO_CREDENTIAL` without one, or when it gives an incomplete credential */
export async function loginWithProvider(s: Session): Promise<void> {
  const credential = await s.provider?.();
  if (!isComplete(credential)) throw apiError(FailReason.NO_CREDENTIAL);
  return login(s, credential);
}

/** trade a ticket from id.tsinghua.edu.cn for a Web Learning session; only the answer's status matters */
async function signIn(s: Session, credential: CompleteCredential): Promise<Response> {
  const res = await s.rawFetch(await getRoamingUrl(s, credential));
  discard(res);
  return res;
}

/** log in through id.tsinghua.edu.cn, then read the CSRF token and the website language from the homepage */
export async function login(s: Session, credential: CompleteCredential): Promise<void> {
  let loginResponse = await signIn(s, credential);
  // the ticket may have expired, such as when the system suspended the app between the two requests;
  // id.tsinghua.edu.cn has just taken the credentials, so asking it for another one is safe
  if (loginResponse.status === 401) loginResponse = await signIn(s, credential);
  if (!loginResponse.ok) {
    throw apiError(FailReason.ERROR_ROAMING, { status: loginResponse.status });
  }
  const homepage = await s.rawFetch(URLS.LEARN_HOMEPAGE(CourseType.STUDENT));
  const courseListPageSource: string = await bodyText(homepage);
  const tokenRegex = /^.*&_csrf=(\S*)".*$/gm;
  const tokenMatches = [...courseListPageSource.matchAll(tokenRegex)];
  if (tokenMatches.length === 0) {
    throw apiError(FailReason.INVALID_RESPONSE, {
      error: 'cannot fetch CSRF token from source',
      status: homepage.status,
    });
  }
  s.csrfToken = tokenMatches[0][1];
  // only now, so a failed login leaves the session it didn't replace with that session's fingerprints
  const { fingerPrint, fingerGenPrint = '', fingerGenPrint3 = '' } = credential;
  s.fingerprints = { fingerPrint, fingerGenPrint, fingerGenPrint3 };
  // the homepage loads e.g. `/f/wlxt/common/languagejs?lang=zh_CN&v=845`
  const langRegex = /\/f\/wlxt\/common\/languagejs\?lang=(zh|en)/g;
  const langMatches = [...courseListPageSource.matchAll(langRegex)];
  if (langMatches.length !== 0) s.lang = langMatches[0][1] === 'en' ? Language.EN : Language.ZH;
}

/**
 * Log out of Web Learning. The CSRF token and fingerprints are forgotten before the request goes out, so the next
 * request logs in again even when the logout fails, and a logout answered late never clears a login made since.
 */
export async function logout(s: Session): Promise<void> {
  s.csrfToken = '';
  s.fingerprints = undefined;
  discard(await s.rawFetch(URLS.LEARN_LOGOUT, { method: 'POST' }));
}
