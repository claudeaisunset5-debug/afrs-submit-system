'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { extractJobId, isImageUrl } = require('../lib/extract');

test('extractJobId finds jobId in QR URL query params', () => {
  const r = extractJobId({
    qrUrl: 'https://prportal.nidw.gov.bd/nid-pub/afrs/v3/qr?jobId=ABC-123&ts=9',
  });
  assert.equal(r.jobId, 'ABC-123');
  assert.equal(r.source, 'qr');
});

test('extractJobId handles nested URL and path patterns', () => {
  const nested = extractJobId({
    qrUrl: 'https://example.com/redirect?url=' + encodeURIComponent('https://nidw.gov.bd/frs/job/JOB_99'),
  });
  assert.equal(nested.jobId, 'JOB_99');
  assert.equal(nested.source, 'qr-nested');

  const path = extractJobId({ qrContent: 'https://services.nidw.gov.bd/nid-pub/frs/job/XYZ789' });
  assert.equal(path.jobId, 'XYZ789');
});

test('extractJobId prefers explicit jobId and returns null when absent', () => {
  assert.equal(extractJobId({ jobId: ' MANUAL ', qrUrl: 'https://x.test/?jobId=A' }).jobId, 'MANUAL');
  assert.equal(extractJobId({ qrUrl: 'https://example.com/plain' }), null);
  assert.equal(isImageUrl('https://example.com/qr.png?x=1'), true);
  assert.equal(isImageUrl('https://example.com/page'), false);
});

test('end-to-end submit through local proxy to mocked upstream', async () => {
  let received = null;
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      received = {
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'PROCESSING', jobId: 'ABC-123' }));
    });
  });
  await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
  const upPort = upstream.address().port;

  process.env.AFRS_BASE_URL = `http://127.0.0.1:${upPort}`;
  process.env.AFRS_TIMEOUT_MS = '5000';
  process.env.AFRS_RETRIES = '0';
  const { server } = require('../server');
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;

  const post = (path, body) =>
    new Promise((resolve, reject) => {
      const data = JSON.stringify(body);
      const req = http.request(
        { hostname: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString('utf8')) }));
        }
      );
      req.on('error', reject);
      req.end(data);
    });

  try {
    const ok = await post('/api/submit', {
      imageUrl: 'https://example.com/photo.jpg',
      qrUrl: 'https://example.com/scan?jobId=ABC-123',
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.jobId, 'ABC-123');
    assert.equal(ok.json.response.json.status, 'PROCESSING');
    assert.equal(received.method, 'POST');
    assert.match(received.url, /^\/nid-pub\/afrs\/v3\/commence\?jobId=ABC-123$/);
    assert.equal(received.body,
      'imageUrl=https://example.com/photo.jpg\nqrCodeUrl=https://example.com/scan?jobId=ABC-123');

    const jsonMode = await post('/api/submit', {
      imageUrl: 'https://example.com/photo.jpg',
      qrUrl: 'https://example.com/scan?jobId=ABC-123',
      bodyMode: 'json',
    });
    assert.equal(jsonMode.status, 200);
    assert.deepEqual(JSON.parse(received.body), {
      imageUrl: 'https://example.com/photo.jpg',
      qrCodeUrl: 'https://example.com/scan?jobId=ABC-123',
    });

    const missing = await post('/api/submit', {
      imageUrl: 'https://example.com/photo.jpg',
      qrUrl: 'https://example.com/plain',
    });
    assert.equal(missing.status, 400);
    assert.equal(missing.json.code, 'MISSING_JOB_ID');
  } finally {
    await new Promise((r) => server.close(r));
    await new Promise((r) => upstream.close(r));
  }
});
