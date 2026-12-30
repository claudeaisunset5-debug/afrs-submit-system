(() => {
  const $ = (id) => document.getElementById(id);
  const form = $('form');
  const alertBox = $('alert');
  const submitBtn = $('submitBtn');
  const resultCard = $('resultCard');

  let jsqrPromise = null;
  let lastResponse = '';
  let accessKey = localStorage.getItem('afrs_access_key') || '';

  function authHeaders() {
    return accessKey ? { 'X-Access-Key': accessKey } : {};
  }

  async function loadConfig() {
    try {
      const r = await fetch('/api/config');
      const cfg = await r.json();
      const field = $('accessKeyField');
      if (cfg.authRequired) {
        field.style.display = '';
        $('accessKey').value = accessKey;
        $('accessKey').addEventListener('input', (e) => {
          accessKey = e.target.value.trim();
          if (accessKey) localStorage.setItem('afrs_access_key', accessKey);
          else localStorage.removeItem('afrs_access_key');
        });
      } else {
        field.style.display = 'none';
      }
    } catch {}
  }

  function setAlert(text, kind = 'info') {
    alertBox.textContent = text;
    alertBox.className = `msg ${kind}`;
    alertBox.style.display = text ? '' : 'none';
  }

  function isImageUrl(value) {
    if (!value) return false;
    if (/^data:image\//i.test(value)) return true;
    return /\.(png|jpe?g|webp|gif|bmp)(\?|#|$)/i.test(value);
  }

  function loadJsQR() {
    if (!jsqrPromise) {
      jsqrPromise = new Promise((resolve, reject) => {
        if (window.jsQR) return resolve(window.jsQR);
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js';
        s.onload = () => (window.jsQR ? resolve(window.jsQR) : reject(new Error('jsQR লোড হয়নি')));
        s.onerror = () => reject(new Error('jsQR লোড করা যায়নি (ইন্টারনেট ব্লক হতে পারে)'));
        document.head.appendChild(s);
      });
    }
    return jsqrPromise;
  }

  async function decodeQrImage(url) {
    const jsQR = await loadJsQR();
    const img = new Image();
    img.crossOrigin = 'anonymous';
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = () => reject(new Error('QR ইমেজ লোড করা যায়নি (CORS বা ভুল লিংক)'));
      img.src = url;
    });
    const max = 1200;
    const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const decoded = jsQR(data.data, data.width, data.height);
    return decoded ? decoded.data : null;
  }

  function renderPreviews() {
    const box = $('previews');
    box.innerHTML = '';
    for (const [label, url] of [['ছবি', $('imageUrl').value.trim()], ['QR কোড', $('qrUrl').value.trim()]]) {
      if (!isImageUrl(url)) continue;
      const fig = document.createElement('figure');
      const img = document.createElement('img');
      img.src = url;
      img.alt = label;
      img.referrerPolicy = 'no-referrer';
      const cap = document.createElement('figcaption');
      cap.textContent = label;
      fig.append(img, cap);
      box.appendChild(fig);
    }
  }

  function guessJobId(text) {
    if (!text) return null;
    try {
      const u = new URL(text);
      for (const [k, v] of u.searchParams.entries()) {
        if (/^(job_?id|frs_?job|qr_?job|job)$/i.test(k)) return v;
      }
    } catch {}
    const m = text.match(/[?&](?:job_?id|frs_?job)=([^&#\s]+)/i) ||
      text.match(/(?:job_?id|frs[-_]?id)\s*[:=]\s*["']?([A-Za-z0-9._~-]{4,})/i);
    return m ? decodeURIComponent(m[1]) : null;
  }

  function showResult(data) {
    resultCard.style.display = '';
    const status = data.status;
    const line = $('statusLine');
    line.innerHTML = '';
    const pill = document.createElement('span');
    pill.className = 'pill ' + (data.ok ? 'ok' : status ? 'warn' : 'err');
    pill.textContent = status ? `HTTP ${status}` : 'নেটওয়ার্ক ত্রুটি';
    line.appendChild(pill);

    const info = document.createElement('span');
    info.className = 'pill';
    info.textContent = `${data.elapsedMs ?? 0} ms`;
    line.appendChild(info);

    if (data.jobId) {
      const job = document.createElement('span');
      job.className = 'pill';
      job.textContent = `jobId: ${data.jobId} (${data.jobIdSource})`;
      line.appendChild(job);
    }

    const rAlert = $('resultAlert');
    if (data.error) {
      rAlert.innerHTML = `<div class="msg err">${escapeHtml(data.error)}</div>`;
    } else if (status === 400 && String(data.response?.text || '').includes("Required String parameter 'jobId'")) {
      rAlert.innerHTML = '<div class="msg warn">এন্ডপয়েন্টটি কাজ করছে, কিন্তু বৈধ jobId প্রয়োজন।</div>';
    } else if (status === 400 && String(data.response?.text || '').includes('No afrs job found')) {
      rAlert.innerHTML = '<div class="msg warn">এই jobId টি NIDW সিস্টেমে পাওয়া যায়নি (মেয়াদ শেষ বা ভুল jobId)।</div>';
    } else {
      rAlert.innerHTML = '';
    }

    lastResponse = JSON.stringify(data, null, 2);
    $('resultBody').textContent = lastResponse;
    $('requestInfo').textContent = JSON.stringify(data.request, null, 2);
    $('headersInfo').textContent = JSON.stringify(data.headers, null, 2);
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }

  async function checkHealth() {
    const dot = $('healthDot');
    const text = $('healthText');
    dot.className = 'dot';
    text.textContent = 'চেক হচ্ছে...';
    try {
      const r = await fetch('/api/upstream-check');
      const d = await r.json();
      dot.className = 'dot ' + (d.reachable ? 'ok' : 'err');
      text.textContent = d.reachable ? `আপস্ট্রিম জীবিত (HTTP ${d.status}, ${d.elapsedMs}ms)` : `সংযোগ ব্যর্থ: ${d.error || 'অজানা'}`;
    } catch (e) {
      dot.className = 'dot err';
      text.textContent = `লোকাল সার্ভার ত্রুটি: ${e.message}`;
    }
  }

  async function loadHistory() {
    try {
      const r = await fetch('/api/history', { headers: authHeaders() });
      const d = await r.json();
      const body = $('historyBody');
      if (!d.items || !d.items.length) {
        body.innerHTML = '<tr><td colspan="5" style="color:var(--muted)">এখনো কোনো সাবমিশন নেই</td></tr>';
        return;
      }
      body.innerHTML = d.items.map((it) => `<tr>
        <td>${escapeHtml(new Date(it.at).toLocaleString('bn-BD'))}</td>
        <td>${escapeHtml(it.jobId || '—')}</td>
        <td>${it.status ? 'HTTP ' + it.status : 'ERR'}</td>
        <td>${it.elapsedMs}</td>
        <td title="${escapeHtml(it.responseBody || it.error || '')}">${escapeHtml((it.responseBody || it.error || '').slice(0, 90))}</td>
      </tr>`).join('');
    } catch {}
  }

  for (const id of ['imageUrl', 'qrUrl']) {
    $(id).addEventListener('input', renderPreviews);
  }
  $('qrUrl').addEventListener('blur', () => {
    const v = $('qrUrl').value.trim();
    const found = guessJobId(v);
    if (found && !$('jobId').value.trim()) $('jobId').value = found;
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setAlert('', 'info');
    submitBtn.disabled = true;
    submitBtn.innerHTML = '<span class="spinner"></span> পাঠানো হচ্ছে...';

    const payload = {
      imageUrl: $('imageUrl').value.trim(),
      qrUrl: $('qrUrl').value.trim(),
      jobId: $('jobId').value.trim() || undefined,
      qrContent: $('qrContent').value.trim() || undefined,
      endpoint: $('endpoint').value.trim(),
      bodyMode: $('bodyMode').value,
      includeAliases: $('includeAliases').checked,
      force: $('force').checked,
    };

    try {
      // QR ইমেজ হলে ক্লায়েন্টে ডিকোড করে ভেতরের টেক্সট/bjId বের করি
      if (isImageUrl(payload.qrUrl) && !payload.qrContent) {
        setAlert('QR ইমেজ ডিকোড করা হচ্ছে...', 'info');
        try {
          const decoded = await decodeQrImage(payload.qrUrl);
          if (decoded) {
            payload.qrContent = decoded;
            if (!payload.jobId) payload.jobId = guessJobId(decoded) || undefined;
            setAlert('QR কোড ডিকোড হয়েছে। এখন সাবমিট করা হচ্ছে...', 'ok');
          } else {
            setAlert('QR ইমেজ থেকে কোড পড়া যায়নি। QR-এর ভেতরের লিংক/টেক্সট নিচের ঘরে বসান অথবা jobId দিন।', 'warn');
          }
        } catch (err) {
          setAlert(`QR ডিকোড ব্যর্থ: ${err.message}। QR-এর ভেতরের টেক্সট অথবা jobId ম্যানুয়ালি দিন।`, 'warn');
        }
      }

      if ($('extra').value.trim()) {
        try {
          payload.extra = JSON.parse($('extra').value.trim());
        } catch {
          setAlert('অতিরিক্ত JSON ফিল্ডে ভুল ফরম্যাট আছে।', 'err');
          return;
        }
      }

      const res = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...authHeaders() },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok && data.code === 'MISSING_JOB_ID') {
        setAlert(data.error, 'warn');
        return;
      }
      showResult(data);
      loadHistory();
    } catch (err) {
      setAlert(`সার্ভারের সাথে যোগাযোগ ব্যর্থ: ${err.message}`, 'err');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'সাবমিট করুন';
    }
  });

  $('healthBtn').addEventListener('click', checkHealth);
  $('refreshHistory').addEventListener('click', loadHistory);
  $('resetBtn').addEventListener('click', () => {
    form.reset();
    $('endpoint').value = '/nid-pub/afrs/v3/commence';
    $('bodyMode').value = 'text';
    resultCard.style.display = 'none';
    setAlert('আপস্ট্রিম CORS ব্লক করে — এই লোকাল সার্ভার প্রক্সি হিসেবে কাজ করবে।', 'info');
    renderPreviews();
  });
  $('copyBtn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(lastResponse);
      $('copyBtn').textContent = 'কপি হয়েছে';
      setTimeout(() => ($('copyBtn').textContent = 'রেসপন্স কপি'), 1200);
    } catch {}
  });

  loadConfig();
  checkHealth();
  loadHistory();
})();
