/** Ball path from 3 taps (release → bounce → end). Reliable because the user marks the points. */
export function buildManualBall(release, bounce, end) {
  const pts = [release, bounce, end];
  if (!pts.every((p) => p && typeof p.x === "number" && typeof p.y === "number" && typeof p.t === "number")) return null;
  if (!(release.t < bounce.t && bounce.t < end.t)) return null;
  const seg = (p, q, n) => Array.from({ length: n }, (_, i) => ({ x: p.x + ((q.x - p.x) * i) / n, y: p.y + ((q.y - p.y) * i) / n, t: p.t + ((q.t - p.t) * i) / n }));
  const list = [...seg(release, bounce, 8), ...seg(bounce, end, 8), end];
  const bi = 8;
  return {
    points: list,
    trajectory: { bounceIndex: bi, bouncePoint: list[bi], points: list, curvePoints: list },
    speed: null, confidence: "manual", detections: 3, source: "manual",
  };
}
