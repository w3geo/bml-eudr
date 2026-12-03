import { createServer } from 'node:http';
import { registerHooks } from 'node:module';
import { once } from 'node:events';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import {
  createApp,
  createError,
  defineEventHandler,
  getHeader,
  readBody,
  toNodeListener,
} from 'h3';

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith('~~/')) {
      return nextResolve(new URL(`../${specifier.slice(3)}.js`, import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  },
});

const { createRateLimiter } = await import('../server/utils/rate-limit.js');
const users = (await import('../server/db/schema/users.js')).default;

test('saving a manually entered LFBIS checks the link tables', async (t) => {
  const client = new PGlite();
  await client.exec(`
    CREATE TABLE lfbis_farm (lfbis varchar(10) NOT NULL, "localId" varchar(25) NOT NULL);
    CREATE TABLE lfbis_field (lfbis varchar(10) NOT NULL, "localId" varchar(25) NOT NULL);
    CREATE TABLE users (
      id varchar(127) PRIMARY KEY, name varchar(127), address varchar(255),
      "identifierType" varchar(3), "identifierValue" varchar(15), "loginProvider" varchar(3),
      otp numeric, "otpExpiresAt" timestamptz, "otpAttempts" smallint NOT NULL DEFAULT 0,
      "otpRequestedAt" timestamptz, "otpRequestWindowStart" timestamptz,
      "otpRequestCount" smallint NOT NULL DEFAULT 0, "createdAt" timestamptz NOT NULL DEFAULT now(),
      "lastLoginAt" timestamptz
    );
    INSERT INTO lfbis_farm VALUES ('1234567', 'farm');
    INSERT INTO lfbis_field VALUES ('7654321', 'field');
  `);
  const db = drizzle({ client });
  await db.insert(users).values(
    ['email', 'ida', 'sms', 'account-limit', 'ip-limit-1', 'ip-limit-2'].map((id) => ({
      id,
      loginProvider: id === 'ida' ? 'IDA' : id === 'sms' ? 'SMS' : 'OTP',
    })),
  );
  const address = { street: 'Hauptstraße 1', postalCode: '1010', city: 'Wien' };
  const sessions = new Map(
    ['email', 'ida', 'sms', 'account-limit', 'ip-limit-1', 'ip-limit-2'].map((id) => [
      id,
      {
        user: { login: id },
        loginProvider: id === 'ida' ? 'IDA' : id === 'sms' ? 'SMS' : 'OTP',
        secure: {
          name: 'Test',
          address,
          ...(id === 'sms' ? { identifierType: 'ONI', identifierValue: '9999999' } : {}),
        },
      },
    ]),
  );
  Object.assign(globalThis, {
    createError,
    createRateLimiter,
    defineEventHandler,
    readBody,
    useDb: () => db,
    getClientIp: (event) => getHeader(event, 'x-test-ip'),
    requireUserSession: async (event) => sessions.get(getHeader(event, 'x-test-user')),
    setUserSession: async (event, session) =>
      sessions.set(getHeader(event, 'x-test-user'), session),
  });
  const handler = (await import('../server/api/users/me.js')).default;
  const app = createApp();
  app.use(
    '/api/users/me',
    defineEventHandler(async (event) => {
      await handler(event);
      return 'OK';
    }),
  );
  const server = createServer(toNodeListener(app)).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
    await client.close();
  });
  const url = `http://127.0.0.1:${server.address().port}/api/users/me`;
  const body = { name: 'Test', address, identifierType: 'ONI', identifierValue: ' 1234567 ' };
  const save = (user, value, ip = user, identifierType = 'ONI') =>
    fetch(url, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'x-test-user': user, 'x-test-ip': ip },
      body: JSON.stringify({ ...body, identifierType, identifierValue: value }),
    });

  assert.equal((await save('email', ' 1234567 ')).status, 200);
  assert.equal(sessions.get('email').secure.identifierValue, '1234567');
  assert.equal((await save('ida', '7654321')).status, 200);
  const missing = await save('email', '9999999');
  assert.equal(missing.status, 400);
  assert.equal((await missing.json()).data.code, 'LFBIS_NOT_FOUND');
  assert.equal(sessions.get('email').secure.identifierValue, '1234567');
  const [stored] = await db.select().from(users).where(eq(users.id, 'email'));
  assert.equal(stored.identifierValue, '1234567');

  // Login-provided identifiers are neither replaced nor checked against the link tables.
  assert.equal((await save('sms', '1234567')).status, 200);
  assert.equal(sessions.get('sms').secure.identifierValue, '9999999');

  for (let i = 0; i < 30; i++) {
    assert.equal((await save('account-limit', '9999999', `account-ip-${i}`)).status, 400);
  }
  assert.equal((await save('account-limit', '1234567', 'new-ip')).status, 429);
  assert.equal((await save('account-limit', '9001234567896', 'new-ip', 'GLN')).status, 200);

  for (let i = 0; i < 30; i++) {
    assert.equal((await save('ip-limit-1', '9999999', 'shared-ip')).status, 400);
  }
  assert.equal((await save('ip-limit-2', '1234567', 'shared-ip')).status, 429);
});
