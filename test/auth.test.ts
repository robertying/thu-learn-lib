import { describe, expect, it } from 'vitest';

import { CourseType, FailReason, Language, ROAMING_ENTRY_URL, SSO_LOGIN_URL } from '../src/index.ts';
import * as URLS from '../src/urls.ts';
import { urlOf } from '../src/utils.ts';
import {
  FINGERPRINT,
  FakeServer,
  PASSWORD,
  USERNAME,
  credential,
  html,
  withSemesterList,
} from './helpers/fake-server.ts';

/** a server whose SSO check answers with the second-factor `page`, reached at `url` after redirects */
const secondFactor = (page: string, url?: string) =>
  new FakeServer().on(
    'POST',
    URLS.ID_LOGIN_CHECK,
    () => {
      const res = html(page);
      if (url) Object.defineProperty(res, 'url', { value: url });
      return res;
    },
    { public: true },
  );

/** a server whose SSO check answers with a link to `href`, and that signs in at `entry` */
const handingOut = (href: string, entry: string) => {
  const server = new FakeServer();
  return server
    .on('POST', URLS.ID_LOGIN_CHECK, () => html(`<html><body><a href="${href}">go</a></body></html>`), {
      public: true,
    })
    .on('GET', entry, (req) => server.fetch(URLS.LEARN_AUTH_ROAM(req.url.searchParams.get('ticket') ?? '')), {
      public: true,
    });
};

describe('login', () => {
  it('logs in through SSO and reads the CSRF token and language', async () => {
    const server = new FakeServer();
    server.lang = 'en';
    const helper = server.helper();

    await helper.login(credential);

    expect(helper.getCSRFToken()).toBe('csrf-1');
    expect(helper.getCurrentLanguage()).toBe(Language.EN);
    expect(server.loginCount).toBe(1);
    // login form, credential check, roaming, course page for the token
    expect(server.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      `GET ${URLS.ID_LOGIN}`,
      `POST ${URLS.ID_LOGIN_CHECK}`,
      `GET ${URLS.LEARN_ROAMING_ENTRY}`,
      `GET ${URLS.LEARN_HOMEPAGE(CourseType.STUDENT)}`,
    ]);
    // the password is SM2-encrypted, never sent in clear
    const form = server.requests[1].form!;
    expect(form.get('i_user')).toBe(USERNAME);
    expect(form.get('i_pass')).not.toContain(PASSWORD);
    expect(form.get('fingerPrint')).toBe(FINGERPRINT);
  });

  it('signs in to Web Learning with the ticket at the roaming entry under /f/', async () => {
    const server = new FakeServer();
    await server.helper().login(credential);
    expect(server.requests[2].url.href).toBe(
      'https://learn.tsinghua.edu.cn/f/j_spring_security_thauth_roaming_entry?ticket=ticket-1',
    );
  });

  it('exports the addresses the login starts and ends at', async () => {
    const server = new FakeServer();
    await server.helper().login(credential);
    expect(server.requests[0].url.href).toBe(SSO_LOGIN_URL);
    expect(server.requests[2].url.href).toBe(`${ROAMING_ENTRY_URL}?ticket=ticket-1`);
  });

  describe('with the link id.tsinghua.edu.cn answers with', () => {
    it('signs in where the link points when that is on Web Learning', async () => {
      const moved = `${URLS.LEARN_PREFIX}/g/roaming_entry`;
      const server = handingOut(`${moved}?ticket=ticket-1&from=id`, moved);
      const helper = server.helper();
      await helper.login(credential);
      expect(server.requests[2].url.href).toBe(`${moved}?ticket=ticket-1&from=id`);
      expect(helper.getCSRFToken()).toBe('csrf-1');
    });

    it('does not take a link that is no address for the ticket', async () => {
      const server = handingOut('https://[learn?ticket=ticket-1', 'https://unused.example.com/');
      await expect(server.helper().login(credential)).rejects.toHaveProperty(
        'reason',
        FailReason.UNEXPECTED_ID_RESPONSE,
      );
      expect(server.requests).toHaveLength(2);
    });

    it.each([
      ['another host', 'https://learn.tsinghua.edu.cn.example.com/f/entry?ticket=ticket-1'],
      ['plain http', 'http://learn.tsinghua.edu.cn/g/roaming_entry?ticket=ticket-1'],
      ['id.tsinghua.edu.cn itself', '/do/off/ui/auth/next?ticket=ticket-1'],
    ])('takes only the ticket to the known entry when the link points to %s', async (_, href) => {
      const server = handingOut(href, 'https://unused.example.com/');
      await server.helper().login(credential);
      expect(server.requests[2].url.href).toBe(URLS.LEARN_AUTH_ROAM('ticket-1'));
    });
  });

  it('uses the CredentialProvider when called without arguments', async () => {
    const server = new FakeServer();
    const helper = server.helper({ provider: () => Promise.resolve(credential) });
    await helper.login();
    expect(server.loginCount).toBe(1);
  });

  it('rejects with NO_CREDENTIAL without credentials or provider', async () => {
    const server = new FakeServer();
    const helper = server.helper();
    await expect(helper.login()).rejects.toHaveProperty('reason', FailReason.NO_CREDENTIAL);
    await expect(helper.getSemesterIdList()).rejects.toHaveProperty('reason', FailReason.NO_CREDENTIAL);
    expect(server.requests).toHaveLength(0);
  });

  it('rejects an incomplete credential with NO_CREDENTIAL, without asking the provider or the SSO server', async () => {
    const server = new FakeServer();
    let asked = 0;
    const helper = server.helper({ provider: () => (asked++, credential) });
    await expect(helper.login({ username: USERNAME, password: PASSWORD })).rejects.toEqual({
      reason: FailReason.NO_CREDENTIAL,
    });
    expect(asked).toBe(0);
    expect(server.requests).toEqual([]);
  });

  it('rejects with NO_CREDENTIAL when the provider returns no fingerprint', async () => {
    const server = new FakeServer();
    const helper = server.helper({ provider: () => ({ username: USERNAME, password: PASSWORD }) });
    await expect(helper.login()).rejects.toHaveProperty('reason', FailReason.NO_CREDENTIAL);
  });

  it('rejects with BAD_CREDENTIAL and the page message for a wrong password', async () => {
    const server = new FakeServer();
    const helper = server.helper();
    await expect(helper.login({ ...credential, password: 'wrong' })).rejects.toEqual({
      reason: FailReason.BAD_CREDENTIAL,
      extra: '您的用户名或密码不正确，请重试！',
    });
    expect(server.loginCount).toBe(0);
  });

  it('takes the ticket from the roaming link, not from the first link on the page', async () => {
    const server = new FakeServer().on(
      'POST',
      URLS.ID_LOGIN_CHECK,
      () =>
        html(
          `<html><body><a href="/f/recovery/password/reset">reset</a><a href="${URLS.LEARN_AUTH_ROAM('ticket-1')}&x=y">go</a></body></html>`,
        ),
      { public: true },
    );
    await server.helper().login(credential);
    expect(server.loginCount).toBe(1);
  });

  it('rejects with UNEXPECTED_ID_RESPONSE, not BAD_CREDENTIAL, for a page that is neither the ticket nor the login form', async () => {
    const page = '<html><body><p>账号已锁定</p><a href="/f/help">help</a><script>var x = 1;</script></body></html>';
    const server = new FakeServer().on('POST', URLS.ID_LOGIN_CHECK, () => html(page), { public: true });
    await expect(server.helper().login(credential)).rejects.toEqual({
      reason: FailReason.UNEXPECTED_ID_RESPONSE,
      extra: { status: 200, contentType: 'text/html', length: page.length, text: '账号已锁定help' },
    });
  });

  it.each([
    [
      'a form sent to the login check without a password field',
      '<html><body><form id="theform" action="/do/off/ui/auth/login/check"><input id="i_code"/></form><p>请输入验证码</p></body></html>',
    ],
    ['a password field outside the login form', '<html><body><p>请修改密码</p><input id="i_pass"/></body></html>'],
  ])('rejects with UNEXPECTED_ID_RESPONSE, not BAD_CREDENTIAL, for %s', async (_, page) => {
    const server = new FakeServer().on('POST', URLS.ID_LOGIN_CHECK, () => html(page), { public: true });
    await expect(server.helper().login(credential)).rejects.toHaveProperty('reason', FailReason.UNEXPECTED_ID_RESPONSE);
  });

  describe('for a device fingerprint id.tsinghua.edu.cn does not trust', () => {
    it('rejects with DEVICE_NOT_TRUSTED when the check is redirected to the second factor', async () => {
      const url = `${URLS.ID_PREFIX}/b/doubleAuth/login/view`;
      const server = secondFactor('<html><body><div id="app"></div></body></html>', `${url}?state=secret`);
      await expect(server.helper().login(credential)).rejects.toEqual({
        reason: FailReason.DEVICE_NOT_TRUSTED,
        extra: url,
      });
      expect(server.loginCount).toBe(0);
    });

    it('rejects with DEVICE_NOT_TRUSTED for a page that sends the browser to the second factor', async () => {
      const server = secondFactor(
        '<html><body><script>window.location.href = "/b/doubleAuth/login/view";</script></body></html>',
      );
      await expect(server.helper().login(credential)).rejects.toHaveProperty('reason', FailReason.DEVICE_NOT_TRUSTED);
    });

    it('rejects with DEVICE_NOT_TRUSTED for a page that asks for it in words', async () => {
      const server = secondFactor('<html><body><p>请完成二次认证</p></body></html>');
      await expect(server.helper().login(credential)).rejects.toHaveProperty('reason', FailReason.DEVICE_NOT_TRUSTED);
    });

    it('rejects with DEVICE_NOT_TRUSTED for a page that only loads the second-factor script', async () => {
      const server = secondFactor(
        '<html><head><title>Login</title></head><body><div id="root"></div><script src="/v2/dist/doubleauth/doubleAuth.bundle.js?v=20261208062934"></script></body></html>',
      );
      await expect(server.helper().login(credential)).rejects.toHaveProperty('reason', FailReason.DEVICE_NOT_TRUSTED);
    });

    it('rejects with DEVICE_NOT_TRUSTED for a page that asks for 二次验证', async () => {
      const server = secondFactor('<html><body><p>本次登录需要进行二次验证</p></body></html>');
      await expect(server.helper().login(credential)).rejects.toHaveProperty('reason', FailReason.DEVICE_NOT_TRUSTED);
    });
  });

  it('rejects with ERROR_FETCH_FROM_ID when the SSO server answers with an error', async () => {
    const server = new FakeServer().on('POST', URLS.ID_LOGIN_CHECK, () => new Response('', { status: 502 }), {
      public: true,
    });
    await expect(server.helper().login(credential)).rejects.toEqual({
      reason: FailReason.ERROR_FETCH_FROM_ID,
      extra: { code: 502, text: '' },
    });
  });

  it('rejects with ERROR_FETCH_FROM_ID when the login form comes without its key', async () => {
    const server = new FakeServer().on('GET', URLS.ID_LOGIN, () => html('<html><body>维护中</body></html>'), {
      public: true,
    });
    await expect(server.helper().login(credential)).rejects.toHaveProperty('reason', FailReason.ERROR_FETCH_FROM_ID);
    // the password is not sent to a page that didn't ask for it
    expect(server.requests).toHaveLength(1);
  });

  it('rejects with NETWORK_ERROR, not ERROR_FETCH_FROM_ID, when the SSO server is not reached', async () => {
    const error = new TypeError('Network request failed');
    const offline = new FakeServer().helper({ fetch: () => Promise.reject(error) });
    await expect(offline.login(credential)).rejects.toEqual({
      reason: FailReason.NETWORK_ERROR,
      extra: error,
    });
  });

  it('rejects with REQUEST_TIMEOUT, not ERROR_FETCH_FROM_ID, when the SSO server does not answer in time', async () => {
    const server = new FakeServer().on('POST', URLS.ID_LOGIN_CHECK, () => new Promise<Response>(() => {}), {
      public: true,
    });
    await expect(server.helper({ requestTimeout: 20 }).login(credential)).rejects.toHaveProperty(
      'reason',
      FailReason.REQUEST_TIMEOUT,
    );
  });

  it('rejects with NETWORK_ERROR when the connection drops while roaming', async () => {
    const server = new FakeServer();
    const helper = server.helper({
      fetch: (input, init) =>
        typeof input === 'string' && input.startsWith(URLS.LEARN_AUTH_ROAM('').split('?')[0])
          ? Promise.reject(new TypeError('fetch failed'))
          : server.fetch(input, init),
    });
    await expect(helper.login(credential)).rejects.toHaveProperty('reason', FailReason.NETWORK_ERROR);
  });

  it('gets another ticket when Web Learning turns the first one down', async () => {
    const server = new FakeServer();
    let refused = 0;
    const helper = server.helper({
      fetch: (input, init) => {
        if (typeof input === 'string' && input.startsWith(URLS.LEARN_AUTH_ROAM('').split('?')[0]) && refused === 0) {
          refused += 1;
          return Promise.resolve(new Response('', { status: 401 }));
        }
        return server.fetch(input, init);
      },
    });
    await helper.login(credential);
    expect(server.count(URLS.ID_LOGIN_CHECK)).toBe(2);
    expect(helper.getCSRFToken()).toBe('csrf-1');
  });

  it('rejects with ERROR_ROAMING when Web Learning turns two tickets down', async () => {
    const server = new FakeServer().on('GET', URLS.LEARN_AUTH_ROAM(''), () => new Response('', { status: 401 }), {
      public: true,
    });
    const helper = server.helper();
    await expect(helper.login(credential)).rejects.toEqual({
      reason: FailReason.ERROR_ROAMING,
      extra: { status: 401 },
    });
    expect(server.count(URLS.ID_LOGIN_CHECK)).toBe(2);
    expect(helper.getCSRFToken()).toBe('');
  });

  it('rejects with INVALID_RESPONSE when the homepage has no CSRF token', async () => {
    const server = new FakeServer().on('GET', URLS.LEARN_HOMEPAGE(CourseType.STUDENT), () => html('<html></html>'), {
      public: true,
    });
    await expect(server.helper().login(credential)).rejects.toEqual({
      reason: FailReason.INVALID_RESPONSE,
      extra: { error: 'cannot fetch CSRF token from source', status: 200 },
    });
  });

  it('rejects with INVALID_RESPONSE, not a TypeError, when reading the homepage fails', async () => {
    const server = new FakeServer();
    const homepage = URLS.LEARN_HOMEPAGE(CourseType.STUDENT);
    // a body that can't be read as text, as a fetch implementation might answer
    const fetch: typeof server.fetch = async (input, init) =>
      urlOf(input) === homepage ? ({ text: undefined } as unknown as Response) : server.fetch(input, init);
    await expect(server.helper({ fetch }).login(credential)).rejects.toHaveProperty(
      'reason',
      FailReason.INVALID_RESPONSE,
    );
    await expect(server.helper({ fetch, provider: () => credential }).login()).rejects.toHaveProperty(
      'reason',
      FailReason.INVALID_RESPONSE,
    );
  });

  it('calls clearLoginCookies before every SSO login, also one it starts for an expired session', async () => {
    const server = withSemesterList(new FakeServer());
    const order: string[] = [];
    const helper = server.helper({
      provider: () => credential,
      clearLoginCookies: () => {
        order.push(`clear before request ${server.requests.length}`);
      },
    });
    await helper.login();
    server.expireSession();
    await helper.getSemesterIdList();

    expect(server.loginCount).toBe(2);
    // each before its login form: the first request, and the one after the expired request
    expect(order).toEqual(['clear before request 0', 'clear before request 5']);
    expect(server.requests[5].path).toBe(URLS.ID_LOGIN);
  });

  it('rejects with ERROR_SETTING_COOKIES when clearLoginCookies fails, without a request', async () => {
    const server = new FakeServer();
    const helper = server.helper({ clearLoginCookies: () => Promise.reject(new Error('read-only store')) });
    await expect(helper.login(credential)).rejects.toHaveProperty('reason', FailReason.ERROR_SETTING_COOKIES);
    expect(server.requests).toHaveLength(0);
  });

  it('logs out with one POST and forgets the CSRF token', async () => {
    const server = withSemesterList(new FakeServer());
    const helper = await server.loggedInHelper();
    await helper.logout();
    expect(server.count(URLS.LEARN_LOGOUT, 'POST')).toBe(1);
    expect(helper.getCSRFToken()).toBe('');

    // the next request logs in first instead of sending the old token
    await helper.getSemesterIdList();
    expect(server.loginCount).toBe(2);
    expect(server.count(URLS.LEARN_SEMESTER_LIST)).toBe(1);
  });

  it('forgets the CSRF token also when the logout gets no answer', async () => {
    const server = new FakeServer();
    const helper = await server.loggedInHelper({
      fetch: (input, init) =>
        urlOf(input).startsWith(URLS.LEARN_LOGOUT)
          ? Promise.reject(new TypeError('fetch failed'))
          : server.fetch(input, init),
    });
    await expect(helper.logout()).rejects.toHaveProperty('reason', FailReason.NETWORK_ERROR);
    expect(helper.getCSRFToken()).toBe('');
  });

  it('keeps a login made while a logout is still waiting for its answer', async () => {
    const server = new FakeServer();
    let answer!: () => void;
    const helper = await server.loggedInHelper({
      fetch: async (input, init) => {
        if (urlOf(input).startsWith(URLS.LEARN_LOGOUT)) await new Promise<void>((resolve) => (answer = resolve));
        return server.fetch(input, init);
      },
    });
    const logout = helper.logout();
    await helper.login();
    const token = helper.getCSRFToken();
    expect(token).not.toBe('');
    answer();
    await logout;
    expect(helper.getCSRFToken()).toBe(token);
  });
});
