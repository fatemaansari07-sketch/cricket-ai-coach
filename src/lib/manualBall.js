/** Ball path from taps: release → bounce → end (bat), plus optional afterHit (bat ke baad).
 *
 *  Arc 1: release → bounce   (hawa mein, neeche aati hui)
 *  Arc 2: bounce  → end      (bounce ke baad upar, direction badal jaati hai)
 *  Arc 3: end     → afterHit (bat ke baad) — seedha; opts.six=true ho to curve (chhakka)
 *
 *  Har arc ek quadratic Bézier hai. Sab points mein `t` (seconds) hota hai, taaki
 *  drawBallTrajectory line ko video ke saath dheere-dheere bana sake.
 *
 *  Extra "beech ke points" (opts.mids): user ball ke upar beech me jitne bhi extra tap kare,
 *  line un SAB points se exact guzarti hai (arc ki height andaza nahi rehti) — isse line
 *  asli ball ke upar baithti hai.
 *
 *  `points` (analysis ke liye) mein sirf bat tak ka path hota hai, taaki "swing" jaisi
 *  calculation bat ke baad ke shot se kharab na ho. Drawing ke liye `curvePoints` mein
 *  bat ke baad ka arc bhi hota hai.
 */
const bez = (a, c, b, u) => {
  const m = 1 - u;
  return { x: m * m * a.x + 2 * m * u * c.x + u * u * b.x, y: m * m * a.y + 2 * m * u * c.y + u * u * b.y };
};
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const okPt = (p) => p && typeof p.x === "number" && typeof p.y === "number" && typeof p.t === "number";

function sampleArc(a, c, b, n) {
  return Array.from({ length: n }, (_, i) => {
    const u = i / n;
    const p = bez(a, c, b, u);
    return { x: clamp01(p.x), y: clamp01(p.y), t: a.t + (b.t - a.t) * u };
  });
}

// 3 points ki parabola ka derivative (gravity wali curve ke liye exact) — Hermite tangents.
function deriv(ts, ps, i) {
  const n = ts.length;
  if (n === 2) return (ps[1] - ps[0]) / (ts[1] - ts[0]);
  const [a, b, c] = i === 0 ? [0, 1, 2] : i === n - 1 ? [n - 3, n - 2, n - 1] : [i - 1, i, i + 1];
  const [t0, t1, t2] = [ts[a], ts[b], ts[c]], [p0, p1, p2] = [ps[a], ps[b], ps[c]], t = ts[i];
  return (
    (p0 * (2 * t - t1 - t2)) / ((t0 - t1) * (t0 - t2)) +
    (p1 * (2 * t - t0 - t2)) / ((t1 - t0) * (t1 - t2)) +
    (p2 * (2 * t - t0 - t1)) / ((t2 - t0) * (t2 - t1))
  );
}

// Tapped points (time ke hisaab se sorted) se guzarti smooth line: n samples, time-uniform.
// Har tapped point (aur end-points) khud bhi line me hota hai, isliye ball se hat nahi sakti.
function sampleThrough(pts, n) {
  const ts = pts.map((p) => p.t), xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const mx = ts.map((_, i) => deriv(ts, xs, i)), my = ts.map((_, i) => deriv(ts, ys, i));
  const T0 = ts[0], span = ts[ts.length - 1] - T0;
  const out = [];
  for (let j = 0; j < n; j++) {
    const t = T0 + (span * j) / n;
    let k = 0;
    while (k < ts.length - 2 && t >= ts[k + 1]) k++;
    const h = ts[k + 1] - ts[k], u = (t - ts[k]) / h, u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    out.push({
      x: clamp01(h00 * xs[k] + h10 * h * mx[k] + h01 * xs[k + 1] + h11 * h * mx[k + 1]),
      y: clamp01(h00 * ys[k] + h10 * h * my[k] + h01 * ys[k + 1] + h11 * h * my[k + 1]),
      t,
    });
  }
  // beech ke tapped points ko exact jagah par line me rakho
  for (let i = 1; i < pts.length - 1; i++) out.push({ x: clamp01(xs[i]), y: clamp01(ys[i]), t: ts[i] });
  return out.sort((a, b) => a.t - b.t);
}

export function buildManualBall(release, bounce, end, afterHit = null, opts = {}) {
  if (![release, bounce, end].every(okPt)) return null;
  if (!(release.t < bounce.t && bounce.t < end.t)) return null;

  const { lift1 = 0.3, lift2 = 0.15, six = false, turn = 0 } = opts;
  // Bat ke baad ground shot seedha jaata hai; sirf chhakke (six) mein curve hota hai
  const lift3 = opts.lift3 ?? (six ? 0.4 : 0);
  const post = okPt(afterHit) && end.t < afterHit.t ? afterHit : null;

  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const d1 = dist(release, bounce), d2 = dist(bounce, end);

  // Beech ke extra points: sahi segment me daalo, anchors/duplicate ke bahut paas wale hata do
  const GAP = 0.02;
  const lastT = post ? post.t : end.t;
  const anchors = [release, bounce, end, ...(post ? [post] : [])];
  const midsClean = (Array.isArray(opts.mids) ? opts.mids : [])
    .filter(okPt)
    .filter((m) => m.t > release.t + GAP && m.t < lastT - GAP && anchors.every((a) => Math.abs(a.t - m.t) > GAP))
    .sort((a, b) => a.t - b.t)
    .filter((m, i, arr) => i === 0 || m.t - arr[i - 1].t > GAP);
  const between = (a, b) => midsClean.filter((m) => m.t > a.t && m.t < b.t);
  const m1 = between(release, bounce), m2 = between(bounce, end), m3 = post ? between(end, post) : [];

  // Control points: chord ke upar (y chhota = upar) taaki arc curve ho
  const c1 = { x: (release.x + bounce.x) / 2, y: (release.y + bounce.y) / 2 - Math.max(0.03, d1 * lift1) };
  const c2 = { x: (bounce.x + end.x) / 2 + d2 * turn, y: (bounce.y + end.y) / 2 - Math.max(0.02, d2 * lift2) };

  // Segment ko banao: extra points ho to unse guzarti line, warna purana arc (lift andaza)
  const seg = (a, c, b, mids, n) => (mids.length ? sampleThrough([a, ...mids, b], n) : sampleArc(a, c, b, n));
  const coarse = [...seg(release, c1, bounce, m1, 10), ...seg(bounce, c2, end, m2, 10), { x: end.x, y: end.y, t: end.t }];
  const curve = [...seg(release, c1, bounce, m1, 40), ...seg(bounce, c2, end, m2, 40)];

  let hitPoint = null, afterHitPoint = null;
  if (post) {
    const d3 = dist(end, post);
    const c3 = { x: (end.x + post.x) / 2, y: (end.y + post.y) / 2 - d3 * lift3 };
    curve.push(...seg(end, c3, post, m3, 30), { x: post.x, y: post.y, t: post.t });
    hitPoint = { x: end.x, y: end.y, t: end.t };
    afterHitPoint = { x: post.x, y: post.y, t: post.t };
  } else {
    curve.push({ x: end.x, y: end.y, t: end.t });
  }

  const bi = coarse.findIndex((p) => p.t >= bounce.t - 1e-9);

  // User ke exact taps — tracker inhi ko pakke anchor maan kar beech ki ball dhundhta hai
  const pt = (p, kind) => ({ x: p.x, y: p.y, t: p.t, kind });
  const anchorsOut = [
    pt(release, "release"), ...m1.map((m) => pt(m, "mid")),
    pt(bounce, "bounce"), ...m2.map((m) => pt(m, "mid")),
    pt(end, "end"), ...m3.map((m) => pt(m, "mid")),
    ...(post ? [pt(post, "post")] : []),
  ];

  return {
    points: coarse,
    exact: midsClean.length > 0,
    anchors: anchorsOut,
    trajectory: {
      bounceIndex: bi >= 0 ? bi : 10,
      bouncePoint: { x: bounce.x, y: bounce.y, t: bounce.t },
      hitPoint,
      afterHitPoint,
      points: coarse,
      curvePoints: curve,
    },
    speed: null, confidence: "manual", detections: post ? 4 : 3, source: "manual",
  };
}
