const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const {
  createServer, parseRange, resolveSafePath, srtToVtt, listVideoFiles,
} = require('../server.js');

let dir, outside, server, base;
const TOKEN = 'test-token-123';

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-videos-'));
  outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rv-outside-'));
  fs.writeFileSync(path.join(dir, 'movie.mp4'), Buffer.from('0123456789abcdef'));
  fs.writeFileSync(path.join(dir, 'movie.srt'),
    '1\n00:00:01,000 --> 00:00:03,500\nשלום עולם\n');
  fs.writeFileSync(path.join(dir, 'clip.mkv'), Buffer.from('mkv-bytes'));
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a video');
  fs.mkdirSync(path.join(dir, 'sub'));
  fs.writeFileSync(path.join(dir, 'sub', 'nested.webm'), Buffer.from('webm'));
  fs.writeFileSync(path.join(outside, 'secret.mp4'), Buffer.from('secret'));
  try { fs.symlinkSync(path.join(outside, 'secret.mp4'), path.join(dir, 'escape.mp4')); } catch {}

  ({ server } = createServer({ videoDir: dir, token: TOKEN, requireToken: true }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const authed = (url, opts = {}) => fetch(url, {
  ...opts, headers: { ...(opts.headers || {}), Cookie: `rv_token=${TOKEN}` },
});

test('parseRange: normal, open-ended, suffix, clamped', () => {
  assert.deepEqual(parseRange('bytes=0-3', 16), { start: 0, end: 3 });
  assert.deepEqual(parseRange('bytes=10-', 16), { start: 10, end: 15 });
  assert.deepEqual(parseRange('bytes=-4', 16), { start: 12, end: 15 });
  assert.deepEqual(parseRange('bytes=0-999', 16), { start: 0, end: 15 });
  assert.equal(parseRange(undefined, 16), null);
});

test('parseRange: unsatisfiable / bad ranges give 416', () => {
  assert.deepEqual(parseRange('bytes=16-', 16), { error: 416 });
  assert.deepEqual(parseRange('bytes=5-2', 16), { error: 416 });
  assert.deepEqual(parseRange('bytes=-0', 16), { error: 416 });
  assert.deepEqual(parseRange('nonsense', 16), { error: 416 });
});

test('resolveSafePath rejects traversal and symlink escape', () => {
  assert.ok(resolveSafePath(dir, 'movie.mp4'));
  assert.ok(resolveSafePath(dir, 'sub/nested.webm'));
  assert.equal(resolveSafePath(dir, '../secret.mp4'), null);
  assert.equal(resolveSafePath(dir, '..%2fsecret.mp4'), null);
  assert.equal(resolveSafePath(dir, '/etc/passwd'), null);
  assert.equal(resolveSafePath(dir, 'escape.mp4'), null);
  assert.equal(resolveSafePath(dir, 'missing.mp4'), null);
});

test('listVideoFiles filters extensions and flags playability/subtitles', () => {
  const files = listVideoFiles(dir);
  const paths = files.map((f) => f.path);
  assert.ok(paths.includes('movie.mp4'));
  assert.ok(paths.includes('sub/nested.webm'));
  assert.ok(paths.includes('clip.mkv'));
  assert.ok(!paths.includes('notes.txt'));
  assert.ok(!paths.includes('escape.mp4'));
  const movie = files.find((f) => f.path === 'movie.mp4');
  assert.equal(movie.playable, true);
  assert.equal(movie.hasSubtitles, true);
  assert.equal(movie.subtitleFormat, 'srt');
  assert.equal(files.find((f) => f.path === 'clip.mkv').playable, false);
});

test('srtToVtt converts timestamps and adds header', () => {
  const vtt = srtToVtt('1\n00:00:01,000 --> 00:00:03,500\nHello\n');
  assert.ok(vtt.startsWith('WEBVTT'));
  assert.ok(vtt.includes('00:00:01.000 --> 00:00:03.500'));
  assert.ok(vtt.includes('Hello'));
});

test('auth is required by default', async () => {
  const r = await fetch(base + '/api/files');
  assert.equal(r.status, 401);
  const bad = await fetch(base + '/?token=wrong');
  assert.equal(bad.status, 401);
});

test('token in URL sets HttpOnly cookie and redirects to clean URL', async () => {
  const r = await fetch(base + '/?token=' + TOKEN, { redirect: 'manual' });
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/');
  assert.match(r.headers.get('set-cookie') || '', /HttpOnly/);
  assert.match(r.headers.get('set-cookie') || '', /SameSite=Lax/);
});

test('range request returns 206 with correct bytes', async () => {
  const r = await authed(base + '/video/movie.mp4', { headers: { Range: 'bytes=4-7' } });
  assert.equal(r.status, 206);
  assert.equal(r.headers.get('content-range'), 'bytes 4-7/16');
  assert.equal(r.headers.get('accept-ranges'), 'bytes');
  assert.equal(await r.text(), '4567');
});

test('bad range returns 416, HEAD works, traversal is 404', async () => {
  const bad = await authed(base + '/video/movie.mp4', { headers: { Range: 'bytes=99-' } });
  assert.equal(bad.status, 416);
  const head = await authed(base + '/video/movie.mp4', { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal(head.headers.get('content-length'), '16');
  const trav = await authed(base + '/video/..%2fsecret.mp4');
  assert.equal(trav.status, 404);
});

test('subtitles endpoint converts sidecar SRT to WebVTT', async () => {
  const r = await authed(base + '/subtitles/movie.mp4');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type') || '', /text\/vtt/);
  const body = await r.text();
  assert.ok(body.startsWith('WEBVTT'));
  assert.ok(body.includes('00:00:01.000 --> 00:00:03.500'));
});
