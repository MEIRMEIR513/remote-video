// Remote Video: stream video FILES from this computer to your browser.
// Not a virtual browser — plain HTML5 playback of local files over HTTP.
// Node 18+, zero dependencies. Auth is ON by default.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { spawn } = require('child_process');

const DIRECT_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ogv']);
const TRANSCODE_EXTS = new Set(['.mkv', '.avi']);
const VIDEO_EXTS = new Set([...DIRECT_EXTS, ...TRANSCODE_EXTS]);
const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime',
  '.webm': 'video/webm', '.ogv': 'video/ogg',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo',
};
const COOKIE_NAME = 'rv_token';

function timingSafeEqualStr(a, b) {
  const ba = Buffer.from(String(a || ''));
  const bb = Buffer.from(String(b || ''));
  if (ba.length !== bb.length) {
    // Still compare against itself to avoid an obvious length shortcut.
    crypto.timingSafeEqual(bb, bb);
    return false;
  }
  return crypto.timingSafeEqual(ba, bb);
}

function isInside(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel));
}

// Resolve a user-supplied relative path inside videoDir.
// Returns absolute real path, or null on traversal / symlink escape / missing.
function resolveSafePath(videoDir, relPath) {
  if (!relPath || relPath.includes('\0')) return null;
  let decoded;
  try { decoded = decodeURIComponent(relPath); } catch { return null; }
  if (decoded.includes('\0')) return null;
  const root = path.resolve(videoDir);
  const candidate = path.resolve(root, '.' + path.sep + decoded.replace(/^[/\\]+/, ''));
  if (!isInside(root, candidate) || candidate === root) return null;
  let realRoot, realCandidate;
  try {
    realRoot = fs.realpathSync(root);
    realCandidate = fs.realpathSync(candidate);
  } catch { return null; }
  if (!isInside(realRoot, realCandidate) || realCandidate === realRoot) return null;
  return realCandidate;
}

// Parse a single HTTP Range. Returns {start,end}, null (no/invalid header
// to ignore is NOT used here), or {error:416} for unsatisfiable/bad ranges.
function parseRange(header, size) {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(String(header).trim());
  if (!m || (m[1] === '' && m[2] === '')) return { error: 416 };
  let start, end;
  if (m[1] === '') {
    const suffix = parseInt(m[2], 10);
    if (!suffix || size === 0) return { error: 416 };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
    if (start >= size || start > end) return { error: 416 };
  }
  return { start, end };
}

function srtToVtt(srt) {
  const body = String(srt)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n').replace(/\r/g, '\n')
    .replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
  return 'WEBVTT\n\n' + body.trim() + '\n';
}

function subtitleInfo(absVideoPath) {
  const base = absVideoPath.replace(/\.[^.]+$/, '');
  if (fs.existsSync(base + '.vtt')) return { hasSubtitles: true, subtitleFormat: 'vtt' };
  if (fs.existsSync(base + '.srt')) return { hasSubtitles: true, subtitleFormat: 'srt' };
  return { hasSubtitles: false, subtitleFormat: null };
}

function listVideoFiles(videoDir) {
  const root = path.resolve(videoDir);
  const out = [];
  if (!fs.existsSync(root)) return out;
  const realRoot = fs.realpathSync(root);
  const walk = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      let real;
      try { real = fs.realpathSync(abs); } catch { continue; }
      if (!isInside(realRoot, real)) continue; // symlink escape
      const stat = fs.statSync(real);
      if (stat.isDirectory()) { walk(real); continue; }
      if (!stat.isFile()) continue;
      const ext = path.extname(e.name).toLowerCase();
      if (!VIDEO_EXTS.has(ext)) continue;
      out.push({
        path: path.relative(realRoot, real).split(path.sep).join('/'),
        name: e.name,
        size: stat.size,
        mtime: stat.mtime.toISOString(),
        extension: ext.slice(1),
        playable: DIRECT_EXTS.has(ext),
        ...subtitleInfo(real),
      });
    }
  };
  walk(realRoot);
  out.sort((a, b) => a.path.localeCompare(b.path));
  return out;
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function createServer(options = {}) {
  const videoDir = path.resolve(options.videoDir || process.env.VIDEO_DIR || path.join(os.homedir(), 'Videos'));
  const requireToken = options.requireToken !== undefined
    ? options.requireToken
    : process.env.REQUIRE_TOKEN !== '0';
  const token = options.token || process.env.TOKEN || crypto.randomBytes(16).toString('hex');

  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const p = u.pathname;

    // --- auth (on by default) ---
    if (requireToken) {
      const qToken = u.searchParams.get('token');
      if (qToken !== null) {
        if (!timingSafeEqualStr(qToken, token)) {
          res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
          return res.end('Unauthorized');
        }
        // Set cookie, redirect to clean URL without the token.
        u.searchParams.delete('token');
        const clean = u.pathname + (u.search ? u.search : '');
        res.writeHead(302, {
          Location: clean,
          'Set-Cookie': `${COOKIE_NAME}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 60 * 24 * 30}`,
        });
        return res.end();
      }
      if (!timingSafeEqualStr(parseCookies(req)[COOKIE_NAME], token)) {
        res.writeHead(401, { 'Content-Type': 'text/plain; charset=utf-8' });
        return res.end('Unauthorized — open the URL printed at startup (it contains the token).');
      }
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405); return res.end('Method Not Allowed');
    }
    const headOnly = req.method === 'HEAD';

    if (p === '/' || p === '/index.html') {
      const html = fs.readFileSync(path.join(__dirname, 'index.html'));
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(headOnly ? undefined : html);
    }

    if (p === '/api/files') {
      const body = JSON.stringify({ files: listVideoFiles(videoDir) });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(headOnly ? undefined : body);
    }

    if (p.startsWith('/subtitles/')) {
      const rel = p.slice('/subtitles/'.length);
      // Accept either the video path (sidecar lookup) or a direct .vtt/.srt path.
      let subPath = null, isSrt = false;
      const direct = resolveSafePath(videoDir, rel);
      if (direct && /\.(vtt|srt)$/i.test(direct)) {
        subPath = direct; isSrt = /\.srt$/i.test(direct);
      } else if (direct) {
        const base = direct.replace(/\.[^.]+$/, '');
        if (fs.existsSync(base + '.vtt')) subPath = base + '.vtt';
        else if (fs.existsSync(base + '.srt')) { subPath = base + '.srt'; isSrt = true; }
        // Sidecar must still live inside VIDEO_DIR.
        if (subPath && !resolveSafePath(videoDir, path.relative(path.resolve(videoDir), subPath))) subPath = null;
      }
      if (!subPath || !fs.statSync(subPath).isFile()) {
        res.writeHead(404); return res.end('No subtitles');
      }
      let text = fs.readFileSync(subPath, 'utf8');
      if (isSrt) text = srtToVtt(text);
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(headOnly ? undefined : text);
    }

    if (p.startsWith('/video/')) {
      const rel = p.slice('/video/'.length);
      const abs = resolveSafePath(videoDir, rel);
      const ext = abs ? path.extname(abs).toLowerCase() : '';
      if (!abs || !VIDEO_EXTS.has(ext) || !fs.statSync(abs).isFile()) {
        res.writeHead(404); return res.end('Not found');
      }
      const stat = fs.statSync(abs);

      if (u.searchParams.get('mode') === 'transcode') {
        if (headOnly) {
          res.writeHead(200, { 'Content-Type': 'video/mp4' });
          return res.end();
        }
        const ff = spawn('ffmpeg', [
          '-hide_banner', '-loglevel', 'error', '-i', abs,
          '-c:v', 'libx264', '-preset', 'veryfast', '-c:a', 'aac',
          '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
          '-f', 'mp4', 'pipe:1',
        ], { stdio: ['ignore', 'pipe', 'inherit'] });
        ff.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(501, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify({ error: 'ffmpeg is not available on this computer; transcode mode needs ffmpeg installed.' }));
          } else res.destroy();
        });
        ff.on('spawn', () => {
          res.writeHead(200, { 'Content-Type': 'video/mp4', 'Cache-Control': 'no-store' });
          ff.stdout.pipe(res);
        });
        req.on('close', () => { try { ff.kill('SIGKILL'); } catch {} });
        ff.on('close', () => { if (!res.writableEnded) res.end(); });
        return;
      }

      const range = parseRange(req.headers.range, stat.size);
      if (range && range.error) {
        res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` });
        return res.end('Range Not Satisfiable');
      }
      const type = MIME[ext] || 'application/octet-stream';
      if (range) {
        res.writeHead(206, {
          'Content-Type': type,
          'Content-Range': `bytes ${range.start}-${range.end}/${stat.size}`,
          'Accept-Ranges': 'bytes',
          'Content-Length': range.end - range.start + 1,
        });
        if (headOnly) return res.end();
        return fs.createReadStream(abs, { start: range.start, end: range.end }).pipe(res);
      }
      res.writeHead(200, {
        'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': stat.size,
      });
      if (headOnly) return res.end();
      return fs.createReadStream(abs).pipe(res);
    }

    res.writeHead(404); res.end('Not found');
  });

  return { server, videoDir, token, requireToken };
}

if (require.main === module) {
  const PORT = +process.env.PORT || 8080;
  const { server, videoDir, token, requireToken } = createServer();
  if (!fs.existsSync(videoDir)) {
    console.warn(`[warn] VIDEO_DIR does not exist yet: ${videoDir} (listing will be empty)`);
  }
  server.listen(PORT, '127.0.0.1', () => {
    console.log(`Remote Video serving files from ${videoDir}`);
    if (requireToken) console.log(`Open: http://127.0.0.1:${PORT}/?token=${token}`);
    else console.log(`Open: http://127.0.0.1:${PORT}/  (WARNING: authentication is OFF via REQUIRE_TOKEN=0)`);
  });
}

module.exports = {
  createServer, parseRange, resolveSafePath, isInside,
  timingSafeEqualStr, srtToVtt, listVideoFiles, subtitleInfo,
  DIRECT_EXTS, TRANSCODE_EXTS, VIDEO_EXTS,
};
