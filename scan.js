// Turns a photo of a card into a flat card image. Everything happens on the device.
export const OUT_W = 856;
export const OUT_H = 540;

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Finds a card lying on a plainer background. Returns its corners in order
// (top left, top right, bottom right, bottom left), or null when unsure.
export function findCard({ data, width: w, height: h }) {
  const edge = [[], [], []];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x += (y === 0 || y === h - 1 ? 1 : w - 1)) for (let c = 0; c < 3; c++) edge[c].push(data[(y * w + x) * 4 + c]);
  }
  const back = edge.map((v) => v.sort((a, b) => a - b)[v.length >> 1]);
  const diff = new Uint8Array(w * h);
  const hist = new Array(256).fill(0);
  for (let i = 0; i < w * h; i++) {
    const d = Math.min(255, Math.abs(data[i * 4] - back[0]) + Math.abs(data[i * 4 + 1] - back[1]) + Math.abs(data[i * 4 + 2] - back[2]));
    diff[i] = d;
    hist[d]++;
  }
  // Otsu's method: the split that best separates background from card.
  const total = hist.reduce((s, n, v) => s + n * v, 0);
  let below = 0; let sum = 0; let best = 0; let limit = 30;
  for (let v = 0; v < 255; v++) {
    below += hist[v];
    sum += hist[v] * v;
    const above = w * h - below;
    if (!below || !above) continue;
    const gap = below * above * (sum / below - (total - sum) / above) ** 2;
    if (gap > best) { best = gap; limit = v; }
  }
  limit = Math.max(20, Math.min(90, limit * 0.7));

  const seen = new Uint8Array(w * h);
  let blob = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || diff[s] <= limit) continue;
    const list = [s];
    seen[s] = 1;
    for (let k = 0; k < list.length; k++) {
      const i = list[k];
      const x = i % w;
      for (const n of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
        if (n >= 0 && n < w * h && !seen[n] && diff[n] > limit) { seen[n] = 1; list.push(n); }
      }
    }
    if (list.length > blob.length) blob = list;
  }
  if (!blob.length) return null;
  const pick = (score) => {
    let top = -Infinity; let at = 0;
    for (const i of blob) { const v = score(i % w, (i / w) | 0); if (v > top) { top = v; at = i; } }
    return { x: at % w, y: (at / w) | 0 };
  };
  const q = [pick((x, y) => -x - y), pick((x, y) => x - y), pick((x, y) => x + y), pick((x, y) => y - x)];
  const area = Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % 4]; return s + p.x * n.y - n.x * p.y; }, 0)) / 2;
  const a = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  const b = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  const ratio = Math.max(a, b) / Math.max(1, Math.min(a, b));
  if (area < w * h * 0.08 || area > w * h * 0.97 || ratio < 1.25 || ratio > 2 || blob.length < area * 0.6 || blob.length > area * 1.25) return null;
  return squareOff(q, blob, w);
}

// Real cards have rounded corners, so the farthest points sit inside the true
// corners. Fits a line to each straight edge and uses where the lines meet.
function squareOff(q, blob, w) {
  const BINS = 24;
  const lines = q.map((p, i) => {
    const n = q[(i + 1) % 4];
    const len = dist(p, n);
    const d = { x: (n.x - p.x) / len, y: (n.y - p.y) / len };
    const far = new Array(BINS).fill(-Infinity);
    for (const at of blob) {
      const x = (at % w) - p.x; const y = ((at / w) | 0) - p.y;
      const t = (x * d.x + y * d.y) / len;
      if (t < 0.15 || t > 0.85) continue;
      const b = Math.min(BINS - 1, ((t - 0.15) / 0.7) * BINS | 0);
      far[b] = Math.max(far[b], x * d.y - y * d.x);
    }
    const pts = far.map((o, b) => [0.15 + ((b + 0.5) / BINS) * 0.7, o]).filter(([, o]) => o > -Infinity);
    const mt = pts.reduce((s, [t]) => s + t, 0) / pts.length;
    const mo = pts.reduce((s, [, o]) => s + o, 0) / pts.length;
    const slope = pts.reduce((s, [t, o]) => s + (t - mt) * (o - mo), 0) / pts.reduce((s, [t]) => s + (t - mt) ** 2, 0);
    const on = (t) => { const o = mo + slope * (t - mt); return { x: p.x + d.x * len * t + d.y * o, y: p.y + d.y * len * t - d.x * o }; };
    return [on(0), on(1)];
  });
  const size = Math.max(dist(q[0], q[1]), dist(q[1], q[2]));
  return q.map((old, i) => {
    const [a, b] = lines[(i + 3) % 4]; const [c, d] = lines[i];
    const det = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
    const m = a.x * b.y - a.y * b.x; const k = c.x * d.y - c.y * d.x;
    const p = { x: (m * (c.x - d.x) - (a.x - b.x) * k) / det, y: (m * (c.y - d.y) - (a.y - b.y) * k) / det };
    return Number.isFinite(p.x + p.y) && dist(p, old) < size * 0.12 ? p : old;
  });
}

// A card photographed upright still comes out lying down.
export function lieDown(q) {
  const across = dist(q[0], q[1]) + dist(q[3], q[2]);
  const down = dist(q[0], q[3]) + dist(q[1], q[2]);
  return down > across ? [q[3], q[0], q[1], q[2]] : q;
}

// Maps a point in the unit square to the photo, allowing for perspective.
export function mapper([p0, p1, p2, p3]) {
  const dx1 = p1.x - p2.x; const dx2 = p3.x - p2.x; const sx = p0.x - p1.x + p2.x - p3.x;
  const dy1 = p1.y - p2.y; const dy2 = p3.y - p2.y; const sy = p0.y - p1.y + p2.y - p3.y;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det;
  const k = (dx1 * sy - sx * dy1) / det;
  const a = p1.x - p0.x + g * p1.x; const b = p3.x - p0.x + k * p3.x;
  const d = p1.y - p0.y + g * p1.y; const e = p3.y - p0.y + k * p3.y;
  return (u, v) => { const z = g * u + k * v + 1; return { x: (a * u + b * v + p0.x) / z, y: (d * u + e * v + p0.y) / z }; };
}

export function flatten({ data, width: w, height: h }, quad, out) {
  const map = mapper(quad);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const p = map((x + 0.5) / out.width, (y + 0.5) / out.height);
      const px = Math.max(0, Math.min(w - 1.001, p.x)); const py = Math.max(0, Math.min(h - 1.001, p.y));
      const x0 = px | 0; const y0 = py | 0; const fx = px - x0; const fy = py - y0;
      const i = (y0 * w + x0) * 4; const o = (y * out.width + x) * 4;
      for (let c = 0; c < 3; c++) {
        out.data[o + c] = (data[i + c] * (1 - fx) + data[i + 4 + c] * fx) * (1 - fy) + (data[i + w * 4 + c] * (1 - fx) + data[i + w * 4 + 4 + c] * fx) * fy;
      }
      out.data[o + 3] = 255;
    }
  }
  return out;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}
const brush = (c) => c.getContext('2d', { willReadFrequently: true });

async function readPhoto(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = canvas(img.naturalWidth * scale, img.naturalHeight * scale);
    brush(c).drawImage(img, 0, 0, c.width, c.height);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

// Runs the two steps in the dialog. Resolves to a JPEG data URL, or null if cancelled.
export async function scanCard(file, dialog) {
  const photo = await readPhoto(file);
  const { width: W, height: H } = photo;
  const small = canvas(W * Math.min(1, 240 / Math.max(W, H)), H * Math.min(1, 240 / Math.max(W, H)));
  brush(small).drawImage(photo, 0, 0, small.width, small.height);
  const found = findCard(brush(small).getImageData(0, 0, small.width, small.height));
  let quad;
  if (found) quad = found.map((p) => ({ x: ((p.x + 0.5) * W) / small.width, y: ((p.y + 0.5) * H) / small.height }));
  else {
    const cw = Math.min(W * 0.86, H * 0.86 * 1.586); const ch = cw / 1.586;
    const x = (W - cw) / 2; const y = (H - ch) / 2;
    quad = [{ x, y }, { x: x + cw, y }, { x: x + cw, y: y + ch }, { x, y: y + ch }];
  }

  return new Promise((resolve) => {
    let result = null;
    const show = (title, hint, buttons) => {
      dialog.innerHTML = `<h2 id="scan-title">${title}</h2><p>${hint}</p><div class="frame"></div>
        <p class="actions">${buttons.map(([id, label, main]) => `<button type="button" class="btn ${main ? 'primary' : ''}" id="${id}">${label}</button>`).join('')}</p>`;
      return dialog.querySelector('.frame');
    };
    const on = (id, fn) => { dialog.querySelector(`#${id}`).onclick = fn; };

    function corners() {
      const frame = show('Line up the corners', found ? 'Drag a corner if it is off.' : 'Could not find the card, so drag each corner onto it.',
        [['scan-next', 'Next', true], ['scan-cancel', 'Cancel']]);
      frame.append(photo);
      photo.removeAttribute('style');
      const r = Math.max(W, H) / 38;
      frame.insertAdjacentHTML('beforeend', `<svg viewBox="0 0 ${W} ${H}"><polygon/>${'<circle/>'.repeat(4)}</svg>`);
      const svg = frame.querySelector('svg');
      const draw = () => {
        svg.querySelector('polygon').setAttribute('points', quad.map((p) => `${p.x},${p.y}`).join(' '));
        svg.querySelectorAll('circle').forEach((c, i) => { c.setAttribute('cx', quad[i].x); c.setAttribute('cy', quad[i].y); c.setAttribute('r', r); });
      };
      draw();
      let drag = null;
      const point = (ev) => { const b = svg.getBoundingClientRect(); return { x: ((ev.clientX - b.left) * W) / b.width, y: ((ev.clientY - b.top) * H) / b.height }; };
      svg.onpointerdown = (ev) => {
        const p = point(ev);
        const i = quad.reduce((m, c, n) => (dist(c, p) < dist(quad[m], p) ? n : m), 0);
        drag = { i, x: quad[i].x - p.x, y: quad[i].y - p.y };
        svg.setPointerCapture(ev.pointerId);
      };
      svg.onpointermove = (ev) => {
        if (!drag) return;
        const p = point(ev);
        quad[drag.i] = { x: Math.max(0, Math.min(W, p.x + drag.x)), y: Math.max(0, Math.min(H, p.y + drag.y)) };
        draw();
      };
      svg.onpointerup = svg.onpointercancel = () => { drag = null; };
      on('scan-cancel', () => dialog.close());
      on('scan-next', hide);
    }

    function hide() {
      const flat = canvas(OUT_W, OUT_H);
      brush(flat).putImageData(flatten(brush(photo).getImageData(0, 0, W, H), lieDown(quad), new ImageData(OUT_W, OUT_H)), 0, 0);
      const card = canvas(OUT_W, OUT_H);
      const g = brush(card);
      let cover;
      const reset = () => {
        g.drawImage(flat, 0, 0);
        // So coarse that digits cannot be read back from it.
        // Halving step by step averages the ink evenly instead of leaving smudges.
        let tiny = flat;
        while (tiny.width > 14) {
          const half = canvas(tiny.width / 2, tiny.height / 2);
          brush(half).drawImage(tiny, 0, 0, half.width, half.height);
          tiny = half;
        }
        const blur = canvas(OUT_W, OUT_H);
        brush(blur).drawImage(tiny, 0, 0, OUT_W, OUT_H);
        cover = g.createPattern(blur, 'no-repeat');
      };
      reset();
      const frame = show('Hide the card number', 'Rub over the card number, and the CVV if it shows. What you cover is erased from the picture for good.',
        [['scan-done', 'Use this picture', true], ['scan-flip', 'Turn around'], ['scan-clear', 'Start over'], ['scan-back', 'Back']]);
      frame.append(card);
      let last = null;
      const point = (ev) => { const b = card.getBoundingClientRect(); return { x: ((ev.clientX - b.left) * OUT_W) / b.width, y: ((ev.clientY - b.top) * OUT_H) / b.height }; };
      const rub = (p) => {
        g.strokeStyle = cover;
        g.lineWidth = 84;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(last.x, last.y);
        g.lineTo(p.x + 0.01, p.y);
        g.stroke();
        last = p;
      };
      card.onpointerdown = (ev) => { last = point(ev); card.setPointerCapture(ev.pointerId); rub(last); };
      card.onpointermove = (ev) => { if (last) rub(point(ev)); };
      card.onpointerup = card.onpointercancel = () => { last = null; };
      on('scan-clear', reset);
      on('scan-flip', () => {
        const turned = canvas(OUT_W, OUT_H);
        const t = brush(turned);
        t.translate(OUT_W, OUT_H);
        t.rotate(Math.PI);
        t.drawImage(flat, 0, 0);
        brush(flat).drawImage(turned, 0, 0);
        reset();
      });
      on('scan-back', corners);
      on('scan-done', () => { result = card.toDataURL('image/jpeg', 0.82); dialog.close(); });
    }

    dialog.onclose = () => { dialog.innerHTML = ''; resolve(result); };
    corners();
    dialog.showModal();
  });
}
