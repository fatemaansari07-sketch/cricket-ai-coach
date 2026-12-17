/* Ball-line ko video ki ASLI ball par "snap" karta hai.
 *
 * Problem: manual taps (release → bounce → end) ya auto track se jo path banta hai wo
 * ek andaza (curve) hota hai — asli ball us se hat jaati hai. Yahan har ~40ms ke frame me,
 * andaze (prediction) ke aas-paas chhoti window me asli ball dhundhte hain (sirf wahi cheez
 * jo frame me HILI ho, taaki safed pad/stump ball na ban jayein) aur line ko wahan khinch
 * lete hain. Jahan ball nahi milti wahan andaze ko nazdeeki mili hui ball ke hisaab se
 * adjust karte hain. Agar bahut kam frames me ball mili to original line hi rehti hai
 * (galat snap se behtar hai kuch na badalna).
 */
import { detectBallCandidate, buildBallTrajectory } from "./ballTracking";

const STEP = 1 / 24;     // har ~41ms ek frame check
const R = 0.075;         // prediction ke aas-paas search radius (frame ka fraction)
const WORK_W = 480;      // detector isi size par tune hai (ball ~3-6px)
const MOTION_MIN = 70;   // itna pixel-change ho tabhi "hili hui cheez" maani jaye
const MAX_SPAN = 6;      // itni lambi line par snap nahi karte (seconds)

const clamp01 = (v) => Math.max(0, Math.min(1, v));

function interp(arr, t) {
  if (t <= arr[0].t) return arr[0];
  const last = arr[arr.length - 1];
  if (t >= last.t) return last;
  let lo = 0, hi = arr.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (arr[m].t <= t) lo = m; else hi = m; }
  const a = arr[lo], b = arr[hi], u = (t - a.t) / Math.max(1e-6, b.t - a.t);
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u, t };
}

function seekTo(video, t) {
  return new Promise((resolve) => {
    let done = false;
    const fin = () => { if (done) return; done = true; video.removeEventListener("seeked", fin); clearTimeout(to); resolve(); };
    const to = setTimeout(fin, 1500);
    video.addEventListener("seeked", fin);
    try { video.currentTime = Math.max(0, Math.min(t, Math.max(0, video.duration - 0.03))); } catch { fin(); }
  });
}

const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

/**
 * ballTrack: { trajectory: { curvePoints:[{x,y,t}], bouncePoint, hitPoint, afterHitPoint, ... }, ... }
 * Returns a NEW ballTrack with corrected trajectory (curvePoints/bounce/hit), or the same
 * ballTrack if snapping was not trustworthy.
 */
export async function refineBallTrack(file, ballTrack, { onProgress } = {}) {
  const traj = ballTrack?.trajectory;
  const cp = (traj?.curvePoints || []).filter((p) => typeof p?.t === "number").sort((a, b) => a.t - b.t);
  if (!file || cp.length < 4 || typeof document === "undefined") return ballTrack;
  const t0 = cp[0].t, t1 = cp[cp.length - 1].t;
  if (t1 - t0 < 0.15 || t1 - t0 > MAX_SPAN) return ballTrack;

  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto";
  const url = URL.createObjectURL(file); video.src = url;
  try {
    await new Promise((res, rej) => { video.onloadedmetadata = res; video.onerror = () => rej(new Error("video load")); });
    if (!video.videoWidth || !video.duration) return ballTrack;
    const W = Math.min(WORK_W, video.videoWidth);
    const H = Math.max(2, Math.round(W * (video.videoHeight / video.videoWidth)));
    const cur = document.createElement("canvas"), prev = document.createElement("canvas");
    cur.width = prev.width = W; cur.height = prev.height = H;
    const cctx = cur.getContext("2d", { willReadFrequently: true });
    const pctx = prev.getContext("2d", { willReadFrequently: true });
    const cropA = document.createElement("canvas"), cropB = document.createElement("canvas");
    const aCtx = cropA.getContext("2d", { willReadFrequently: true });
    const bCtx = cropB.getContext("2d", { willReadFrequently: true });

    const steps = [];
    for (let t = t0; t <= t1 + 1e-6; t += STEP) steps.push(Math.min(t, t1));
    const rows = [];
    let havePrev = false;

    for (let i = 0; i < steps.length; i++) {
      const t = steps[i];
      await seekTo(video, t);
      cctx.drawImage(video, 0, 0, W, H);
      const pred = interp(cp, t);
      let det = null;
      if (havePrev) {
        const x0 = Math.max(0, Math.floor((pred.x - R) * W)), x1 = Math.min(W, Math.ceil((pred.x + R) * W));
        const y0 = Math.max(0, Math.floor((pred.y - R) * H)), y1 = Math.min(H, Math.ceil((pred.y + R) * H));
        const cw = x1 - x0, ch = y1 - y0;
        if (cw >= 12 && ch >= 12) {
          cropA.width = cropB.width = cw; cropA.height = cropB.height = ch;
          aCtx.drawImage(cur, x0, y0, cw, ch, 0, 0, cw, ch);
          bCtx.drawImage(prev, x0, y0, cw, ch, 0, 0, cw, ch);
          const A = aCtx.getImageData(0, 0, cw, ch), B = bCtx.getImageData(0, 0, cw, ch);
          const d = A.data, e = B.data;
          // sirf hili hui jagah rakho — static safed cheezein (pad, stump, kapde) hat jayengi
          for (let p = 0; p < d.length; p += 4) {
            const diff = Math.abs(d[p] - e[p]) + Math.abs(d[p + 1] - e[p + 1]) + Math.abs(d[p + 2] - e[p + 2]);
            if (diff < MOTION_MIN) { d[p] = 0; d[p + 1] = 0; d[p + 2] = 0; }
          }
          aCtx.putImageData(A, 0, 0);
          const prevCrop = { x: (pred.x * W - x0) / cw, y: (pred.y * H - y0) / ch };
          const c = detectBallCandidate(cropA, prevCrop, { roi: { xMin: 0, xMax: 1, yMin: 0, yMax: 1 } });
          if (c) {
            const fx = (x0 + c.x * cw) / W, fy = (y0 + c.y * ch) / H;
            if (Math.hypot(fx - pred.x, fy - pred.y) <= R) det = { x: fx, y: fy };
          }
        }
      }
      rows.push({ t, pred, det });
      pctx.drawImage(cur, 0, 0); havePrev = true;
      if (onProgress && i % 6 === 0) onProgress(Math.round((i / steps.length) * 100));
    }

    // Detections ki "galti" (det - pred) — outliers hatao (median se bahut door)
    const found = rows.filter((r) => r.det);
    if (found.length < Math.max(4, Math.round(rows.length * 0.25))) return ballTrack;
    const mx = median(found.map((r) => r.det.x - r.pred.x)), my = median(found.map((r) => r.det.y - r.pred.y));
    const good = found.filter((r) => Math.abs(r.det.x - r.pred.x - mx) < 0.045 && Math.abs(r.det.y - r.pred.y - my) < 0.045);
    if (good.length < Math.max(4, Math.round(rows.length * 0.2))) return ballTrack;
    good.forEach((r) => { r.ok = true; });

    // Galti ko har frame par interpolate karo (ends par hold)
    const errs = good.map((r) => ({ t: r.t, x: r.det.x - r.pred.x, y: r.det.y - r.pred.y }));
    let pos = rows.map((r) => {
      if (r.ok) return { x: r.det.x, y: r.det.y, t: r.t };
      const e = interp(errs, r.t);
      return { x: clamp01(r.pred.x + e.x), y: clamp01(r.pred.y + e.y), t: r.t };
    });
    // halka smoothing (jitter hatane ke liye)
    pos = pos.map((p, i) => {
      const a = pos[Math.max(0, i - 1)], b = pos[Math.min(pos.length - 1, i + 1)];
      return { x: clamp01(a.x * 0.25 + p.x * 0.5 + b.x * 0.25), y: clamp01(a.y * 0.25 + p.y * 0.5 + b.y * 0.25), t: p.t };
    });
    pos[0] = { ...pos[0], x: clamp01(pos[0].x), y: clamp01(pos[0].y) };

    const curve = buildBallTrajectory(pos).curvePoints;
    if (!curve?.length) return ballTrack;
    const mark = (p) => { if (!p || typeof p.t !== "number") return p || null; const q = interp(pos, p.t); return { x: q.x, y: q.y, t: p.t }; };

    return {
      ...ballTrack,
      trajectory: {
        ...traj,
        curvePoints: curve,
        bouncePoint: mark(traj.bouncePoint),
        hitPoint: mark(traj.hitPoint),
        afterHitPoint: mark(traj.afterHitPoint),
      },
      refined: true,
      snappedFrames: good.length,
    };
  } catch {
    return ballTrack;
  } finally {
    URL.revokeObjectURL(url);
  }
}
