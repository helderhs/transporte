import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readConfig } from '../src/config';

test('com DISABLE_OFFLINE o servidor só liga com um PostgreSQL', () => {
  const url = 'postgres://a:b@127.0.0.1:5432/c';
  assert.throws(() => readConfig({ DISABLE_OFFLINE: 'true' }), /DATABASE_URL/);
  assert.throws(() => readConfig({ DISABLE_OFFLINE: 'true', DATABASE_URL: '  ' }), /DATABASE_URL/);
  assert.throws(() => readConfig({ DISABLE_OFFLINE: 'sim' }), /true ou false/);
  assert.equal(readConfig({ DISABLE_OFFLINE: 'true', DATABASE_URL: url }).databaseUrl, url);
  assert.equal(readConfig({ DISABLE_OFFLINE: 'false' }).databaseUrl, null);
  assert.equal(readConfig({}).databaseUrl, null);
});
