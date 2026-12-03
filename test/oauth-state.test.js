import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { registerHooks } from 'node:module';
import { once } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createApp, eventHandler, getQuery, sendRedirect, toNodeListener } from 'h3';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '#imports') return nextResolve('h3', context);
    if (specifier === '~~/shared/utils/constants') {
      return nextResolve(new URL('../shared/utils/constants.js', import.meta.url).href, context);
    }
    if (specifier === './utils' && context.parentURL?.includes('/server/utils/')) {
      return nextResolve(new URL('../server/utils/utils.js', import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { startOAuthLogin, verifyOAuthCallback, handleInvalidGrant, handleAccessTokenErrorResponse } =
  await import('../server/utils/utils.js');
const { defineOAuthIdAustriaEventHandler } = await import('../server/utils/idaustria-oauth.ts');
const { defineOAuthUSPEventHandler } = await import('../server/utils/usp-oauth.ts');

test('OAuth callback diagnostics and retry handling', async (t) => {
  const warnings = [];
  const originalWarn = console.warn;
  const originalGetUserSession = globalThis.getUserSession;
  const originalSendRedirect = globalThis.sendRedirect;
  let user;
  console.warn = (...args) => warnings.push(args);
  globalThis.getUserSession = async () => ({ user });
  globalThis.sendRedirect = sendRedirect;

  const app = createApp();
  app.use(
    '/start',
    eventHandler((event) => startOAuthLogin(event, 'idaustria')),
  );
  app.use(
    '/verify',
    eventHandler((event) => verifyOAuthCallback(event, 'idaustria', getQuery(event).state)),
  );
  app.use(
    '/other-provider',
    eventHandler((event) => verifyOAuthCallback(event, 'usp', getQuery(event).state)),
  );
  app.use(
    '/error',
    eventHandler(async (event) => {
      const { source, reason, error } = getQuery(event);
      return handleInvalidGrant(event, 'ID Austria', {
        data: { error, oauthErrorSource: source, oauthStateFailureReason: reason },
      });
    }),
  );
  for (const [path, provider, defineHandler] of [
    ['/idaustria', 'ID Austria', defineOAuthIdAustriaEventHandler],
    ['/usp', 'USP', defineOAuthUSPEventHandler],
  ]) {
    app.use(
      path,
      defineHandler({
        config: { clientId: 'client', clientSecret: 'secret' },
        onSuccess: () => assert.fail('Unexpected successful login'),
        onError: (event, error) => handleInvalidGrant(event, provider, error),
      }),
    );
  }
  const server = createServer(toNodeListener(app)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.close();
    console.warn = originalWarn;
    globalThis.getUserSession = originalGetUserSession;
    globalThis.sendRedirect = originalSendRedirect;
  });
  const base = `http://127.0.0.1:${server.address().port}`;

  const start = await fetch(`${base}/start`);
  const { state, code_challenge, code_challenge_method } = await start.json();
  const cookie = start.headers.getSetCookie()[0].split(';')[0];
  const verifier = decodeURIComponent(cookie.split('=')[1]).split('.')[1];
  assert.equal(code_challenge_method, 'S256');
  assert.equal(code_challenge, createHash('sha256').update(verifier).digest('base64url'));
  assert.match(start.headers.getSetCookie()[0], /Max-Age=600/);
  assert.match(start.headers.getSetCookie()[0], /HttpOnly/);
  assert.match(start.headers.getSetCookie()[0], /SameSite=Lax/);
  const secondStart = await fetch(`${base}/start`);
  const { state: secondState } = await secondStart.json();
  const secondCookie = secondStart.headers.getSetCookie()[0].split(';')[0];
  const secondVerifier = decodeURIComponent(secondCookie.split('=')[1]).split('.')[1];
  assert.notEqual(cookie.split('=')[0], secondCookie.split('=')[0]);

  async function verify(query, cookieHeader, deletedCookie) {
    const response = await fetch(`${base}/verify${query}`, {
      headers: cookieHeader ? { cookie: cookieHeader } : {},
    });
    if (deletedCookie) {
      assert.match(response.headers.get('set-cookie'), new RegExp(`^${deletedCookie}=;`));
    } else {
      assert.equal(response.headers.get('set-cookie'), null);
    }
    return response.json();
  }

  const bothCookies = `${cookie}; ${secondCookie}`;
  assert.deepEqual(await verify('?state=other', bothCookies), { reason: 'state_mismatch' });
  assert.deepEqual(await verify(`?state=${secondState}`, bothCookies, secondCookie.split('=')[0]), {
    codeVerifier: secondVerifier,
  });
  assert.deepEqual(await verify(`?state=${state}`, bothCookies, cookie.split('=')[0]), {
    codeVerifier: verifier,
  });
  assert.deepEqual(await verify(`?state=${state}`, cookie, cookie.split('=')[0]), {
    codeVerifier: verifier,
  });
  assert.deepEqual(await verify(`?state=${state}`), { reason: 'missing_cookie' });
  assert.deepEqual(await verify(`?state=${state}`, 'idaustria-oauth=.verifier'), {
    reason: 'missing_cookie_state',
  });
  assert.deepEqual(await verify(`?state=${state}`, 'idaustria-oauth=state.'), {
    reason: 'missing_cookie_verifier',
  });
  assert.deepEqual(await verify('', cookie), { reason: 'missing_callback_state' });
  assert.deepEqual(await verify('?state=one&state=two', cookie), {
    reason: 'invalid_callback_state',
  });
  assert.deepEqual(await verify('?state=other', cookie), { reason: 'state_mismatch' });
  assert.deepEqual(
    await verify(`?state=${state}`, `idaustria-oauth=${state}.legacy-verifier`, 'idaustria-oauth'),
    { codeVerifier: 'legacy-verifier' },
  );
  assert.deepEqual(await verify('?state=other', `idaustria-oauth=${state}.legacy-verifier`), {
    reason: 'state_mismatch',
  });
  const otherProvider = await fetch(`${base}/other-provider?state=${state}`, {
    headers: { cookie },
  });
  assert.deepEqual(await otherProvider.json(), { reason: 'missing_cookie' });

  const response = await fetch(
    `${base}/error?error=invalid_state&source=local&reason=state_mismatch`,
    { redirect: 'manual' },
  );
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), '/account');
  assert.match(response.headers.get('set-cookie'), /login-retry=true/);
  assert.equal(warnings[0][0], 'ID Austria OAuth login failed: invalid_state');
  assert.equal(warnings[0][1].source, 'local');
  assert.equal(warnings[0][1].reason, 'state_mismatch');
  assert.equal(warnings[0][1].loggedIn, false);

  await fetch(`${base}/error?error=invalid_state&source=provider_callback&reason=untrusted`, {
    redirect: 'manual',
  });
  assert.equal(warnings[1][1].source, 'provider_callback');
  assert.equal(warnings[1][1].reason, undefined);

  user = { login: 'example' };
  const loggedInResponse = await fetch(`${base}/error?error=invalid_grant&source=provider_token`, {
    redirect: 'manual',
  });
  assert.equal(loggedInResponse.status, 302);
  assert.equal(loggedInResponse.headers.get('location'), '/account');
  assert.equal(loggedInResponse.headers.get('set-cookie'), null);
  assert.equal(warnings[2][1].loggedIn, true);
  assert.equal(warnings[2][1].source, 'provider_token');

  for (const [path, provider] of [
    ['/idaustria', 'ID Austria'],
    ['/usp', 'USP'],
  ]) {
    await fetch(`${base}${path}?code=example&state=example`, { redirect: 'manual' });
    assert.equal(warnings.at(-1)[0], `${provider} OAuth login failed: invalid_state`);
    assert.equal(warnings.at(-1)[1].source, 'local');
    assert.equal(warnings.at(-1)[1].reason, 'missing_cookie');

    await fetch(`${base}${path}?error=invalid_state`, { redirect: 'manual' });
    assert.equal(warnings.at(-1)[1].source, 'provider_callback');
    assert.equal(warnings.at(-1)[1].reason, undefined);
  }

  const tokenError = handleAccessTokenErrorResponse(
    {},
    'idaustria',
    { error: 'invalid_grant' },
    (_event, error) => error,
  );
  assert.equal(tokenError.data.oauthErrorSource, 'provider_token');
});
