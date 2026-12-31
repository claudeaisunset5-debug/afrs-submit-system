'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { detectImageMime, buildMultipart } = require('../lib/nidw');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);

test('detectImageMime recognizes allowed formats', () => {
  assert.equal(detectImageMime(PNG), 'image/png');
  assert.equal(detectImageMime(JPEG), 'image/jpeg');
  assert.equal(detectImageMime(Buffer.from('RIFF1234WEBP')), 'image/webp');
  assert.equal(detectImageMime(Buffer.from('plain text')), '');
});

test('buildMultipart includes fields and file', () => {
  const { boundary, buffer } = buildMultipart(
    { cipher_b64: 'TOKEN123', photoUrl: '' },
    { name: 'face.png', mime: 'image/png', buffer: PNG }
  );
  const text = buffer.toString('latin1');
  assert.match(text, new RegExp(`--${boundary}`));
  assert.match(text, /name="cipher_b64"\r\n\r\nTOKEN123/);
  assert.match(text, /filename="face\.png"/);
});

test('end-to-end /api/verify bootstraps CSRF and relays multipart to NIDW mock', async () => {
  let received = null;
  const upstream = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/nid-pub/') {
      res.writeHead(200, {
        'Content-Type': 'text/html',
        'Set-Cookie': ['JSESSIONID=abc123; Path=/nid-pub'],
      });
      return res.end('<html><head><meta name="_csrf" content="CSRF-TOKEN-42"></head></html>');
    }
    if (req.method === 'POST' && req.url === '/nid-pub/claim-account/v2-afrs-check/MATCH') {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        received = {
          csrf: req.headers['x-csrf-token'],
          cookie: req.headers.cookie,
          contentType: req.headers['content-type'],
          body: Buffer.concat(chunks).toString('latin1'),
        };
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'MATCH', success: true }));
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));

  process.env.NID_TARGET_URL = `http://127.0.0.1:${upstream.address().port}/nid-pub/claim-account/v2-afrs-check/MATCH`;
  delete process.env.ACCESS_KEY;
  const { server } = require('../server');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  function postMultipart(fields, fileBuf) {
    const boundary = 'testBoundary123';
    const parts = [];
    for (const [k, v] of Object.entries(fields)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    }
    if (fileBuf) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="photo_file"; filename="face.png"\r\nContent-Type: image/png\r\n\r\n`));
      parts.push(fileBuf);
      parts.push(Buffer.from('\r\n'));
    }
    parts.push(Buffer.from(`--${boundary}--\r\n`));
    const body = Buffer.concat(parts);
    return new Promise((resolve, reject) => {
      const req = http.request({
        hostname: '127.0.0.1', port, path: '/api/verify', method: 'POST',
        headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length },
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
      });
      req.on('error', reject);
      req.end(body);
    });
  }

  try {
    const ok = await postMultipart({ cipher_b64: '  ABC \n 123 ', photoUrl: '' }, PNG);
    assert.equal(ok.status, 200);
    assert.equal(ok.json.status, 'MATCH');
    assert.equal(received.csrf, 'CSRF-TOKEN-42');
    assert.match(received.cookie, /JSESSIONID=abc123/);
    assert.match(received.contentType, /multipart\/form-data/);
    assert.match(received.body, /name="cipher_b64"\r\n\r\nABC123/);
    assert.match(received.body, /filename="face\.png"/);

    const override = await postMultipart({
      cipher_b64: 'TOKEN2',
      photoUrl: '',
      session_cookie: 'JSESSIONID=fixed-session',
      csrf_token: 'FIXED-CSRF',
    }, null);
    assert.equal(override.status, 200);
    assert.equal(received.csrf, 'FIXED-CSRF');
    assert.equal(received.cookie, 'JSESSIONID=fixed-session');

    const badPhoto = await postMultipart({ cipher_b64: 'TOKEN', photoUrl: '' }, Buffer.from('not an image'));
    assert.equal(badPhoto.status, 422);
    assert.equal(badPhoto.json.success, false);

    const stats = await new Promise((resolve, reject) => {
      http.get({ hostname: '127.0.0.1', port, path: '/api/stats' }, (res) => {
        let s = '';
        res.on('data', (c) => (s += c));
        res.on('end', () => resolve(JSON.parse(s)));
      }).on('error', reject);
    });
    assert.ok(stats.used >= 1);
  } finally {
    await new Promise((r) => server.close(r));
    await new Promise((r) => upstream.close(r));
    delete process.env.NID_TARGET_URL;
  }
});
