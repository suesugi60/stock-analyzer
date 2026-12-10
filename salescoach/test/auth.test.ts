import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hashPassword, verifyPassword, randomToken, sha256Hex,
  SESSION_COOKIE, SESSION_DAYS, INVITE_DAYS, LOGIN_MAX_FAILS, LOGIN_LOCK_MS, PASSWORD_MIN,
} from '../src/auth.ts';

test('パスワードは往復で一致し、別のパスワードでは一致しない', async () => {
  const h = await hashPassword('correct horse');
  assert.match(h, /^pbkdf2\$100000\$[0-9a-f]{32}\$[0-9a-f]{64}$/);
  assert.equal(await verifyPassword('correct horse', h), true);
  assert.equal(await verifyPassword('wrong horse', h), false);
  assert.equal(await verifyPassword('correct horse', 'garbage'), false);
});

test('同じパスワードでもソルトが違うのでハッシュは毎回違う', async () => {
  const a = await hashPassword('same');
  const b = await hashPassword('same');
  assert.notEqual(a, b);
});

test('トークンは 64 文字の hex で毎回違う', async () => {
  const t1 = randomToken();
  const t2 = randomToken();
  assert.match(t1, /^[0-9a-f]{64}$/);
  assert.notEqual(t1, t2);
  assert.equal(await sha256Hex('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

test('定数', () => {
  assert.equal(SESSION_COOKIE, 'sc_session');
  assert.equal(SESSION_DAYS, 30);
  assert.equal(INVITE_DAYS, 7);
  assert.equal(LOGIN_MAX_FAILS, 5);
  assert.equal(LOGIN_LOCK_MS, 300000);
  assert.equal(PASSWORD_MIN, 8);
});
