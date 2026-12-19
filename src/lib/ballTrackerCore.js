/* Ball tracker — user ke taps ko ANCHOR maan kar un ke beech har frame me ball dhundta hai.
 *
 * Kyun kaam karta hai: ball ko "poore frame me dhundna" mushkil hai, par yahan hume pata hai
 * ki ball tap A (time ta) se tap B (time tb) tak jaati hai. Isliye har frame me sirf
 * "hili hui chhoti cheez" ke candidates nikalte hain (3-frame difference: ball sirf usi frame me
 * us jagah hoti hai), unhe A->B ke gallery (corridor) me rakhte hain, aur Viterbi se poore
 * raaste ka wo combination chunte hain jo A se B ki taraf aage badhta hai, chhote kadam leta hai
 * aur zyada hili hui cheezon par baitha hai. Jahan ball nahi dikhti wahan beech ka interpolation.
 *
 * Pure function — frames gray Uint8Array hain (w*h), isliye node me test ho sakta hai.
 */

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Camera hilne par poora frame khisakta hai — do frames ke beech ka global shift naapo (SAD, ±5px)
// taaki difference me sirf asli hilti cheezein bachein.
const shiftCache = new WeakMap();
function globalShift(frames, w, h, i, j) {
  if (!frames[i] || !frames[j]) return { dx: 0, dy: 0 };
  let m = shiftCache.get(frames);
  if (!m) { m = new Map(); shiftCache.set(frames, m); }
  const key = i + ":" + j;
  if (m.has(key)) return m.get(key);
  const a = frames[i], b = frames[j], R = 5, step = 3, pad = R + 4;
  let best = Infinity, bdx = 0, bdy = 0;
  for (let dy = -R; dy <= R; dy++) {
    for (let dx = -R; dx <= R; dx++) {
      let sad = 0, n = 0;
      for (let y = pad; y < h - pad; y += step) {
        const ra = y * w, rb = (y + dy) * w + dx;
        for (let x = pad; x < w - pad; x += step) { sad += Math.abs(a[ra + x] - b[rb + x]); n++; }
      }
      sad /= Math.max(1, n);
      // chhota sa bias 0 shift ki taraf (noise me jhoothe shift se bachne ke liye)
      sad += (Math.abs(dx) + Math.abs(dy)) * 0.02;
      if (sad < best) { best = sad; bdx = dx; bdy = dy; }
    }
  }
  const r = { dx: bdx, dy: bdy };
  m.set(key, r);
  return r;
}

// 3-frame motion map: ball ke jagah par hi chamakta hai (pichli/agli frame me wahan kuch nahi).
function motionMap(frames, i, w, h, box) {
  const cur = frames[i], prv = frames[i - 1] || null, nxt = frames[i + 1] || null;
  const { x0, y0, x1, y1 } = box;
  const bw = x1 - x0, bh = y1 - y0;
  const raw = new Float32Array(bw * bh);
  const sp = globalShift(frames, w, h, i, i - 1), sn = globalShift(frames, w, h, i, i + 1);
  const at = (f, x, y, s) => f[clamp(y + s.dy, 0, h - 1) * w + clamp(x + s.dx, 0, w - 1)];
  for (let y = 0; y < bh; y++) {
    const row = (y0 + y) * w + x0;
    for (let x = 0; x < bw; x++) {
      const c = cur[row + x];
      const d1 = prv ? Math.abs(c - at(prv, x0 + x, y0 + y, sp)) : null;
      const d2 = nxt ? Math.abs(c - at(nxt, x0 + x, y0 + y, sn)) : null;
      raw[y * bw + x] = d1 != null && d2 != null ? Math.min(d1, d2) : (d1 != null ? d1 : d2) * 0.6;
    }
  }
  // Integral image: chhoti (3x3) aur badi (11x11) window ka average — ball chhoti aur AKELI hilti cheez hai,
  // bat/haath/kapde badi hilti jagah banate hain, isliye "chhoti - badi" (top-hat) se ball ubharti hai.
  const iw = bw + 1;
  const ii = new Float64Array(iw * (bh + 1));
  for (let y = 0; y < bh; y++) {
    let row = 0;
    for (let x = 0; x < bw; x++) { row += raw[y * bw + x]; ii[(y + 1) * iw + x + 1] = ii[y * iw + x + 1] + row; }
  }
  const boxMean = (cx, cy, r) => {
    const xa = Math.max(0, cx - r), xb = Math.min(bw - 1, cx + r), ya = Math.max(0, cy - r), yb = Math.min(bh - 1, cy + r);
    const sum = ii[(yb + 1) * iw + xb + 1] - ii[ya * iw + xb + 1] - ii[(yb + 1) * iw + xa] + ii[ya * iw + xa];
    return sum / ((xb - xa + 1) * (yb - ya + 1));
  };
  const out = new Float32Array(bw * bh);
  for (let y = 1; y < bh - 1; y++) {
    for (let x = 1; x < bw - 1; x++) {
      const small = boxMean(x, y, 1), big = boxMean(x, y, 6);
      out[y * bw + x] = Math.max(0, small - 1.6 * big);
    }
  }
  return { map: out, bw, bh };
}

function candidates(frames, i, w, h, A, B, opts) {
  const abx = B.x - A.x, aby = B.y - A.y, len = Math.hypot(abx, aby) || 1;
  const rad = opts.corridor * len + opts.corridorMin;
  const x0 = Math.floor(clamp(Math.min(A.x, B.x) - rad, 1, w - 2)), x1 = Math.ceil(clamp(Math.max(A.x, B.x) + rad, 2, w - 1));
  const y0 = Math.floor(clamp(Math.min(A.y, B.y) - rad, 1, h - 2)), y1 = Math.ceil(clamp(Math.max(A.y, B.y) + rad, 2, h - 1));
  if (x1 - x0 < 6 || y1 - y0 < 6) return [];
  const { map, bw, bh } = motionMap(frames, i, w, h, { x0, y0, x1, y1 });

  const peaks = [];
  for (let y = 2; y < bh - 2; y++) {
    for (let x = 2; x < bw - 2; x++) {
      const v = map[y * bw + x];
      if (v < opts.minScore) continue;
      const px = x0 + x, py = y0 + y;
      const u = ((px - A.x) * abx + (py - A.y) * aby) / (len * len);
      const uc = clamp(u, 0, 1);
      const d = Math.hypot(px - (A.x + abx * uc), py - (A.y + aby * uc));   // A-B segment se doori
      if (d > rad) continue;
      peaks.push({ x: px, y: py, u, score: v });
    }
  }
  peaks.sort((a, b) => b.score - a.score);
  // non-max suppression
  const keep = [];
  for (const p of peaks) {
    if (keep.every((k) => Math.hypot(k.x - p.x, k.y - p.y) > opts.nms)) keep.push(p);
    if (keep.length >= opts.k) break;
  }
  return keep;
}

/**
 * A,B: {i, x, y} (pixel coords, frame index). Beech ke frames (A.i+1 .. B.i-1) ke liye
 * [{i,x,y,found,score}] lautata hai.
 */
function trackSegment(frames, w, h, A, B, o) {
  const n = B.i - A.i - 1;
  const out = [];
  if (n <= 0) return { pts: out, found: 0, total: 0 };
  const len = Math.hypot(B.x - A.x, B.y - A.y) || 1;
  const avgStep = len / (B.i - A.i);
  const maxStep = o.maxStepMul * avgStep + o.maxStepMin;

  const layers = [];
  for (let k = 1; k <= n; k++) {
    const i = A.i + k;
    const c = candidates(frames, i, w, h, A, B, o);
    c.push({ x: NaN, y: NaN, u: NaN, score: 0, missing: true });
    layers.push(c);
  }
  const startState = { x: A.x, y: A.y, u: 0, score: 0 };
  const endState = { x: B.x, y: B.y, u: 1, score: 0 };

  const unary = (c) => (c.missing ? -o.missingScore : -Math.min(c.score, o.scoreCap));
  const trans = (p, c, dt) => {
    if (p.missing || c.missing) return o.missingJump;
    const step = Math.hypot(c.x - p.x, c.y - p.y);
    if (step > maxStep * dt) return Infinity;
    return o.smooth * Math.abs(step - avgStep * dt) / (avgStep + 1);  // ek jaise kadam
  };

  // Viterbi (missing states me last real state yaad rakhte hain taaki beech me gap ho to bhi chale)
  let prev = [{ st: startState, cost: 0, back: -1, lastReal: startState, gap: 1 }];
  const hist = [];
  for (let k = 0; k < n; k++) {
    const cur = [];
    for (let j = 0; j < layers[k].length; j++) {
      const c = layers[k][j];
      let best = Infinity, bi = -1;
      for (let q = 0; q < prev.length; q++) {
        const p = prev[q];
        const ref = c.missing ? p.st : p.lastReal;
        const dt = c.missing ? 1 : p.gap;
        const tr = c.missing ? (p.st.missing ? o.missingRun : o.missingJump) : trans(ref, c, dt);
        const cost = p.cost + tr + unary(c);
        if (cost < best) { best = cost; bi = q; }
      }
      if (bi < 0 || !isFinite(best)) continue;
      const pr = prev[bi];
      cur.push({ st: c, cost: best, back: bi, lastReal: c.missing ? pr.lastReal : c, gap: c.missing ? pr.gap + 1 : 1 });
    }
    if (!cur.length) return { pts: [], found: 0, total: n, failed: true };
    hist.push(cur); prev = cur;
  }
  // end anchor se jodna
  let bestEnd = Infinity, bq = -1;
  for (let q = 0; q < prev.length; q++) {
    const p = prev[q];
    const ref = p.st.missing ? p.lastReal : p.st;
    const dt = p.st.missing ? p.gap + 1 : 1;
    const tr = trans(ref, endState, dt);
    const cost = p.cost + (isFinite(tr) ? tr : o.missingJump * 3);
    if (cost < bestEnd) { bestEnd = cost; bq = q; }
  }
  if (bq < 0) return { pts: [], found: 0, total: n, failed: true };
  // backtrack
  const chosen = new Array(n);
  let q = bq;
  for (let k = n - 1; k >= 0; k--) { const node = hist[k][q]; chosen[k] = node.st; q = node.back; }

  // missing frames ko beech ke real points se interpolate
  const pts = chosen.map((c, k) => ({ i: A.i + k + 1, x: c.x, y: c.y, found: !c.missing, score: c.score || 0 }));
  const anchorsList = [{ i: A.i, x: A.x, y: A.y }, ...pts.filter((p) => p.found), { i: B.i, x: B.x, y: B.y }];
  let found = 0;
  for (const p of pts) {
    if (p.found) { found++; continue; }
    let a = anchorsList[0], b = anchorsList[anchorsList.length - 1];
    for (const s of anchorsList) { if (s.i < p.i) a = s; else { b = s; break; } }
    const u = (p.i - a.i) / Math.max(1, b.i - a.i);
    p.x = a.x + (b.x - a.x) * u; p.y = a.y + (b.y - a.y) * u;
  }
  return { pts, found, total: n };
}

export const DEFAULTS = {
  k: 7,               // har frame ke top candidates
  minScore: 6,        // itna (top-hat) hilna ho tabhi candidate
  scoreCap: 40,
  missingScore: 7,    // "is frame me ball nahi dikhi" ki keemat (chhota candidate isse behtar nahi)
  missingJump: 6,
  missingRun: 2,
  smooth: 14,
  nms: 6,
  corridor: 0.35,     // A-B line se kitni door tak (lambai ka fraction) — arc ki unchai
  corridorMin: 40,    // arc chhota segment par bhi ooncha ho sakta hai (bounce ke baad)
  maxStepMul: 5,
  maxStepMin: 14,
};

/**
 * anchors: [{i, x, y}] — frame index + pixel position (sorted by i). Sab anchors par line exact guzarti hai.
 * Returns { pts:[{i,x,y,found}], quality (0..1), segments:[{from,to,found,total}] }
 */
export function trackThroughAnchors(frames, w, h, anchors, opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const A = [...anchors].sort((a, b) => a.i - b.i);
  const pts = [{ i: A[0].i, x: A[0].x, y: A[0].y, found: true, anchor: true }];
  let found = 0, total = 0;
  const segments = [];
  for (let s = 0; s < A.length - 1; s++) {
    const seg = trackSegment(frames, w, h, A[s], A[s + 1], o);
    if (seg.failed || !seg.pts.length) {
      // fallback: seedhi line
      for (let i = A[s].i + 1; i < A[s + 1].i; i++) {
        const u = (i - A[s].i) / (A[s + 1].i - A[s].i);
        pts.push({ i, x: A[s].x + (A[s + 1].x - A[s].x) * u, y: A[s].y + (A[s + 1].y - A[s].y) * u, found: false });
      }
      total += Math.max(0, A[s + 1].i - A[s].i - 1);
    } else { pts.push(...seg.pts); found += seg.found; total += seg.total; }
    segments.push({ from: A[s].i, to: A[s + 1].i, found: seg.found || 0, total: seg.total || 0 });
    pts.push({ i: A[s + 1].i, x: A[s + 1].x, y: A[s + 1].y, found: true, anchor: true });
  }
  return { pts, quality: total ? found / total : 1, segments };
}
