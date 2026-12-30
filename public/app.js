(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  const form = $('verifyForm');
  const tokenInput = $('token');
  const urlInput = $('photoUrl');
  const fileInput = $('photoFile');
  const dropzone = $('dropzone');
  const fileName = $('fileName');
  const preview = $('filePreview');
  const submitBtn = $('submitBtn');
  const submitText = submitBtn.querySelector('.submit-text');
  const spinner = submitBtn.querySelector('.spinner');
  const resultEl = $('result');
  const usedEl = $('usedCount');
  const demoBtn = $('demoBtn');

  let previewUrl = null;

  /* ---- helpers ---- */

  function showFile(file) {
    if (!file) return;
    fileName.textContent = file.name;
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = URL.createObjectURL(file);
    preview.src = previewUrl;
    preview.hidden = false;
  }

  function resetPreview() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    previewUrl = null;
    preview.removeAttribute('src');
    preview.hidden = true;
    fileName.textContent = 'No file chosen';
  }

  // If the token text is a base64 data URI, show it as a preview too.
  function previewDataUri(text) {
    const m = /^data:image\/(jpeg|jpg|png|webp);base64,(.*)$/i.exec(text.trim());
    if (!m) return false;
    preview.src = text.trim();
    preview.hidden = false;
    fileName.textContent = 'Pasted base64 image';
    return true;
  }

  /* ---- file selection (FIX) ---- */

  fileInput.addEventListener('change', () => {
    const file = fileInput.files && fileInput.files[0];
    if (file) {
      showFile(file);
      // A chosen file wins over pasted token data.
      if (tokenInput.value.trim().startsWith('data:image/')) tokenInput.value = '';
    } else {
      resetPreview();
    }
  });

  ['dragenter', 'dragover'].forEach((ev) =>
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    })
  );

  ['dragleave', 'drop'].forEach((ev) =>
    dropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
    })
  );

  dropzone.addEventListener('drop', (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const dt = new DataTransfer();
    dt.items.add(file);
    fileInput.files = dt.files;
    showFile(file);
  });

  // Clicking anywhere on the dropzone opens the file picker (FIX).
  dropzone.addEventListener('click', (e) => {
    if (e.target && e.target.closest('input')) return;
    fileInput.click();
  });

  // If user pastes a base64 image into the token box, preview it.
  tokenInput.addEventListener('input', () => {
    const value = tokenInput.value.trim();
    if (value.startsWith('data:image/')) previewDataUri(value);
  });
  tokenInput.addEventListener('paste', () => {
    setTimeout(() => {
      const value = tokenInput.value.trim();
      if (value.startsWith('data:image/')) previewDataUri(value);
    }, 0);
  });

  /* ---- stats ---- */

  async function loadStats() {
    try {
      const res = await fetch('/api/stats', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      if (typeof data.used === 'number') usedEl.textContent = String(data.used);
    } catch (_) {
      /* the counter is cosmetic: ignore failures */
    }
  }

  async function loadMode() {
    try {
      const res = await fetch('/api/mode', { cache: 'no-store' });
      const data = await res.json();
      demoBtn.hidden = data.demo !== true;
    } catch (_) {
      demoBtn.hidden = true;
    }
  }

  demoBtn.addEventListener('click', () => {
    // Synthetic token only. Real NID tokens are never hard-coded here.
    tokenInput.value = 'LOCAL_DEMO_TOKEN';
    urlInput.value = '';
    resetPreview();
    form.requestSubmit ? form.requestSubmit() : form.dispatchEvent(new Event('submit', { cancelable: true }));
  });

  function setLoading(on) {
    submitBtn.disabled = on;
    spinner.hidden = !on;
    submitText.textContent = on ? 'Verifying…' : 'Submit Verification';
  }

  /* ---- result rendering ---- */

  function renderResult(data, httpStatus) {
    const hasError =
      data.success === false ||
      data.error != null ||
      /^(error|fail)/i.test(String(data.status ?? ''));
    const ok =
      !hasError &&
      (data.success === true || (httpStatus >= 200 && httpStatus < 300));

    resultEl.hidden = false;
    resultEl.className = 'result ' + (ok ? 'result-success' : 'result-error');
    resultEl.textContent = '';

    const heading = document.createElement('h2');
    heading.textContent = ok ? 'Verification successful' : 'Verification failed';
    resultEl.appendChild(heading);

    const message =
      data.message ??
      (data.error && typeof data.error === 'object' ? data.error.message : data.error) ??
      (ok
        ? 'The verification service accepted the request.'
        : 'The verification service rejected the request.');

    if (typeof message === 'string' && message.trim()) {
      const p = document.createElement('p');
      p.textContent = message;
      resultEl.appendChild(p);
    }

    if (typeof data.hint === 'string' && data.hint.trim()) {
      const hint = document.createElement('p');
      hint.className = 'hint';
      hint.textContent = data.hint;
      resultEl.appendChild(hint);
    }

    const skip = new Set(['raw_body', 'message', 'error', 'hint', 'diagnostics']);
    const entries = Object.entries(data).filter(
      ([key, value]) =>
        !skip.has(key) &&
        (value === null || ['string', 'number', 'boolean'].includes(typeof value))
    );

    if (entries.length) {
      const dl = document.createElement('dl');
      dl.className = 'kv';
      for (const [key, value] of entries) {
        const dt = document.createElement('dt');
        dt.textContent = key;
        const dd = document.createElement('dd');
        dd.textContent = String(value);
        dl.append(dt, dd);
      }
      resultEl.appendChild(dl);
    }

    if (typeof data.raw_body === 'string' && data.raw_body) {
      const raw = document.createElement('pre');
      raw.textContent = data.raw_body;
      resultEl.appendChild(raw);
    }

    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Raw response';
    const json = document.createElement('pre');
    json.textContent = JSON.stringify(data, null, 2);
    details.append(summary, json);
    resultEl.appendChild(details);

    resultEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function renderLocalError(title, message) {
    resultEl.hidden = false;
    resultEl.className = 'result result-error';
    resultEl.textContent = '';
    const heading = document.createElement('h2');
    heading.textContent = title;
    const p = document.createElement('p');
    p.textContent = message;
    resultEl.append(heading, p);
    resultEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ---- submit (FIX: never clear inputs / result incorrectly) ---- */

  form.addEventListener('submit', async (e) => {
    e.preventDefault();

    // Pasted QR/base64 data can contain line breaks; normalize before sending.
    const token = tokenInput.value.replace(/\s+/g, '').trim();
    const url = urlInput.value.trim();
    const file = fileInput.files && fileInput.files[0];

    if (!token && !url && !file) {
      renderLocalError(
        'Missing information',
        'Please provide a token, photo URL, or photo file.'
      );
      return;
    }

    // Convert chosen file to a data URL so it can be sent as the image URL.
    let imageDataUrl = '';
    if (file) {
      imageDataUrl = await new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => resolve('');
        reader.readAsDataURL(file);
      });
    }

    const payload = {
      token,
      qrUrl: token,
      qrContent: token,
      imageUrl: file ? imageDataUrl : url,
      photoUrl: url,
      force: true,
    };

    setLoading(true);
    resultEl.hidden = true;

    try {
      const res = await fetch('/api/submit', {
        method: 'POST',
        body: JSON.stringify(payload),
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      });

      const text = await res.text();
      let data;
      try {
        data = JSON.parse(text);
      } catch (_) {
        data = {
          success: false,
          message: text.slice(0, 300) || 'Unexpected server response.',
          http_status: res.status,
        };
      }

      renderResult(data, res.status);
      loadStats();
    } catch (_) {
      renderLocalError(
        'Connection error',
        'Could not reach the server. Check your connection and try again.'
      );
    } finally {
      setLoading(false);
      // Inputs are intentionally preserved so the user can retry/edit.
    }
  });

  loadStats();
  loadMode();
})();
