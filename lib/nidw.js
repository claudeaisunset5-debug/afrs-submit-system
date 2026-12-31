'use strict';

const { singleRequest } = require('./upstream');

const DEFAULT_TARGET_URL =
  'https://services.nidw.gov.bd/nid-pub/claim-account/v2-afrs-check/MATCH';
const MAX_TOKEN_BYTES = 8192;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const MAX_UPSTREAM_BYTES = 2 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

function targetUrl() {
  return process.env.NID_TARGET_URL || DEFAULT_TARGET_URL;
}

function parseCookies(setCookies = []) {
  const jar = new Map();
  for (const line of setCookies) {
    const pair = line.split(';')[0].trim();
    const eq = pair.indexOf('=');
    if (eq > 0) jar.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim().replace(/^"|"$/g, ''));
  }
  return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
}

/**
 * Spring Security requires a session cookie + CSRF token on POST.
 * Load the public landing page and capture both, mirroring a browser.
 */
async function bootstrapCsrf(url, existingCookie = '') {
  try {
    const u = new URL(url);
    if (!u.host || !u.pathname.includes('/nid-pub/')) return { token: null, cookie: '' };
    const home = new URL('/nid-pub/', u.origin);
    const res = await singleRequest({
      target: home,
      method: 'GET',
      data: null,
      contentType: null,
      cookie: existingCookie || undefined,
      timeoutMs: 12000,
    });
    const meta = res.body.match(/<meta\s+name=["']_csrf["']\s+content=["']([^"']+)["']/i) ||
      res.body.match(/name=["']_csrf["'][^>]*value=["']([^"']+)["']/i);
    return { token: meta ? meta[1] : null, cookie: parseCookies(res.cookies) };
  } catch {
    return { token: null, cookie: '' };
  }
}

function detectImageMime(buf) {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return '';
}

function buildMultipart(fields, file) {
  const boundary = '----AFRSNode' + Math.random().toString(16).slice(2);
  const parts = [];
  for (const [name, value] of Object.entries(fields)) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      'utf8'
    ));
  }
  if (file) {
    parts.push(Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="photo_file"; filename="${file.name.replace(/["\r\n]/g, '_')}"\r\nContent-Type: ${file.mime}\r\n\r\n`,
      'utf8'
    ));
    parts.push(file.buffer);
    parts.push(Buffer.from('\r\n', 'utf8'));
  }
  parts.push(Buffer.from(`--${boundary}--\r\n`, 'utf8'));
  return { boundary, buffer: Buffer.concat(parts) };
}

function isPlaceholderUrl(url) {
  return /^https?:\/\/(?:www\.)?(?:example\.(?:com|org|net)|localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(url);
}

async function submitVerification({
  cipherB64 = '',
  photoUrl = '',
  photoFile = null,
  sessionCookie = '',
  csrfToken = '',
} = {}) {
  const started = Date.now();
  const fail = (status, message, extra = {}) => ({
    status,
    ok: false,
    relayed: false,
    elapsedMs: Date.now() - started,
    payload: { success: false, message, ...extra },
  });

  let token = String(cipherB64 || '').replace(/\s+/g, '');
  let url = String(photoUrl || '').trim();

  if (photoFile && photoFile.buffer && photoFile.buffer.length > 0) {
    url = ''; // chosen file wins over pasted URL
  } else if (url && (isPlaceholderUrl(url) || !/^https?:\/\//i.test(url))) {
    url = ''; // never send placeholder URLs upstream
  }

  if (Buffer.byteLength(token) > MAX_TOKEN_BYTES) {
    return fail(422, 'The token is too long.');
  }

  let file = null;
  if (photoFile && photoFile.buffer && photoFile.buffer.length > 0) {
    if (photoFile.buffer.length > MAX_PHOTO_BYTES) {
      return fail(413, 'The uploaded photo is too large.');
    }
    const mime = detectImageMime(photoFile.buffer);
    if (!ALLOWED_MIME.has(mime)) {
      return fail(422, 'Only JPEG, PNG or WebP images are accepted.');
    }
    file = {
      name: String(photoFile.name || 'photo').slice(0, 120),
      mime,
      buffer: photoFile.buffer,
    };
  }

  if (!token && !url && !file) {
    return fail(400, 'Please provide a token, photo URL, or photo file.');
  }

  const urlTarget = targetUrl();
  // QR tokens are bound to the session that generated them. Use the caller's
  // session cookie/CSRF when supplied; bootstrap the rest from the portal.
  const suppliedCookie = String(sessionCookie || '').trim();
  const suppliedCsrf = String(csrfToken || '').trim();
  let auth;
  if (suppliedCookie && suppliedCsrf) {
    auth = { token: suppliedCsrf, cookie: suppliedCookie };
  } else if (suppliedCookie) {
    const boot = await bootstrapCsrf(urlTarget, suppliedCookie);
    auth = { token: boot.token, cookie: suppliedCookie };
  } else if (suppliedCsrf) {
    const boot = await bootstrapCsrf(urlTarget);
    auth = { token: suppliedCsrf, cookie: boot.cookie };
  } else {
    auth = await bootstrapCsrf(urlTarget);
  }
  const { boundary, buffer } = buildMultipart({ cipher_b64: token, photoUrl: url }, file);

  let res;
  try {
    res = await singleRequest({
      target: new URL(urlTarget),
      method: 'POST',
      data: buffer,
      contentType: `multipart/form-data; boundary=${boundary}`,
      cookie: auth.cookie,
      headers: {
        Accept: 'application/json, text/plain, */*',
        ...(auth.token ? { 'X-CSRF-TOKEN': auth.token } : {}),
        'User-Agent': 'FaceVerificationPanel/2.0 (+Node)',
      },
      timeoutMs: Number(process.env.NID_TIMEOUT_MS || 45000),
    });
  } catch (err) {
    return fail(502, 'Could not reach the verification service. Please try again.', {
      upstream_error: err.message,
    });
  }

  const body = res.body.slice(0, MAX_UPSTREAM_BYTES);
  const code = res.status || 502;

  // Empty 30x means the upstream redirected to sign-in: token/session expired or unauthorized.
  if ([301, 302, 303, 307, 308].includes(code) && !body.trim()) {
    return {
      status: 200,
      ok: false,
      relayed: true,
      elapsedMs: Date.now() - started,
      payload: {
        success: false,
        http_status: code,
        message:
          'The verification service redirected the request to its sign-in page. A valid, authorized token/session is required; this panel cannot create or bypass that authorization.',
        redirect_host: new URL(urlTarget).host,
      },
    };
  }

  let decoded = null;
  try {
    decoded = JSON.parse(body);
  } catch {}

  if (decoded && typeof decoded === 'object') {
    if (decoded.status === 'ERROR' || decoded.success === false) {
      decoded.hint =
        'The QR token was received, but the verification service rejected it. This is usually because the token is expired or belongs to a different browser/app session than this relay. Regenerate the QR in the same session and submit immediately.';
      decoded.diagnostics = {
        csrf_token_obtained: !!auth.token,
        session_cookies_sent: !!auth.cookie,
        session_override: !!(suppliedCookie || suppliedCsrf),
        token_decoded_bytes: (Buffer.from(token, 'base64').toString('binary') || '').length,
        photo_uploaded: !!file,
        upstream_http: code,
      };
    }
    return {
      status: code >= 400 ? code : code || 200,
      ok: code >= 200 && code < 300 && decoded.success !== false && decoded.status !== 'ERROR',
      relayed: true,
      elapsedMs: Date.now() - started,
      payload: decoded,
    };
  }

  return {
    status: code,
    ok: code >= 200 && code < 300,
    relayed: true,
    elapsedMs: Date.now() - started,
    payload: {
      success: code >= 200 && code < 300,
      http_status: code,
      raw_body: body.slice(0, 4000),
    },
  };
}

module.exports = {
  submitVerification,
  bootstrapCsrf,
  buildMultipart,
  detectImageMime,
  DEFAULT_TARGET_URL,
};
