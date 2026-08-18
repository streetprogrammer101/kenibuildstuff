import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const app = JSON.parse(fs.readFileSync(new URL('../app.json', import.meta.url)));
const api = fs.readFileSync(new URL('../src/api.ts', import.meta.url), 'utf8');
const backend = fs.readFileSync(new URL('../../webmail_index.php', import.meta.url), 'utf8');
const worker = fs.readFileSync(new URL('../../push_worker.php', import.meta.url), 'utf8');

test('production app identity is configured', () => {
  assert.equal(app.expo.android.package, 'com.kenibuildstuff.mail');
  assert.ok(app.expo.extra.eas.projectId);
});

test('mail API uses HTTPS and admin auth is separate', () => {
  assert.match(api, /https:\/\/mail\.kenibuildstuff\.com\/\?api=1/);
  assert.match(api, /X-KBS-ADMIN-TOKEN/);
});

test('storage and email attachment limits are present', () => {
  assert.match(backend, /500 \* 1024 \* 1024/);
  assert.match(backend, /50 \* 1024 \* 1024/);
});

test('private file actions exist', () => {
  for (const action of ['upload_file', 'download_file', 'delete_file']) assert.match(backend, new RegExp(`action === '${action}'`));
});

test('push worker is CLI-only and fail-closed', () => {
  assert.match(worker, /PHP_SAPI !== 'cli'/);
  assert.match(worker, /KBS_PUSH_MAILBOX_PASSWORD/);
  assert.match(worker, /exp\.host\/--\/api\/v2\/push\/send/);
});
