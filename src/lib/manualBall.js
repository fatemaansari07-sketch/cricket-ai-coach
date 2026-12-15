/** Ball path from 3 taps (release → bounce → end), as TWO curved arcs.
 *
 *  Arc 1: release → bounce (ball hawa mein, neeche aati hui)
 *  Arc 2: bounce → end     (bounce ke baad upar ki taraf, direction badal jaati hai)
 *
 *  Har arc ek quadratic Bézier hai. Arc 1 bounce par neeche ki taraf pahunchti hai aur
 *  arc 2 wahin se upar nikalti hai, isliye bounce par direction khud badalti hai.
 *  `turn` bounce ke baad side deflection deta hai (+ = right, − = left, normalized frame units).
 *  Sab points mein `t` (seconds) hota hai, taaki drawBallTrajectory line ko video ke saath
 *  dheere-dheere bana sake.
 */
const bez = (a, c, b, u) => {
  const m = 1 - u;
  return { x: m * m * a.x + 2 * m * u * c.x + u * u * b.x, y: m * m * a.y + 2 * m * u * c.y + u * u * b.y };
};
const clamp01 = (v) => Math.max(0, Math.min(1, v));

function sampleArc(a, c, b, n) {
  return Array.from({ length: n }, (_, i) => {
    const u = i / n;
    const p = bez(a, c, b, u);
    return { x: clamp01(p.x), y: clamp01(p.y), t: a.t + (b.t - a.t) * u };
  });
}

export function buildManualBall(release, bounce, end, opts = {}) {
  const pts = [release, bounce, end];
  if (!pts.every((p) => p && typeof p.x === "number" && typeof p.y === "number" && typeof p.t === "number")) return null;
  if (!(release.t < bounce.t && bounce.t < end.t)) return null;

  const { lift1 = 0.3, lift2 = 0.15, turn = 0 } = opts;
  const d1 = Math.hypot(bounce.x - release.x, bounce.y - release.y);
  const d2 = Math.hypot(end.x - bounce.x, end.y - bounce.y);

  // Control points: chord ke upar (y chhota = upar) taaki arc curve ho
  const c1 = { x: (release.x + bounce.x) / 2, y: (release.y + bounce.y) / 2 - Math.max(0.03, d1 * lift1) };
  const c2 = { x: (bounce.x + end.x) / 2 + d2 * turn, y: (bounce.y + end.y) / 2 - Math.max(0.02, d2 * lift2) };

  // Coarse points (analysis ke liye) aur dense curvePoints (smooth drawing ke liye)
  const coarse = [...sampleArc(release, c1, bounce, 10), ...sampleArc(bounce, c2, end, 10), { x: end.x, y: end.y, t: end.t }];
  const curve = [...sampleArc(release, c1, bounce, 40), ...sampleArc(bounce, c2, end, 40), { x: end.x, y: end.y, t: end.t }];
  const bi = 10;

  return {
    points: coarse,
    trajectory: {
      bounceIndex: bi,
      bouncePoint: { x: bounce.x, y: bounce.y, t: bounce.t },
      points: coarse,
      curvePoints: curve,
    },
    speed: null, confidence: "manual", detections: 3, source: "manual",
  };
}
