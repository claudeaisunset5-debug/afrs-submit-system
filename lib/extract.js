'use strict';

const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|svg)(\?|#|$)/i;
const JOB_ID_PARAM = /^(job_?id|frs_?job|qr_?job|job)$/i;
const JOB_ID_PATTERNS = [
  /[?&](?:job_?id|frs_?job|qr_?job)=([^&#\s]+)/i,
  /\/(?:frs\/job|afrs\/[^/]*\/job|job)\/([A-Za-z0-9._~:-]{4,})/i,
  /(?:job_?id|frs[-_]?job)\s*[:=]\s*["']?([A-Za-z0-9._~:-]{4,})/i,
];

function safeUrl(value) {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isHttpUrl(value) {
  if (typeof value !== 'string') return false;
  const u = safeUrl(value);
  return !!u && (u.protocol === 'http:' || u.protocol === 'https:');
}

function isImageUrl(value) {
  if (typeof value !== 'string') return false;
  if (/^data:image\//i.test(value)) return true;
  const u = safeUrl(value);
  if (!u) return false;
  return IMAGE_EXT.test(u.pathname) || /image/i.test(u.search);
}

/**
 * Find a jobId inside a QR URL, a decoded QR payload, or an explicit field.
 * Returns { jobId, source, decodedUrl } or null.
 */
function extractJobId({ jobId, qrUrl, qrContent } = {}) {
  const explicit = typeof jobId === 'string' ? jobId.trim() : '';
  if (explicit) return { jobId: explicit, source: 'explicit', decodedUrl: null };

  const candidates = [qrContent, qrUrl].filter(
    (v) => typeof v === 'string' && v.trim()
  );

  for (const candidate of candidates) {
    const text = candidate.trim();
    const direct = fromText(text);
    if (direct) return { ...direct, source: 'qr' };

    // QR payload may itself be a URL that embeds another URL in a query param
    const u = safeUrl(text);
    if (u) {
      for (const [, val] of u.searchParams.entries()) {
        if (isHttpUrl(val)) {
          const nested = fromText(val);
          if (nested) return { ...nested, source: 'qr-nested', decodedUrl: val };
        }
      }
    }
  }
  return null;
}

function fromText(text) {
  // 1. Query parameter on the URL itself
  const u = safeUrl(text);
  if (u) {
    for (const [key, val] of u.searchParams.entries()) {
      if (JOB_ID_PARAM.test(key) && val.trim()) {
        return { jobId: val.trim(), decodedUrl: text };
      }
    }
  }
  // 2. Common patterns in free-form QR text
  for (const re of JOB_ID_PATTERNS) {
    const m = text.match(re);
    if (m && m[1]) {
      try {
        return { jobId: decodeURIComponent(m[1]), decodedUrl: text };
      } catch {
        return { jobId: m[1], decodedUrl: text };
      }
    }
  }
  return null;
}

module.exports = { extractJobId, isHttpUrl, isImageUrl, safeUrl };
