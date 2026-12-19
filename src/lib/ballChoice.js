/**
 * Ball ki LINE + LENGTH user chunta hai (2 tap) — baaki sab app banata hai.
 *
 * Isse "pitch map" (upar se pitch ka naksha) bante hain: result screen par SVG,
 * aur coaching video ke slow-motion hisse me canvas PiP. Ye asli ball par tracking
 * nahi hai, isliye mismatch nahi dikhta. Sirf IMPACT ka time (jo user ne mark kiya)
 * exact hota hai; release/bounce ka time length se andaza hota hai.
 */

// off > 0 = off side ki taraf, off < 0 = leg side ki taraf (pitch ki chaudai ka hissa)
export const LINES = [
  { key: "wide", label: "Wide", sub: "off ke bahar", text: "Wide (off ke bahar)", off: 0.3 },
  { key: "outside", label: "Off ke bahar", sub: "channel", text: "Off stump ke bahar", off: 0.14 },
  { key: "stumps", label: "Stumps par", sub: "seedhi", text: "Stumps ki line", off: 0.0 },
  { key: "leg", label: "Leg side", sub: "pads par", text: "Leg side ki line", off: -0.14 },
  { key: "downleg", label: "Leg ke bahar", sub: "down leg", text: "Leg ke bahar (down leg)", off: -0.3 },
];

// d = bounce batter ke stumps se kitne metre pehle
export const LENGTHS = [
  { key: "yorker", label: "Yorker", sub: "pair par", text: "Yorker", d: 0.9 },
  { key: "full", label: "Full", sub: "", text: "Full length", d: 3.0 },
  { key: "good", label: "Good length", sub: "", text: "Good length", d: 6.0 },
  { key: "short", label: "Short", sub: "", text: "Short pitched", d: 8.5 },
  { key: "bouncer", label: "Bouncer", sub: "sar tak", text: "Bouncer", d: 11.0 },
];

const PITCH_M = 20.12;
const CREASE_M = 1.0; // bat ka contact stumps se ~1m aage
const V_PRE = 36; // m/s (~130 km/h)
const V_POST = 29;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export function isChoice(c) {
  return !!(c && LINES.some((l) => l.key === c.line) && LENGTHS.some((l) => l.key === c.length));
}

/** Result screen ke "Ball Line & Length" card ke liye text. */
export function ballLineFromChoice(choice) {
  if (!isChoice(choice)) return null;
  return {
    line: LINES.find((l) => l.key === choice.line).text,
    length: LENGTHS.find((l) => l.key === choice.length).text,
    fromChoice: true,
  };
}

/**
 * Pitch ka top-down naksha: bowler upar (y=0), batter neeche (y=1), x: 0..1.
 * Right-hander ke liye off side screen ke LEFT me hoti hai (bowler ke peeche se dekhne par).
 */
export function pitchGeometry(choice, handedness = "right") {
  if (!isChoice(choice)) return null;
  const line = LINES.find((l) => l.key === choice.line);
  const len = LENGTHS.find((l) => l.key === choice.length);
  const sign = handedness === "left" ? 1 : -1;
  const xAt = (off) => clamp(0.5 + sign * off, 0.04, 0.96);

  const bx = xAt(line.off);
  const by = 1 - len.d / PITCH_M;
  const release = { x: xAt(line.off * 0.6), y: 0.04 };
  const bounce = { x: bx, y: by };
  const yi = 1 - CREASE_M / PITCH_M;

  let impact;
  if (by >= yi - 0.005) {
    impact = { x: bx, y: by };
  } else {
    const k = (yi - by) / (by - release.y);
    impact = { x: clamp(bx + (bx - release.x) * k, 0.04, 0.96), y: yi };
  }

  const preT = ((bounce.y - release.y) * PITCH_M) / V_PRE;
  const postT = Math.max(0.04, ((impact.y - bounce.y) * PITCH_M) / V_POST);
  return { release, bounce, impact, preT, postT, line, len };
}

/** Video-time t par ball naksha me kahan hai (impact ke time se peeche ginte hue). */
export function ballAtTime(choice, handedness, t, impactT) {
  const g = pitchGeometry(choice, handedness);
  if (!g || typeof impactT !== "number") return null;
  const bounceT = impactT - g.postT;
  const releaseT = bounceT - g.preT;
  const lerp = (a, b, u) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
  let pos, seg;
  if (t <= releaseT) { pos = g.release; seg = 0; }
  else if (t < bounceT) { pos = lerp(g.release, g.bounce, (t - releaseT) / (bounceT - releaseT)); seg = 1; }
  else if (t < impactT) { pos = lerp(g.bounce, g.impact, (t - bounceT) / (impactT - bounceT)); seg = 2; }
  else { pos = g.impact; seg = 3; }
  return { ...pos, seg, geometry: g, releaseT, bounceT };
}

function rr(ctx, x, y, w, h, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, w, h, r); else ctx.rect(x, y, w, h);
}

/** Video par chhota pitch-map (PiP). (x,y) panel ka top-left, w panel ki chaudai. */
export function drawPitchMapCanvas(ctx, x, y, w, choice, handedness, t, impactT) {
  const g = pitchGeometry(choice, handedness);
  const ball = ballAtTime(choice, handedness, t, impactT);
  if (!g || !ball) return;

  const h = Math.round(w * 1.95);
  const pad = w * 0.09, top = y + pad + w * 0.07, bot = y + h - pad - w * 0.2;
  const sx = x + w * 0.2, sw = w * 0.6; // pitch strip
  const X = (nx) => sx + nx * sw;
  const Y = (ny) => top + ny * (bot - top);

  ctx.save();
  ctx.fillStyle = "rgba(5,12,9,0.86)"; rr(ctx, x, y, w, h, w * 0.08); ctx.fill();
  ctx.strokeStyle = "rgba(255,255,255,0.18)"; ctx.lineWidth = 1; ctx.stroke();

  // pitch strip
  ctx.fillStyle = "#b99a62"; ctx.fillRect(sx, top, sw, bot - top);
  // length zones (halki lines)
  ctx.strokeStyle = "rgba(0,0,0,0.18)"; ctx.lineWidth = 1;
  for (const d of [3, 6, 8.5]) { const yy = Y(1 - d / PITCH_M); ctx.beginPath(); ctx.moveTo(sx, yy); ctx.lineTo(sx + sw, yy); ctx.stroke(); }
  // creases + stumps
  ctx.strokeStyle = "rgba(255,255,255,0.9)"; ctx.lineWidth = Math.max(1.5, w / 70);
  ctx.beginPath(); ctx.moveTo(sx - 4, Y(0.045)); ctx.lineTo(sx + sw + 4, Y(0.045)); ctx.moveTo(sx - 4, Y(0.955)); ctx.lineTo(sx + sw + 4, Y(0.955)); ctx.stroke();
  ctx.fillStyle = "#f4f3ee";
  const stW = sw * 0.22;
  ctx.fillRect(X(0.5) - stW / 2, Y(0) - 2, stW, 4); ctx.fillRect(X(0.5) - stW / 2, Y(1) - 2, stW, 4);

  // poora raasta (dashed) + ab tak ka raasta (solid)
  const P = (p) => [X(p.x), Y(p.y)];
  ctx.setLineDash([5, 4]); ctx.strokeStyle = "rgba(255,255,255,0.55)"; ctx.lineWidth = Math.max(1.5, w / 80);
  ctx.beginPath(); ctx.moveTo(...P(g.release)); ctx.lineTo(...P(g.bounce)); ctx.lineTo(...P(g.impact)); ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = "#e0b24a"; ctx.lineWidth = Math.max(2.5, w / 38); ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(...P(g.release));
  if (ball.seg >= 2) ctx.lineTo(...P(g.bounce));
  ctx.lineTo(...P(ball)); ctx.stroke();

  // bounce marker
  if (ball.seg >= 2) { ctx.strokeStyle = "#ef4444"; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(...P(g.bounce), w * 0.055, 0, 7); ctx.stroke(); }
  // ball
  ctx.fillStyle = "#fff"; ctx.strokeStyle = "#b3261e"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(...P(ball), w * 0.045, 0, 7); ctx.fill(); ctx.stroke();

  // label
  ctx.fillStyle = "#fff"; ctx.textAlign = "center"; ctx.font = `800 ${Math.max(10, w * 0.095)}px sans-serif`;
  ctx.fillText(g.len.text.toUpperCase(), x + w / 2, y + h - w * 0.1);
  ctx.fillStyle = "#e0b24a"; ctx.font = `700 ${Math.max(9, w * 0.08)}px sans-serif`;
  ctx.fillText(g.line.text, x + w / 2, y + h - w * 0.015);
  ctx.restore();
  return h;
}
