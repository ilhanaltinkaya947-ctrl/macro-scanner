// Macro & Skin Scanner — all logic lives here, no build step.
// Barcode decode: native BarcodeDetector when available, ZXing-js fallback otherwise.
// Nutrition data: Open Food Facts (free, no key, CORS-enabled).
// Everything after the first lookup of a barcode is served from localStorage — instant, offline.

const $ = (sel) => document.querySelector(sel);
const videoEl = $('#camera');
const statusEl = $('#scan-status');
const resultEl = $('#result');
const scanIdleEl = $('#scan-idle');
const scanLiveEl = $('#scan-live');
const historyListEl = $('#history-list');
const rulesListEl = $('#rules-list');
const customRulesListEl = $('#custom-rules-list');

let stream = null;
let zxingReader = null;
let scanLoopActive = false;
let detectorInstance = null;

// ---------- storage ----------
const CACHE_PREFIX = 'ms_cache_';
const HISTORY_KEY = 'ms_history';
const CUSTOM_RULES_KEY = 'ms_custom_rules';
const DISABLED_RULES_KEY = 'ms_disabled_rules';

function getCache(barcode) {
  try { const raw = localStorage.getItem(CACHE_PREFIX + barcode); return raw ? JSON.parse(raw) : null; }
  catch { return null; }
}
function setCache(barcode, product) {
  try { localStorage.setItem(CACHE_PREFIX + barcode, JSON.stringify(product)); } catch { /* storage full/unavailable: skip */ }
}
function getHistory() {
  try { return JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); } catch { return []; }
}
function addHistory(product) {
  const list = getHistory().filter(h => h.barcode !== product.barcode);
  list.unshift({ barcode: product.barcode, name: product.name, severity: product.severity, ts: Date.now() });
  try { localStorage.setItem(HISTORY_KEY, JSON.stringify(list.slice(0, 50))); } catch { /* ignore */ }
}
function getCustomRules() {
  try { return JSON.parse(localStorage.getItem(CUSTOM_RULES_KEY) || '[]'); } catch { return []; }
}
function saveCustomRules(rules) { localStorage.setItem(CUSTOM_RULES_KEY, JSON.stringify(rules)); }
function getDisabledRuleIds() {
  try { return JSON.parse(localStorage.getItem(DISABLED_RULES_KEY) || '[]'); } catch { return []; }
}
function saveDisabledRuleIds(ids) { localStorage.setItem(DISABLED_RULES_KEY, JSON.stringify(ids)); }

function getActiveFlagRules() {
  const disabled = new Set(getDisabledRuleIds());
  return [...DEFAULT_FLAG_RULES.filter(r => !disabled.has(r.id)), ...getCustomRules()];
}

// ---------- rule matching ----------
function matchRules(ingredientsText, rules) {
  const text = (ingredientsText || '').toLowerCase();
  if (!text) return [];
  return rules.filter(rule => rule.terms.some(t => text.includes(t.toLowerCase())));
}
function worstSeverity(hits) {
  if (hits.some(h => h.severity === 'flag')) return 'flag';
  if (hits.some(h => h.severity === 'caution')) return 'caution';
  return 'clear';
}

// ---------- Open Food Facts ----------
const OFF_FIELDS = 'product_name,brands,image_small_url,nutriments,ingredients_text,serving_size';

async function fetchProduct(barcode) {
  const url = `https://world.openfoodfacts.org/api/v2/product/${encodeURIComponent(barcode)}.json?fields=${OFF_FIELDS}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error('Network error ' + res.status);
  return res.json();
}

function normalizeProduct(barcode, p) {
  const n = p.nutriments || {};
  const macros = {
    kcal: n['energy-kcal_100g'],
    protein: n['proteins_100g'],
    carbs: n['carbohydrates_100g'],
    sugars: n['sugars_100g'],
    fat: n['fat_100g'],
    satFat: n['saturated-fat_100g'],
    fiber: n['fiber_100g'],
    sodiumMg: n['sodium_100g'] != null ? n['sodium_100g'] * 1000 : (n['salt_100g'] != null ? n['salt_100g'] * 1000 * 0.4 : undefined)
  };
  const micros = MICRO_DISPLAY
    .map(m => ({ label: m.label, unit: m.unit, value: n[m.key] != null ? +(n[m.key] * m.mult).toFixed(2) : null }))
    .filter(m => m.value != null && m.value > 0);

  const activeFlagRules = getActiveFlagRules();
  const flagHits = matchRules(p.ingredients_text, activeFlagRules);
  const goodHits = matchRules(p.ingredients_text, GOOD_MICRO_RULES);
  // Open Food Facts often has macros from one contributor but no ingredient list from
  // anyone — that's "we don't know", not "nothing flagged". Keep those distinct.
  const severity = p.ingredients_text ? worstSeverity(flagHits) : 'unknown';

  return {
    barcode,
    name: p.product_name || 'Unnamed product',
    brand: p.brands || '',
    image: p.image_small_url || '',
    ingredientsText: p.ingredients_text || '',
    servingSize: p.serving_size || '',
    macros, micros,
    flagHits, goodHits, severity,
    ts: Date.now()
  };
}

// ---------- rendering ----------
function sevColor(sev) {
  return sev === 'flag' ? 'var(--danger)' : sev === 'caution' ? 'var(--warn)' : sev === 'unknown' ? 'var(--text-dim)' : 'var(--good)';
}
function sevLabel(sev) {
  return sev === 'flag' ? 'Flagged' : sev === 'caution' ? 'Caution' : sev === 'unknown' ? 'No data' : 'Clear';
}

// Shared "photograph or paste ingredients" block, used both when a barcode isn't found
// at all and when it's found but Open Food Facts has no ingredient text on file for it.
function ingredientCheckHtml(promptText) {
  return `
    <p class="muted small">${escapeHtml(promptText)}</p>
    <div class="ocr-row">
      <label class="btn-secondary" style="display:inline-flex;align-items:center;gap:6px;cursor:pointer">
        📷 Photograph label
        <input type="file" accept="image/*" capture="environment" id="ocr-file" style="display:none">
      </label>
      <span id="ocr-status" class="muted small"></span>
    </div>
    <textarea id="manual-ingredients" rows="4" placeholder="e.g. water, sugar, skim milk powder, whey protein..."></textarea>
    <button class="btn-primary" id="check-manual">Check ingredients</button>
    <div id="manual-result"></div>
  `;
}
function wireIngredientCheck() {
  $('#ocr-file').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) runOcrOnFile(file, $('#ocr-status'), $('#manual-ingredients'));
  });
  $('#check-manual').addEventListener('click', () => {
    const text = $('#manual-ingredients').value;
    const flagHits = matchRules(text, getActiveFlagRules());
    const goodHits = matchRules(text, GOOD_MICRO_RULES);
    const severity = worstSeverity(flagHits);
    const out = $('#manual-result');
    out.innerHTML = `
      <p><span class="badge" style="background:${sevColor(severity)}">${sevLabel(severity)}</span></p>
      ${flagHits.map(h => `<div class="chip-row"><span class="chip chip-${h.severity}">${escapeHtml(h.label)}</span><p class="chip-reason">${escapeHtml(h.reason)}</p></div>`).join('')}
      ${goodHits.map(h => `<div class="chip-row"><span class="chip chip-good">${escapeHtml(h.label)}</span><p class="chip-reason">${escapeHtml(h.reason)}</p></div>`).join('')}
      <p class="ingredients-text">${highlightIngredients(text, [...flagHits, ...goodHits])}</p>
    `;
  });
}

function highlightIngredients(text, hits) {
  if (!text) return '';
  let html = escapeHtml(text);
  const allTerms = hits.flatMap(h => h.terms).sort((a, b) => b.length - a.length);
  for (const term of allTerms) {
    const re = new RegExp('(' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
    html = html.replace(re, '<mark>$1</mark>');
  }
  return html;
}
function escapeHtml(s) { return s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

function renderProduct(product) {
  scanIdleEl.hidden = true;
  scanLiveEl.hidden = true;
  resultEl.hidden = false;

  const flagsHtml = product.flagHits.length
    ? product.flagHits.map(h => `
        <div class="chip-row">
          <span class="chip chip-${h.severity}">${escapeHtml(h.label)}</span>
          <p class="chip-reason">${escapeHtml(h.reason)}</p>
        </div>`).join('')
    : '<p class="muted">No ingredients on your watch list found.</p>';

  const goodHtml = product.goodHits.length
    ? product.goodHits.map(h => `
        <div class="chip-row">
          <span class="chip chip-good">${escapeHtml(h.label)}</span>
          <p class="chip-reason">${escapeHtml(h.reason)}</p>
        </div>`).join('')
    : '';

  const macroRow = (label, val, unit) => val == null ? '' : `
    <div class="macro-tile">
      <div class="macro-value">${Math.round(val * 10) / 10}<span class="macro-unit">${unit}</span></div>
      <div class="macro-label">${label}</div>
    </div>`;

  const microHtml = product.micros.length
    ? `<div class="micro-list">${product.micros.map(m => `<div class="micro-row"><span>${escapeHtml(m.label)}</span><span>${m.value}${m.unit}</span></div>`).join('')}</div>`
    : '<p class="muted">No micronutrient data reported for this product.</p>';

  resultEl.innerHTML = `
    <div class="result-header">
      <button class="btn-ghost" id="back-to-scan">&larr; Scan another</button>
      <span class="badge" style="background:${sevColor(product.severity)}">${sevLabel(product.severity)}</span>
    </div>
    <h2 class="product-name">${escapeHtml(product.name)}</h2>
    ${product.brand ? `<p class="muted">${escapeHtml(product.brand)}</p>` : ''}

    <section class="card">
      <h3>Macros <span class="muted small">per 100g${product.servingSize ? ' &middot; serving ' + escapeHtml(product.servingSize) : ''}</span></h3>
      <div class="macro-grid">
        ${macroRow('Calories', product.macros.kcal, 'kcal')}
        ${macroRow('Protein', product.macros.protein, 'g')}
        ${macroRow('Carbs', product.macros.carbs, 'g')}
        ${macroRow('Sugars', product.macros.sugars, 'g')}
        ${macroRow('Fat', product.macros.fat, 'g')}
        ${macroRow('Sat. fat', product.macros.satFat, 'g')}
        ${macroRow('Fiber', product.macros.fiber, 'g')}
        ${macroRow('Sodium', product.macros.sodiumMg, 'mg')}
      </div>
    </section>

    <section class="card">
      <h3>Micronutrients</h3>
      ${microHtml}
    </section>

    ${product.ingredientsText ? `
      <section class="card">
        <h3>Your watch list</h3>
        ${flagsHtml}
      </section>

      ${goodHtml ? `<section class="card"><h3>Skin-supportive</h3>${goodHtml}</section>` : ''}

      <section class="card">
        <h3>Ingredients</h3>
        <p class="ingredients-text">${highlightIngredients(product.ingredientsText, [...product.flagHits, ...product.goodHits])}</p>
      </section>
    ` : `
      <section class="card">
        <h3>Your watch list</h3>
        ${ingredientCheckHtml("Open Food Facts has macros for this product but no ingredient list yet, so nothing was checked. Photograph the can's ingredient panel to check it anyway.")}
      </section>
    `}
  `;
  $('#back-to-scan').addEventListener('click', resetToIdle);
  if (!product.ingredientsText) wireIngredientCheck();
}

function renderNotFound(barcode) {
  scanIdleEl.hidden = true;
  scanLiveEl.hidden = true;
  resultEl.hidden = false;
  resultEl.innerHTML = `
    <div class="result-header">
      <button class="btn-ghost" id="back-to-scan">&larr; Scan another</button>
    </div>
    <h2>Not in Open Food Facts</h2>
    <p class="muted">Barcode ${escapeHtml(barcode)} isn't in the database yet — common for local/regional products.</p>
    <section class="card">
      <h3>Check ingredients anyway</h3>
      ${ingredientCheckHtml('Photograph the label and OCR reads it for you, or type/paste it yourself. No nutrition numbers, but your watch list still runs instantly either way.')}
    </section>
  `;
  $('#back-to-scan').addEventListener('click', resetToIdle);
  wireIngredientCheck();
}

// ---------- OCR fallback (tesseract.js, loaded lazily, client-side only) ----------
function loadTesseractScript() {
  return new Promise((resolve, reject) => {
    if (window.Tesseract) return resolve();
    const s = document.createElement('script');
    s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('Could not load OCR — check your connection.'));
    document.head.appendChild(s);
  });
}
async function runOcrOnFile(file, statusEl, textareaEl) {
  statusEl.textContent = 'Loading OCR…';
  try {
    await loadTesseractScript();
    statusEl.textContent = 'Reading label…';
    const { data } = await Tesseract.recognize(file, 'eng+rus', {
      logger: (m) => {
        statusEl.textContent = m.status === 'recognizing text'
          ? `Reading label… ${Math.round(m.progress * 100)}%`
          : m.status;
      }
    });
    textareaEl.value = data.text.trim();
    statusEl.textContent = 'Done — check the text below before running the check.';
  } catch (err) {
    statusEl.textContent = 'OCR failed: ' + (err.message || err);
  }
}

function renderError(barcode, err) {
  scanIdleEl.hidden = true;
  scanLiveEl.hidden = true;
  resultEl.hidden = false;
  const offline = !navigator.onLine;
  resultEl.innerHTML = `
    <div class="result-header">
      <button class="btn-ghost" id="back-to-scan">&larr; Scan another</button>
    </div>
    <h2>${offline ? "You're offline" : 'Lookup failed'}</h2>
    <p class="muted">${offline ? 'No cached result for this barcode yet, and no connection to fetch it.' : 'Could not reach Open Food Facts. ' + escapeHtml(err.message || '')}</p>
    <button class="btn-primary" id="retry-lookup">Try again</button>
  `;
  $('#back-to-scan').addEventListener('click', resetToIdle);
  $('#retry-lookup').addEventListener('click', () => lookupProduct(barcode));
}

function resetToIdle() {
  resultEl.hidden = true;
  scanIdleEl.hidden = false;
  scanLiveEl.hidden = true;
}

// ---------- lookup ----------
async function lookupProduct(barcode) {
  barcode = (barcode || '').trim();
  if (!barcode) return;
  scanIdleEl.hidden = true;
  scanLiveEl.hidden = true;
  resultEl.hidden = false;
  resultEl.innerHTML = '<p class="muted">Looking up ' + escapeHtml(barcode) + '…</p>';

  const cached = getCache(barcode);
  if (cached) { renderProduct(cached); return; }

  try {
    const data = await fetchProduct(barcode);
    if (data.status === 1 && data.product) {
      const product = normalizeProduct(barcode, data.product);
      setCache(barcode, product);
      addHistory(product);
      renderProduct(product);
      renderHistory();
    } else {
      renderNotFound(barcode);
    }
  } catch (err) {
    renderError(barcode, err);
  }
}

// ---------- scanning ----------
// A 1D barcode can only be decoded along a scan line that crosses its bars
// perpendicular to them, so a sideways or upside-down barcode needs the captured
// frame itself rotated before decoding — neither BarcodeDetector nor ZXing do this
// for you automatically. We grab each frame onto an offscreen canvas, cycle it
// through 0/90/180/270 degrees one rotation per animation frame (a full cycle
// completes in well under a tenth of a second), and run detection on that, so the
// barcode can face any direction without the product or the phone being realigned.
function setScanStatus(msg) { statusEl.textContent = msg; }

let captureCanvas, captureCtx;
const ROTATIONS = [0, 90, 180, 270];
let rotationIndex = 0;

function drawRotatedFrame(angle) {
  const vw = videoEl.videoWidth, vh = videoEl.videoHeight;
  if (!vw || !vh) return null;
  if (!captureCanvas) {
    captureCanvas = document.createElement('canvas');
    captureCtx = captureCanvas.getContext('2d', { willReadFrequently: true });
  }
  const swapped = angle === 90 || angle === 270;
  captureCanvas.width = swapped ? vh : vw;
  captureCanvas.height = swapped ? vw : vh;
  captureCtx.save();
  captureCtx.translate(captureCanvas.width / 2, captureCanvas.height / 2);
  captureCtx.rotate(angle * Math.PI / 180);
  captureCtx.drawImage(videoEl, -vw / 2, -vh / 2, vw, vh);
  captureCtx.restore();
  return captureCanvas;
}

async function startScanning() {
  scanIdleEl.hidden = true;
  resultEl.hidden = true;
  scanLiveEl.hidden = false;
  setScanStatus('Requesting camera…');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
    videoEl.srcObject = stream;
    await videoEl.play();
    setupTorchButton();

    if ('BarcodeDetector' in window) {
      let formats;
      try { formats = await BarcodeDetector.getSupportedFormats(); } catch { formats = []; }
      const wanted = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'].filter(f => formats.includes(f));
      detectorInstance = new BarcodeDetector(wanted.length ? { formats: wanted } : undefined);
    } else {
      const hints = new Map();
      hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, [
        ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8,
        ZXing.BarcodeFormat.UPC_A, ZXing.BarcodeFormat.UPC_E, ZXing.BarcodeFormat.CODE_128
      ]);
      hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
      zxingReader = new ZXing.BrowserMultiFormatReader(hints);
    }

    setScanStatus('Point the camera at a barcode — any angle works');
    rotationIndex = 0;
    scanLoopActive = true;
    requestAnimationFrame(scanLoop);
  } catch (err) {
    setScanStatus('Camera unavailable: ' + (err.message || err));
    scanLiveEl.hidden = true;
    scanIdleEl.hidden = false;
  }
}

async function scanLoop() {
  if (!scanLoopActive) return;
  const angle = ROTATIONS[rotationIndex % ROTATIONS.length];
  rotationIndex++;
  const frame = drawRotatedFrame(angle);
  if (frame) {
    try {
      if (detectorInstance) {
        const codes = await detectorInstance.detect(frame);
        if (codes.length) { onDetected(codes[0].rawValue); return; }
      } else if (zxingReader) {
        try {
          const result = zxingReader.decode(frame);
          if (result) { onDetected(result.getText()); return; }
        } catch { /* NotFoundException/ChecksumException/FormatException: no barcode in this frame at this angle */ }
      }
    } catch { /* transient decode errors are normal mid-frame */ }
  }
  requestAnimationFrame(scanLoop);
}

function setupTorchButton() {
  const btn = $('#torch-btn');
  const track = stream && stream.getVideoTracks()[0];
  const caps = track && track.getCapabilities ? track.getCapabilities() : {};
  if (caps && caps.torch) {
    btn.hidden = false;
    let on = false;
    btn.onclick = () => {
      on = !on;
      track.applyConstraints({ advanced: [{ torch: on }] }).catch(() => {});
      btn.classList.toggle('active', on);
    };
  } else {
    btn.hidden = true;
  }
}

function stopScanning() {
  scanLoopActive = false;
  detectorInstance = null;
  zxingReader = null;
  if (stream) { stream.getTracks().forEach(t => t.stop()); stream = null; }
}

function onDetected(code) {
  stopScanning();
  if (navigator.vibrate) { try { navigator.vibrate(60); } catch {} }
  lookupProduct(code);
}

// ---------- history ----------
function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return Math.floor(s / 60) + 'm ago';
  if (s < 86400) return Math.floor(s / 3600) + 'h ago';
  return Math.floor(s / 86400) + 'd ago';
}
function renderHistory() {
  const items = getHistory();
  historyListEl.innerHTML = items.length
    ? items.map(h => `
        <li class="history-row" data-barcode="${escapeHtml(h.barcode)}">
          <span class="dot" style="background:${sevColor(h.severity)}"></span>
          <span class="history-name">${escapeHtml(h.name)}</span>
          <span class="muted small">${timeAgo(h.ts)}</span>
        </li>`).join('')
    : '<li class="muted">No scans yet.</li>';
  historyListEl.querySelectorAll('.history-row[data-barcode]').forEach(row => {
    row.addEventListener('click', () => {
      switchTab('scan');
      lookupProduct(row.dataset.barcode);
    });
  });
}

// ---------- settings ----------
function renderSettings() {
  const disabled = new Set(getDisabledRuleIds());
  rulesListEl.innerHTML = DEFAULT_FLAG_RULES.map(r => `
    <li class="rule-row">
      <label>
        <input type="checkbox" data-id="${r.id}" ${disabled.has(r.id) ? '' : 'checked'}>
        <span class="chip chip-${r.severity}">${escapeHtml(r.label)}</span>
      </label>
      <p class="muted small">${escapeHtml(r.reason)}</p>
    </li>`).join('');
  rulesListEl.querySelectorAll('input[type=checkbox]').forEach(cb => {
    cb.addEventListener('change', () => {
      const ids = new Set(getDisabledRuleIds());
      if (cb.checked) ids.delete(cb.dataset.id); else ids.add(cb.dataset.id);
      saveDisabledRuleIds([...ids]);
    });
  });

  const custom = getCustomRules();
  customRulesListEl.innerHTML = custom.length
    ? custom.map((r, i) => `
        <li class="rule-row">
          <span class="chip chip-${r.severity}">${escapeHtml(r.label)}</span>
          <p class="muted small">${escapeHtml(r.terms.join(', '))} — ${escapeHtml(r.reason)}</p>
          <button class="btn-ghost small" data-i="${i}">Remove</button>
        </li>`).join('')
    : '<li class="muted">None yet — add your own personal triggers below.</li>';
  customRulesListEl.querySelectorAll('button[data-i]').forEach(btn => {
    btn.addEventListener('click', () => {
      const list = getCustomRules();
      list.splice(+btn.dataset.i, 1);
      saveCustomRules(list);
      renderSettings();
    });
  });
}

function wireSettingsForm() {
  $('#add-rule-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const label = $('#rule-label').value.trim();
    const terms = $('#rule-terms').value.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
    const reason = $('#rule-reason').value.trim() || 'Personal watch-list item.';
    const severity = $('#rule-severity').value;
    if (!label || !terms.length) return;
    const list = getCustomRules();
    list.push({ id: 'custom-' + Date.now(), label, terms, reason, severity });
    saveCustomRules(list);
    e.target.reset();
    renderSettings();
  });
  $('#reset-rules').addEventListener('click', () => {
    if (!confirm('Reset to the default watch list? Your custom entries will be removed.')) return;
    saveDisabledRuleIds([]);
    saveCustomRules([]);
    renderSettings();
  });
}

// ---------- tabs ----------
function switchTab(name) {
  document.querySelectorAll('.tab-panel').forEach(p => p.hidden = p.dataset.tab !== name);
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
  if (name === 'scan') stopScanning();
  if (name === 'history') renderHistory();
  if (name === 'settings') renderSettings();
  location.hash = name;
}
document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));

// ---------- wiring ----------
$('#start-scan-btn').addEventListener('click', startScanning);
$('#stop-scan-btn').addEventListener('click', () => { stopScanning(); resetToIdle(); });
$('#manual-barcode-btn').addEventListener('click', () => {
  const val = prompt('Enter barcode number:');
  if (val) lookupProduct(val);
});
wireSettingsForm();
renderSettings();
renderHistory();

const startTab = (location.hash || '#scan').slice(1);
switchTab(['scan', 'history', 'settings'].includes(startTab) ? startTab : 'scan');

if ('serviceWorker' in navigator) {
  // When a new service worker takes over (an update was found and installed), the page
  // it's already running is still the old code — reload once so the new version actually
  // shows, instead of silently caching an update the person never sees applied.
  let swRefreshing = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (swRefreshing) return;
    swRefreshing = true;
    location.reload();
  });
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline support is best-effort */ });
  });
}
