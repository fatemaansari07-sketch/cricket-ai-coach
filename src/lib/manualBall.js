/** Ball path from taps: release → bounce → end (bat), plus optional afterHit (bat ke baad).
 *
 *  Arc 1: release → bounce   (hawa mein, neeche aati hui)
 *  Arc 2: bounce  → end      (bounce ke baad upar, direction badal jaati hai)
 *  Arc 3: end     → afterHit (bat ke baad) — seedha; opts.six=true ho to curve (chhakka)
 *
 *  Har arc ek quadratic Bézier hai. Sab points mein `t` (seconds) hota hai, taaki
 *  drawBallTrajectory line ko video ke saath dheere-dheere bana sake.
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

export function buildManualBall(release, bounce, end, afterHit = null, opts = {}) {
  if (![release, bounce, end].every(okPt)) return null;
  if (!(release.t < bounce.t && bounce.t < end.t)) return null;

  const { lift1 = 0.3, lift2 = 0.15, six = false, turn = 0 } = opts;
  // Bat ke baad ground shot seedha jaata hai; sirf chhakke (six) mein curve hota hai
  const lift3 = opts.lift3 ?? (six ? 0.4 : 0);
  const post = okPt(afterHit) && end.t < afterHit.t ? afterHit : null;

  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const d1 = dist(release, bounce), d2 = dist(bounce, end);

  // Control points: chord ke upar (y chhota = upar) taaki arc curve ho
  const c1 = { x: (release.x + bounce.x) / 2, y: (release.y + bounce.y) / 2 - Math.max(0.03, d1 * lift1) };
  const c2 = { x: (bounce.x + end.x) / 2 + d2 * turn, y: (bounce.y + end.y) / 2 - Math.max(0.02, d2 * lift2) };

  const coarse = [...sampleArc(release, c1, bounce, 10), ...sampleArc(bounce, c2, end, 10), { x: end.x, y: end.y, t: end.t }];
  const curve = [...sampleArc(release, c1, bounce, 40), ...sampleArc(bounce, c2, end, 40)];

  let hitPoint = null, afterHitPoint = null;
  if (post) {
    const d3 = dist(end, post);
    const c3 = { x: (end.x + post.x) / 2, y: (end.y + post.y) / 2 - d3 * lift3 };
    curve.push(...sampleArc(end, c3, post, 30), { x: post.x, y: post.y, t: post.t });
    hitPoint = { x: end.x, y: end.y, t: end.t };
    afterHitPoint = { x: post.x, y: post.y, t: post.t };
  } else {
    curve.push({ x: end.x, y: end.y, t: end.t });
  }

  return {
    points: coarse,
    trajectory: {
      bounceIndex: 10,
      bouncePoint: { x: bounce.x, y: bounce.y, t: bounce.t },
      hitPoint,
      afterHitPoint,
      points: coarse,
      curvePoints: curve,
    },
    speed: null, confidence: "manual", detections: post ? 4 : 3, source: "manual",
  };
}
