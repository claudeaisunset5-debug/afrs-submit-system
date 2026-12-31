'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { requestUpstream, buildTarget, DEFAULT_BASE } = require('./lib/upstream');
const { extractJobId, isHttpUrl, isImageUrl } = require('./lib/extract');
const { submitVerification } = require('./lib/nidw');

const DATA_DIR = path.join(__dirname, 'data');
const USAGE_FILE = path.join(DATA_DIR, 'usage.json');

const PUBLIC_DIR = path.join(__dirname, 'public');
const LOG_DIR = path.join(__dirname, 'logs');

const config = {
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  accessKey: process.env.ACCESS_KEY || '',
  baseUrl: process.env.AFRS_BASE_URL || DEFAULT_BASE,
  endpoint: process.env.AFRS_ENDPOINT || '/nid-pub/afrs/v3/commence',
  method: (process.env.AFRS_METHOD || 'POST').toUpperCase(),
  timeoutMs: Number(process.env.AFRS_TIMEOUT_MS || 45000),
  retries: Number(process.env.AFRS_RETRIES ?? 2),
  bodyMode: process.env.AFRS_BODY_MODE || 'text',
  preSession: process.env.AFRS_PRE_SESSION === 'true',
};

const history = [];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, obj) {
  const data = JSON.stringify(obj, null, 2);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(data),
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  });
  res.end(data);
}

function readJson(req, maxBytes = 262144) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function safeEndpoint(endpoint) {
  const value = String(endpoint || config.endpoint).trim();
  const target = buildTarget({ baseUrl: config.baseUrl, endpoint: value });
  const base = new URL(config.baseUrl);
  if (target.origin !== base.origin || !target.pathname.startsWith('/nid-pub/')) {
    return null;
  }
  return target.pathname;
}

function isAuthorized(req) {
  if (!config.accessKey) return true;
  const supplied = req.headers['x-access-key'] ||
    String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const a = Buffer.from(String(supplied || ''));
  const b = Buffer.from(config.accessKey);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function readUsage() {
  try {
    const data = JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
    return Math.max(0, Number(data.used) || 0);
  } catch {
    return 0;
  }
}

function incrementUsage() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = USAGE_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ used: readUsage() + 1 }));
    fs.renameSync(tmp, USAGE_FILE);
  } catch {
    // counter is cosmetic
  }
}

function readRaw(req, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseMultipart(buffer, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(contentType || '');
  if (!m) return { fields: {}, file: null };
  const boundary = Buffer.from('--' + (m[1] || m[2]));
  const fields = {};
  let file = null;
  let start = buffer.indexOf(boundary);
  while (start !== -1) {
    const next = buffer.indexOf(boundary, start + boundary.length);
    if (next === -1) break;
    let seg = buffer.subarray(start + boundary.length, next);
    if (seg.subarray(0, 2).toString() === '\r\n') seg = seg.subarray(2);
    if (seg.subarray(-2).toString() === '\r\n') seg = seg.subarray(0, -2);
    const end = seg.indexOf('\r\n\r\n');
    if (end !== -1) {
      const head = seg.subarray(0, end).toString('utf8');
      const body = seg.subarray(end + 4);
      const name = /name="([^"]+)"/i.exec(head);
      if (name) {
        const fn = /filename="([^"]*)"/i.exec(head);
        if (fn) {
          const ct = /Content-Type:\s*([^\r\n]+)/i.exec(head);
          file = { name: fn[1] || 'photo', mime: ct ? ct[1].trim() : '', buffer: body };
        } else {
          fields[name[1]] = body.toString('utf8');
        }
      }
    }
    start = next;
  }
  return { fields, file };
}

function appendLog(entry) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    fs.appendFileSync(path.join(LOG_DIR, 'requests.ndjson'), JSON.stringify(entry) + '\n');
  } catch {
    // logging is best-effort
  }
}

function serveStatic(res, urlPath) {
  const rel = urlPath === '/' ? 'index.html' : decodeURIComponent(urlPath).replace(/^\/+/, '');
  const full = path.resolve(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR + path.sep) && full !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.readFile(full, (err, data) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(full).toLowerCase()] || 'application/octet-stream' });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const p = parsed.pathname;

  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    });
    return res.end();
  }

  if (p === '/api/config' && req.method === 'GET') {
    return sendJson(res, 200, {
      port: config.port,
      host: config.host,
      baseUrl: config.baseUrl,
      endpoint: config.endpoint,
      method: config.method,
      timeoutMs: config.timeoutMs,
      retries: config.retries,
      bodyMode: config.bodyMode,
      preSession: config.preSession,
      authRequired: !!config.accessKey,
      jobIdParamsRecognized: ['jobId', 'job_id', 'frsJob', 'qrJob', 'job'],
    });
  }

  if (p === '/api/history' && req.method === 'GET') {
    if (!isAuthorized(req)) {
      return sendJson(res, 401, { ok: false, code: 'UNAUTHORIZED', error: 'Access key সঠিক নয়' });
    }
    return sendJson(res, 200, { items: history.slice(0, 30) });
  }

  if (p === '/api/stats' && req.method === 'GET') {
    return sendJson(res, 200, { used: readUsage() });
  }

  if (p === '/api/mode' && req.method === 'GET') {
    return sendJson(res, 200, { demo: !!process.env.NID_TARGET_URL });
  }

  if (p === '/api/verify' && req.method === 'POST') {
    if (!isAuthorized(req)) {
      return sendJson(res, 401, { success: false, message: 'Access key সঠিক নয়' });
    }
    try {
      const raw = await readRaw(req, 6 * 1024 * 1024);
      const ct = req.headers['content-type'] || '';
      let input;
      if (/multipart\/form-data/i.test(ct)) {
        const parsed = parseMultipart(raw, ct);
        input = {
          cipherB64: parsed.fields.cipher_b64 || '',
          photoUrl: parsed.fields.photoUrl || '',
          photoFile: parsed.file,
          sessionCookie: parsed.fields.session_cookie || parsed.fields.sessionCookie || '',
          csrfToken: parsed.fields.csrf_token || parsed.fields.csrfToken || '',
        };
      } else {
        const body = JSON.parse(raw.toString('utf8') || '{}');
        input = {
          cipherB64: body.cipher_b64 || body.cipherB64 || '',
          photoUrl: body.photoUrl || '',
          sessionCookie: body.session_cookie || body.sessionCookie || '',
          csrfToken: body.csrf_token || body.csrfToken || '',
          photoFile: body.photo_base64
            ? {
                name: body.photo_name || 'photo.jpg',
                mime: '',
                buffer: Buffer.from(String(body.photo_base64).replace(/^data:image\/[a-z]+;base64,/i, ''), 'base64'),
              }
            : null,
        };
      }
      const result = await submitVerification(input);
      if (result.relayed) incrementUsage();
      return sendJson(res, result.status, result.payload);
    } catch (err) {
      return sendJson(res, 400, { success: false, message: err.message || 'Invalid request' });
    }
  }

  // Lightweight health check for Render/load balancers — must not depend on NIDW latency.
  if (p === '/api/health' && req.method === 'GET') {
    return sendJson(res, 200, { ok: true, service: 'afrs-submit-system', at: new Date().toISOString() });
  }

  if (p === '/api/upstream-check' && req.method === 'GET') {
    const started = Date.now();
    const result = await requestUpstream({
      baseUrl: config.baseUrl,
      endpoint: '/nid-pub/',
      method: 'GET',
      bodyMode: 'query',
      timeoutMs: Math.min(config.timeoutMs, 20000),
      retries: 0,
    });
    return sendJson(res, 200, {
      upstream: config.baseUrl,
      reachable: !!result.status,
      status: result.status,
      elapsedMs: Date.now() - started,
      error: result.error || null,
    });
  }

  if (p === '/api/submit' && req.method === 'POST') {
    if (!isAuthorized(req)) {
      return sendJson(res, 401, { ok: false, code: 'UNAUTHORIZED', error: 'Access key সঠিক নয়' });
    }
    let input;
    try {
      input = await readJson(req);
    } catch (err) {
      return sendJson(res, 400, { ok: false, code: 'BAD_REQUEST', error: err.message });
    }

    const imageUrl = String(input.imageUrl || input.photoUrl || '').trim();
    const token = String(input.token || '').trim();
    const qrUrl = String(input.qrUrl || (token ? token : '')).trim();
    const qrContent = String(input.qrContent || '').trim();

    if (imageUrl && !(isHttpUrl(imageUrl) || /^data:image\//i.test(imageUrl))) {
      return sendJson(res, 400, {
        ok: false,
        success: false,
        code: 'INVALID_IMAGE_URL',
        error: 'সঠিক ছবির URL দিন (http/https অথবা data:image)',
      });
    }
    if (!qrUrl && !qrContent && !input.jobId) {
      return sendJson(res, 400, {
        ok: false,
        success: false,
        code: 'INVALID_QR_URL',
        error: 'QR কোডের URL / টেক্সট অথবা jobId দিন',
      });
    }

    const found = extractJobId({ jobId: input.jobId, qrUrl, qrContent });
    if (!found && input.force !== true) {
      return sendJson(res, 400, {
        ok: false,
        code: 'MISSING_JOB_ID',
        error: 'QR কোড/URL-এ কোনো jobId পাওয়া যায়নি। QR ইমেজ হলে ক্লায়েন্ট ডিকোড করবে, নাহলে jobId ম্যানুয়ালি দিন।',
        qrIsImage: isImageUrl(qrUrl),
        qrUrl,
      });
    }

    const endpoint = safeEndpoint(input.endpoint);
    if (!endpoint) {
      return sendJson(res, 400, { ok: false, code: 'INVALID_ENDPOINT', error: 'অনুমোদিত এন্ডপয়েন্ট নয়' });
    }
    const bodyMode = ['none', 'text', 'json', 'form', 'query'].includes(input.bodyMode)
      ? input.bodyMode
      : config.bodyMode;
    const body = {};
    if (imageUrl) body.imageUrl = imageUrl;
    if (qrUrl) body.qrCodeUrl = qrUrl;
    if (qrContent) body.qrContent = qrContent;
    if (input.includeAliases === true) {
      body.photoUrl = imageUrl;
      body.image = imageUrl;
      body.qrUrl = qrUrl;
    }
    if (input.extra && typeof input.extra === 'object' && !Array.isArray(input.extra)) {
      Object.assign(body, input.extra);
    }

    const query = found ? { jobId: found.jobId } : {};
    if (input.extraQuery && typeof input.extraQuery === 'object') {
      Object.assign(query, input.extraQuery);
    }

    const result = await requestUpstream({
      baseUrl: config.baseUrl,
      endpoint,
      method: config.method,
      query,
      body,
      bodyMode,
      timeoutMs: config.timeoutMs,
      retries: config.retries,
      preSession: config.preSession,
    });

    const record = {
      at: new Date().toISOString(),
      imageUrl,
      qrUrl,
      jobId: found ? found.jobId : null,
      jobIdSource: found ? found.source : null,
      endpoint,
      bodyMode,
      status: result.status,
      ok: result.ok,
      elapsedMs: result.elapsedMs,
      error: result.error || null,
      responseBody: result.body ? result.body.slice(0, 2000) : null,
    };
    history.unshift(record);
    if (history.length > 30) history.length = 30;
    appendLog(record);
    if (result.status) incrementUsage();

    const rawBody = result.body ? result.body.slice(0, 4000) : '';
    const cleanBody = /<body[^>]*>([\s\S]*?)<\/body>/i.test(rawBody)
      ? rawBody.match(/<body[^>]*>([\s\S]*?)<\/body>/i)[1].replace(/<[^>]+>/g, '').trim()
      : rawBody;
    const message =
      (result.parsed && typeof result.parsed === 'object'
        ? result.parsed.message || result.parsed.error || cleanBody
        : cleanBody || result.error) || 'No response from verification service.';
    const hint = found
      ? null
      : "This endpoint requires a valid 'jobId' (query parameter). Provide a QR URL/data containing jobId, or enter jobId manually; the service rejects unknown or expired jobIds.";

    return sendJson(res, 200, {
      ok: result.ok,
      success: result.ok,
      http_status: result.status || 502,
      message: typeof message === 'string' ? message : JSON.stringify(message),
      hint,
      diagnostics: {
        jobId: found ? found.jobId : null,
        jobIdSource: found ? found.source : null,
        endpoint: result.request.url,
        elapsedMs: result.elapsedMs,
      },
      raw_body: rawBody,
      jobId: found ? found.jobId : null,
      jobIdSource: found ? found.source : null,
      extractedDecodedUrl: found ? found.decodedUrl : null,
      status: result.status,
      statusText: result.statusText,
      headers: result.headers,
      response: result.parsed,
      request: result.request,
      elapsedMs: result.elapsedMs,
      error: result.error || null,
    });
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    return serveStatic(res, p);
  }
  sendJson(res, 405, { ok: false, error: 'Method not allowed' });
});

if (require.main === module) {
  server.listen(config.port, config.host, () => {
    console.log(`AFRS Submit System → http://${config.host}:${config.port}`);
    console.log(`Upstream: ${config.method} ${config.baseUrl}${config.endpoint}`);
  });
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
  process.on('SIGINT', () => server.close(() => process.exit(0)));
}

module.exports = { server, config };
