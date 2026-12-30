'use strict';

const http = require('node:http');
const https = require('node:https');

const DEFAULT_BASE = 'https://prportal.nidw.gov.bd';

function buildTarget({ baseUrl, endpoint, query = {} }) {
  const base = new URL(baseUrl || DEFAULT_BASE);
  const path = String(endpoint || '/nid-pub/afrs/v3/commence').trim();
  const target = new URL(path.startsWith('/') ? path : `/${path}`, base);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      target.searchParams.set(k, String(v));
    }
  }
  return target;
}

function serialize({ body = {}, mode = 'text', target }) {
  const payload = body && typeof body === 'object' ? body : {};
  if (mode === 'none') {
    return { data: null, contentType: null };
  }
  if (mode === 'text') {
    const text = Object.entries(payload)
      .filter(([, v]) => v !== undefined && v !== null)
      .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
      .join('\n');
    return { data: text, contentType: 'text/plain; charset=UTF-8' };
  }
  if (mode === 'query') {
    for (const [k, v] of Object.entries(payload)) {
      if (v !== undefined && v !== null) target.searchParams.set(k, String(v));
    }
    return { data: null, contentType: null };
  }
  if (mode === 'form') {
    const params = new URLSearchParams();
    for (const [k, v] of Object.entries(payload)) {
      if (v !== undefined && v !== null) params.set(k, typeof v === 'object' ? JSON.stringify(v) : String(v));
    }
    return { data: params.toString(), contentType: 'application/x-www-form-urlencoded; charset=UTF-8' };
  }
  return { data: JSON.stringify(payload), contentType: 'application/json; charset=UTF-8' };
}

function singleRequest({ target, method, data, contentType, cookie, headers = {}, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const transport = target.protocol === 'http:' ? http : https;
    const reqHeaders = {
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
      Accept: 'application/json, text/plain, */*',
      'Accept-Language': 'bn,en-US;q=0.9,en;q=0.8',
      Origin: `${target.protocol}//${target.host}`,
      Referer: `${target.protocol}//${target.host}/nid-pub/`,
      ...headers,
    };
    if (contentType) reqHeaders['Content-Type'] = contentType;
    if (cookie) reqHeaders.Cookie = cookie;
    if (data !== null) reqHeaders['Content-Length'] = Buffer.byteLength(data);

    const req = transport.request(
      target,
      { method, headers: reqHeaders, agent: false },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const setCookies = res.headers['set-cookie'] || [];
          resolve({
            status: res.statusCode,
            statusText: res.statusMessage,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            cookies: setCookies,
            location: res.headers.location || null,
          });
        });
      }
    );
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error(`Upstream timeout after ${timeoutMs}ms`));
    });
    if (data !== null) req.write(data);
    req.end();
  });
}

function extractSessionCookie(cookies) {
  const jsession = cookies.find((c) => /^JSESSIONID=/i.test(c));
  if (!jsession) return null;
  return jsession.split(';')[0];
}

function parseBody(text) {
  try {
    return { json: JSON.parse(text) };
  } catch {
    return { text };
  }
}

async function requestUpstream(options) {
  const {
    baseUrl,
    endpoint,
    method = 'POST',
    query = {},
    body = {},
    bodyMode = 'text',
    headers = {},
    timeoutMs = 45000,
    retries = 2,
    preSession = false,
  } = options;

  const started = Date.now();
  const target = buildTarget({ baseUrl, endpoint, query });
  const { data, contentType } = serialize({ body, mode: bodyMode, target });
  let cookie = null;

  if (preSession) {
    try {
      const home = buildTarget({ baseUrl, endpoint: '/nid-pub/' });
      const res = await singleRequest({
        target: home,
        method: 'GET',
        data: null,
        contentType: null,
        headers,
        timeoutMs: Math.min(timeoutMs, 15000),
      });
      cookie = extractSessionCookie(res.cookies);
    } catch {
      // Session pre-fetch is best-effort
    }
  }

  let lastError = null;
  let res = null;
  let currentTarget = target;
  let redirects = 0;

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      res = await singleRequest({
        target: currentTarget,
        method,
        data,
        contentType,
        cookie,
        headers,
        timeoutMs,
      });
      for (const c of res.cookies) {
        const pair = c.split(';')[0];
        if (/^(JSESSIONID|SERVERID)=/i.test(pair)) {
          cookie = cookie ? `${cookie}; ${pair}` : pair;
        }
      }
      if ([301, 302, 303, 307, 308].includes(res.status) && res.location && redirects < 3) {
        redirects++;
        currentTarget = new URL(res.location, currentTarget);
        continue;
      }
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }

  if (lastError) {
    return {
      ok: false,
      error: lastError.message,
      status: null,
      headers: null,
      body: null,
      parsed: null,
      request: { method, url: currentTarget.toString(), body: body },
      elapsedMs: Date.now() - started,
    };
  }

  return {
    ok: res.status >= 200 && res.status < 300,
    status: res.status,
    statusText: res.statusText,
    headers: res.headers,
    body: res.body,
    parsed: parseBody(res.body),
    request: { method, url: currentTarget.toString(), body },
    elapsedMs: Date.now() - started,
  };
}

module.exports = { requestUpstream, buildTarget, singleRequest, DEFAULT_BASE };
