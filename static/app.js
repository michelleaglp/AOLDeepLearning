'use strict';

const CLASS_UI = {
  Bacterial_spot: {
    label: 'Bacterial Spot', cause: 'Bacteria', tag: 'tag-rose',
    about: 'Bacterial disease. Small, dark, water-soaked spots that later turn brown, sometimes with a yellow halo.',
    action: 'Remove heavily spotted leaves, avoid overhead watering and handling wet plants, and use a copper-based spray following local guidelines.'
  },
  Early_blight: {
    label: 'Early Blight', cause: 'Fungus', tag: 'tag-amber',
    about: "Fungal disease. Brown spots with concentric rings (a 'target' look), usually starting on older, lower leaves.",
    action: 'Prune lower leaves with ring-shaped spots, mulch around the base to stop soil splashing onto leaves, and apply a preventive fungicide.'
  },
  Late_blight: {
    label: 'Late Blight', cause: 'Water mould', tag: 'tag-violet',
    about: 'Oomycete (water mould) disease. Large, irregular, greasy-looking dark patches that spread fast in cool, wet weather.',
    action: 'Remove and destroy badly affected leaves quickly to slow the spread, keep foliage dry, and use a fungicide made for late blight.'
  },
  Leaf_Mold: {
    label: 'Leaf Mold', cause: 'Fungus', tag: 'tag-amber',
    about: 'Fungal disease. Pale yellow spots on the upper side of the leaf with olive-green to grey mould underneath.',
    action: 'Improve airflow, lower humidity around the plants, prune dense foliage, and apply a recommended fungicide if it spreads.'
  },
  Septoria_leaf_spot: {
    label: 'Septoria Leaf Spot', cause: 'Fungus', tag: 'tag-amber',
    about: 'Fungal disease. Many small round spots with dark edges and lighter grey centres.',
    action: 'Remove infected lower leaves early, mulch the soil surface, rotate crops, and use a labelled fungicide if spots keep appearing.'
  },
  'Spider_mites Two-spotted_spider_mite': {
    label: 'Spider Mites (Two-spotted)', cause: 'Pest', tag: 'tag-slate',
    about: 'Pest damage. Fine yellow speckles (stippling) on the leaf, sometimes with thin webbing.',
    action: 'Spray the underside of leaves with a strong jet of water, keep plants well watered, and use insecticidal soap or a miticide if severe.'
  },
  Target_Spot: {
    label: 'Target Spot', cause: 'Fungus', tag: 'tag-amber',
    about: 'Fungal disease. Brown lesions with light centres and ring patterns, similar to Early Blight.',
    action: 'Improve air circulation in dense plants, avoid too much nitrogen fertiliser, and apply a suitable fungicide to prevent leaf drop.'
  },
  Tomato_Yellow_Leaf_Curl_Virus: {
    label: 'Yellow Leaf Curl Virus', cause: 'Virus', tag: 'tag-rose',
    about: 'Viral disease spread by whiteflies. Leaves curl upward, turn yellow at the edges and stay small.',
    action: 'Control whiteflies with yellow sticky traps or insect netting, remove infected plants early, and choose tolerant varieties next season.'
  },
  Tomato_mosaic_virus: {
    label: 'Tomato Mosaic Virus', cause: 'Virus', tag: 'tag-rose',
    about: 'Viral disease. Light and dark green mottled (mosaic) pattern, sometimes with distorted leaves.',
    action: 'Remove infected plants, wash hands and disinfect tools after handling them, and avoid using tobacco near tomato plants.'
  },
  healthy: {
    label: 'Healthy Leaf', cause: 'Healthy', tag: 'tag-green',
    about: 'No disease detected. The leaf looks healthy.',
    action: 'Keep watering and nutrients balanced and check the plants regularly for new spots.'
  }
};
const LOW_CONF_ACTION = 'Take a new photo of a single leaf that fills most of the frame, in good even light, against a plain background, then analyse again.';

const HISTORY_KEY = 'tomatoleaf_ai_history_v3';
const HISTORY_MAX = 12;

const state = {
  info: null,
  lastInput: null,
  result: null,
  imgEl: null,
  camData: null,
  gcOn: false,
  mode: 'overlay',
  cmap: 'jet',
  opacity: 0.45,
  history: [],
  histSearch: '',
  histFilter: 'ALL',
  busy: false
};

const $ = (id) => document.getElementById(id);
const uiFor = (key, fallback) => CLASS_UI[key] || { label: fallback || key, cause: '', tag: 'tag-slate', about: '', action: '' };
const pct = (p, d = 2) => `${(p * 100).toFixed(d)}%`;

let toastTimer;
function toast(msg) {
  $('toastText').textContent = msg;
  $('toast').classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 3000);
}

async function loadInfo() {
  try {
    const res = await fetch('/api/info');
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Model is not available.');
    state.info = data;
    $('statusDot').className = 'dot';
    $('statusText').textContent = `Active model: ${data.architecture_label} (calibrated, T = ${data.temperature.toFixed(3)})`;
    renderClassList();
    fillHistoryFilter();
  } catch (err) {
    $('statusDot').className = 'dot off';
    $('statusText').textContent = 'Model offline';
    showServerError(err.message.includes('fetch') ? 'Cannot reach the server. Start it with: uvicorn server:app --port 8000' : err.message);
  }
}

function showServerError(msg) {
  $('serverError').textContent = msg;
  $('serverError').classList.remove('hidden');
}

function renderClassList() {
  const list = $('classList');
  list.textContent = '';
  const classes = state.info ? state.info.classes : [];
  $('classCount').textContent = classes.length;
  const activeKey = state.result ? state.result.predicted.key : null;
  classes.forEach((c) => {
    const ui = uiFor(c.key, c.display);
    const row = document.createElement('div');
    row.className = 'class-row' + (c.key === activeKey ? ' active' : '');
    const name = document.createElement('span');
    name.textContent = ui.label;
    const tag = document.createElement('span');
    tag.className = `tag ${ui.tag}`;
    tag.textContent = ui.cause;
    row.append(name, tag);
    list.append(row);
  });
}

async function loadSamples() {
  try {
    const res = await fetch('/api/samples');
    const data = await res.json();
    if (!data.samples || !data.samples.length) return;
    const box = $('sampleChips');
    data.samples.forEach((s) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'chip';
      b.textContent = s.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      b.title = s.name;
      b.addEventListener('click', () => analyse({ sample: s.name }));
      box.append(b);
    });
    $('samplesBox').classList.remove('hidden');
  } catch (_) {  }
}

async function analyse(input) {
  if (state.busy) return;
  if (!state.info) { toast('The model is not available yet.'); return; }
  if (input.file && input.file.size > 10 * 1024 * 1024) { toast('Image is larger than 10 MB.'); return; }

  state.busy = true;
  state.lastInput = input;
  setBusy(true);

  const form = new FormData();
  if (input.file) form.append('file', input.file);
  else form.append('sample', input.sample);

  try {
    const res = await fetch('/api/predict', { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Analysis failed.');
    await showResult(data);
    addToHistory(data);
    toast(`Analysed: ${uiFor(data.predicted.key, data.predicted.display).label} (${pct(data.predicted.prob, 1)})`);
  } catch (err) {
    toast(err.message);
  } finally {
    state.busy = false;
    setBusy(false);
  }
}

function setBusy(on) {
  $('loadingVeil').classList.toggle('hidden', !on);
  $('rerunBtn').disabled = on || !state.lastInput;
  $('fileInput').disabled = on;
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Could not display the image.'));
    img.src = src;
  });
}

async function showResult(data) {
  const [img, camImg] = await Promise.all([loadImage(data.image), loadImage(data.cam)]);
  const c = document.createElement('canvas');
  c.width = img.naturalWidth; c.height = img.naturalHeight;
  const ctx = c.getContext('2d');
  ctx.drawImage(camImg, 0, 0, c.width, c.height);
  const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
  const cam = new Uint8ClampedArray(c.width * c.height);
  for (let i = 0; i < cam.length; i++) cam[i] = rgba[i * 4];

  state.result = data;
  state.imgEl = img;
  state.camData = cam;

  $('fileMeta').textContent = data.source;
  $('uploadLabel').textContent = 'Replace Image';
  $('gcToggle').disabled = false;
  renderResult();
  renderClassList();
  renderVisuals();
}

function renderResult() {
  const r = state.result;
  const ui = uiFor(r.predicted.key, r.predicted.display);
  const box = $('resultBox');
  const badge = $('resultBadge');

  if (r.low_confidence) {
    box.className = 'result-box uncertain';
    badge.className = 'tag tag-amber'; badge.textContent = 'LOW CONFIDENCE';
    $('resultTag').textContent = 'Uncertain result — please retake the photo';
    $('resultName').textContent = `Possibly ${ui.label}`;
  } else if (r.is_healthy) {
    box.className = 'result-box healthy';
    badge.className = 'tag tag-green'; badge.textContent = 'HEALTHY';
    $('resultTag').textContent = 'Healthy leaf';
    $('resultName').textContent = ui.label;
  } else {
    box.className = 'result-box disease';
    badge.className = 'tag tag-rose'; badge.textContent = 'DISEASE';
    $('resultTag').textContent = `Disease detected · ${ui.cause}`;
    $('resultName').textContent = ui.label;
  }
  $('resultMeta').classList.remove('hidden');
  $('confPill').textContent = `Confidence: ${pct(r.predicted.prob)}`;

  const bars = $('topBars');
  bars.textContent = '';
  r.top.forEach((t, i) => {
    const tu = uiFor(t.key, t.display);
    const row = document.createElement('div'); row.className = 'bar-row';
    const top = document.createElement('div'); top.className = 'bar-top';
    const name = document.createElement('span');
    name.textContent = `#${i + 1} ${tu.label}`;
    name.style.fontWeight = i === 0 ? '700' : '500';
    name.style.color = i === 0 ? 'var(--text)' : 'var(--text-2)';
    const val = document.createElement('span'); val.style.fontWeight = '700'; val.textContent = pct(t.prob);
    top.append(name, val);
    const track = document.createElement('div'); track.className = 'bar-track';
    const fill = document.createElement('div'); fill.className = 'bar-fill' + (i === 0 ? ' primary' : '');
    fill.style.width = `${Math.max(1, t.prob * 100)}%`;
    track.append(fill);
    row.append(top, track);
    bars.append(row);
  });
  $('topBlock').classList.remove('hidden');

  $('aboutTitle').textContent = r.low_confidence ? `About ${ui.label} (not confirmed)` : 'About this condition';
  $('aboutText').textContent = ui.about;
  $('actionText').textContent = r.low_confidence ? LOW_CONF_ACTION : ui.action;
  $('infoBlock').classList.remove('hidden');
}

function colormap(v, cmap) {
  v = Math.max(0, Math.min(1, v));
  if (cmap === 'inferno') {
    const stops = [[0, 0, 4], [87, 16, 110], [188, 55, 84], [249, 142, 9], [252, 255, 164]];
    const x = v * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x)), f = x - i;
    return stops[i].map((a, k) => Math.round(a + (stops[i + 1][k] - a) * f));
  }
  const r = Math.min(1, Math.max(0, 1.5 - Math.abs(4 * v - 3)));
  const g = Math.min(1, Math.max(0, 1.5 - Math.abs(4 * v - 2)));
  const b = Math.min(1, Math.max(0, 1.5 - Math.abs(4 * v - 1)));
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

const LUT = {};
function lut(cmap) {
  if (!LUT[cmap]) {
    const t = new Uint8ClampedArray(256 * 3);
    for (let i = 0; i < 256; i++) { const c = colormap(i / 255, cmap); t[i * 3] = c[0]; t[i * 3 + 1] = c[1]; t[i * 3 + 2] = c[2]; }
    LUT[cmap] = t;
  }
  return LUT[cmap];
}

function paint(canvas, kind) {
  const img = state.imgEl;
  const w = img.naturalWidth, h = img.naturalHeight;

  const layer = document.createElement('canvas');
  layer.width = w; layer.height = h;
  const lctx = layer.getContext('2d');
  lctx.drawImage(img, 0, 0, w, h);
  if (kind !== 'original') {
    const data = lctx.getImageData(0, 0, w, h);
    const px = data.data, cam = state.camData, t = lut(state.cmap);
    const a = kind === 'heatmap' ? 1 : state.opacity;
    for (let i = 0, j = 0; i < cam.length; i++, j += 4) {
      const k = cam[i] * 3;
      px[j] = (1 - a) * px[j] + a * t[k];
      px[j + 1] = (1 - a) * px[j + 1] + a * t[k + 1];
      px[j + 2] = (1 - a) * px[j + 2] + a * t[k + 2];
    }
    lctx.putImageData(data, 0, 0);
  }

  let W = Math.max(w, Math.round(h * 4 / 3));
  let H = Math.round(W * 3 / 4);
  if (H < h) { H = h; W = Math.round(h * 4 / 3); }
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#0e140f';
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(layer, Math.round((W - w) / 2), Math.round((H - h) / 2));
}

function renderVisuals() {
  const stops = [0, .25, .5, .75, 1].map((v) => { const c = colormap(v, state.cmap); return `rgb(${c[0]},${c[1]},${c[2]}) ${v * 100}%`; });
  $('legendBar').style.background = `linear-gradient(90deg, ${stops.join(', ')})`;

  const has = !!state.result;
  $('dropzone').classList.toggle('hidden', has);
  $('previewCanvas').classList.toggle('hidden', !has);
  $('gcPill').classList.toggle('hidden', !(has && state.gcOn));
  const controlsOff = !has || !state.gcOn;
  document.querySelectorAll('[data-mode],[data-cmap]').forEach((b) => (b.disabled = controlsOff));
  $('opacity').disabled = controlsOff;
  if (!has) return;

  paint($('previewCanvas'), state.gcOn ? 'overlay' : 'original');

  const side = state.gcOn && state.mode === 'side';
  $('stageSingle').classList.toggle('hidden', side);
  $('stagePair').classList.toggle('hidden', !side);
  $('stageEmpty').classList.add('hidden');
  $('stageBox').classList.remove('is-empty');
  $('stageCanvas').classList.remove('hidden');
  $('stageCaption').classList.remove('hidden');

  if (side) {
    paint($('pairOrig'), 'original');
    paint($('pairHeat'), 'overlay');
  } else if (!state.gcOn) {
    paint($('stageCanvas'), 'original');
    $('stageCaption').textContent = 'Grad-CAM off · original photo';
  } else if (state.mode === 'heatmap') {
    paint($('stageCanvas'), 'heatmap');
    $('stageCaption').textContent = `Heatmap only · ${state.cmap === 'jet' ? 'Jet' : 'Inferno'}`;
  } else {
    paint($('stageCanvas'), 'overlay');
    $('stageCaption').textContent = `Overlay ${Math.round(state.opacity * 100)}% · ${state.cmap === 'jet' ? 'Jet' : 'Inferno'}`;
  }

  const r = state.result;
  const label = uiFor(r.predicted.key, r.predicted.display).label;
  $('gcSummary').textContent = state.gcOn
    ? `Map for the prediction “${label}”. High-attention area: ${(r.high_attention_share * 100).toFixed(1)}% of the photo. Check that it covers the spots, not the background.`
    : 'Turn on the toggle to see where the model looked.';
}

function shrinkDataUrl(src, maxSide, type) {
  return loadImage(src).then((img) => {
    const s = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return type === 'png' ? c.toDataURL('image/png') : c.toDataURL('image/jpeg', 0.8);
  });
}

function saveHistory() {
  while (true) {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(state.history)); return; }
    catch (_) {
      if (!state.history.length) return;
      state.history.pop();
    }
  }
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    state.history = Array.isArray(parsed) ? parsed : [];
  } catch (_) { state.history = []; }
  renderHistory();
}

async function addToHistory(data) {
  try {
    const [image, cam] = await Promise.all([shrinkDataUrl(data.image, 360, 'jpeg'), shrinkDataUrl(data.cam, 360, 'png')]);
    const entry = {
      id: `run_${Date.now()}`,
      time: new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
      result: { ...data, image, cam }
    };
    state.history.unshift(entry);
    state.history = state.history.slice(0, HISTORY_MAX);
    saveHistory();
    renderHistory();
  } catch (_) {  }
}

function fillHistoryFilter() {
  const sel = $('histFilter');
  (state.info ? state.info.classes : []).forEach((c) => {
    const o = document.createElement('option');
    o.value = c.key; o.textContent = uiFor(c.key, c.display).label;
    sel.append(o);
  });
}

function renderHistory() {
  $('histCount').textContent = state.history.length;
  const q = state.histSearch.trim().toLowerCase();
  const items = state.history.filter((h) => {
    const label = uiFor(h.result.predicted.key, h.result.predicted.display).label.toLowerCase();
    return (state.histFilter === 'ALL' || h.result.predicted.key === state.histFilter) &&
           (!q || label.includes(q) || (h.result.source || '').toLowerCase().includes(q));
  });
  const grid = $('histGrid');
  grid.textContent = '';
  $('histEmpty').classList.toggle('hidden', items.length > 0);
  $('histEmpty').textContent = state.history.length ? 'No history matches this search.' : 'No detections yet. Your analyses will appear here.';

  items.forEach((h) => {
    const r = h.result;
    const ui = uiFor(r.predicted.key, r.predicted.display);
    const card = document.createElement('div'); card.className = 'subbox hist-item';
    const img = document.createElement('img'); img.src = r.image; img.alt = ui.label;
    const body = document.createElement('div'); body.className = 'hist-body';
    const top = document.createElement('div'); top.className = 'hist-top';
    const name = document.createElement('div'); name.className = 'hist-name'; name.textContent = (r.low_confidence ? 'Uncertain: ' : '') + ui.label;
    const time = document.createElement('span'); time.className = 'hist-time'; time.textContent = h.time;
    top.append(name, time);
    const conf = document.createElement('div'); conf.className = 'hist-conf'; conf.textContent = `Confidence: ${pct(r.predicted.prob)}`;
    const src = document.createElement('div'); src.className = 'hist-src'; src.textContent = r.source; src.title = r.source;
    const btn = document.createElement('button'); btn.type = 'button'; btn.className = 'hist-btn'; btn.textContent = 'Load result & Grad-CAM';
    btn.addEventListener('click', async () => {
      await showResult(r);
      state.lastInput = null;
      $('rerunBtn').disabled = true;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      toast(`Loaded from history: ${ui.label}`);
    });
    body.append(top, conf, src, btn);
    card.append(img, body);
    grid.append(card);
  });
}

function initEvents() {
  $('fileInput').addEventListener('change', (e) => {
    const f = e.target.files && e.target.files[0];
    if (f) analyse({ file: f });
    e.target.value = '';
  });
  $('rerunBtn').addEventListener('click', () => { if (state.lastInput) analyse(state.lastInput); });

  const box = $('previewBox');
  ['dragenter', 'dragover'].forEach((ev) => box.addEventListener(ev, (e) => { e.preventDefault(); box.classList.add('dragover'); }));
  ['dragleave', 'drop'].forEach((ev) => box.addEventListener(ev, (e) => { e.preventDefault(); box.classList.remove('dragover'); }));
  box.addEventListener('drop', (e) => {
    const f = e.dataTransfer.files && e.dataTransfer.files[0];
    if (f && /^image\/(jpeg|png|webp)$/.test(f.type)) analyse({ file: f });
    else if (f) toast('Please drop a JPG or PNG image.');
  });

  $('gcToggle').addEventListener('click', () => {
    state.gcOn = !state.gcOn;
    $('gcToggle').setAttribute('aria-checked', String(state.gcOn));
    $('gcToggleLabel').textContent = `Grad-CAM overlay: ${state.gcOn ? 'ON' : 'OFF'}`;
    renderVisuals();
  });
  document.querySelectorAll('[data-mode]').forEach((b) => b.addEventListener('click', () => {
    state.mode = b.dataset.mode;
    document.querySelectorAll('[data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderVisuals();
  }));
  document.querySelectorAll('[data-cmap]').forEach((b) => b.addEventListener('click', () => {
    state.cmap = b.dataset.cmap;
    document.querySelectorAll('[data-cmap]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    renderVisuals();
  }));
  $('opacity').addEventListener('input', (e) => {
    state.opacity = Number(e.target.value) / 100;
    $('opacityValue').textContent = `${e.target.value}%`;
    renderVisuals();
  });

  $('histSearch').addEventListener('input', (e) => { state.histSearch = e.target.value; renderHistory(); });
  $('histFilter').addEventListener('change', (e) => { state.histFilter = e.target.value; renderHistory(); });
  $('histClear').addEventListener('click', () => {
    state.history = []; saveHistory(); renderHistory(); toast('History cleared.');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  initEvents();
  renderVisuals();
  loadHistory();
  loadInfo();
  loadSamples();
});