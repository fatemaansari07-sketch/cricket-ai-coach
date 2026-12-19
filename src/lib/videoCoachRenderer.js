import { isChoice, drawPitchMapCanvas, pitchGeometry, ballAtTime } from "./ballChoice";
import { buildManualBall } from "./manualBall";

// Sirf line + length chuni ho tab bhi video par laal line dikhane ke liye ANDAZE ka raasta banao.
// Anchor: impact ke frame par batter ke haath (wrists). Baaki raasta line/length se banta hai.
// Ye asli ball track nahi hai — impact ke paas theek baithta hai, door ka hissa andaza hai.
function estimateTrajectoryFromChoice(frames, choice, handedness, impactT) {
  const g = pitchGeometry(choice, handedness);
  if (!g || typeof impactT !== "number" || !frames?.length) return null;
  const f = frames.reduce((a, b) => (Math.abs(b.t - impactT) < Math.abs(a.t - impactT) ? b : a), frames[0]);
  const w1 = f?.landmarks?.[15], w2 = f?.landmarks?.[16];
  if (!w1 || !w2) return null;
  const end = { x: (w1.x + w2.x) / 2, y: (w1.y + w2.y) / 2 };
  const sign = handedness === "left" ? 1 : -1;
  const side = (g.line.off || 0) * sign;          // line ke hisaab se thoda side me
  const rel = { x: Math.min(0.97, Math.max(0.03, end.x + side * 0.5)), y: Math.max(0.04, end.y - 0.5) };
  const r = (g.bounce.y - g.release.y) / Math.max(0.01, g.impact.y - g.release.y);
  const lerp = (a, b, u) => ({ x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u });
  const b0 = lerp(rel, end, Math.min(0.97, Math.max(0.1, r)));
  const at = ballAtTime(choice, handedness, impactT, impactT);
  const T = { rel: at.releaseT, bou: at.bounceT, end: impactT };
  const built = buildManualBall({ ...rel, t: T.rel }, { ...b0, t: T.bou }, { ...end, t: T.end }, null, {});
  return built ? { points: built.points, trajectory: built.trajectory, estimated: true } : null;
}
import { LM } from "./poseEstimation";
import { buildBallTrajectory, drawBallTrajectory } from "./ballTracking";
import { estimatePitchLane, drawPitchLane } from "./pitchGeometry";
import { computeVideoFrameEvaluation, IDEAL_RANGES, STANCE_RANGES, FOLLOW_THROUGH_RANGES } from "../data/biomechanics";

const BONES=[[11,12],[11,13],[13,15],[12,14],[14,16],[11,23],[12,24],[23,25],[24,26],[25,27],[26,28],[23,24],[0,11],[0,12]];
const point=(l,i,w,h)=>l?.[i]?{x:l[i].x*w,y:l[i].y*h}:null;
function drawSkeleton(ctx,l,ev,handedness,w,h){if(!l)return;const front=handedness==='left'?[12,14,16,24,26,28]:[11,13,15,23,25,27];const groups=[['headTiltDeg',[0,11,12]],['frontElbowDeg',[front[0],front[1],front[2]]],['frontKneeDeg',[front[3],front[4],front[5]]]];ctx.save();ctx.lineCap='round';for(const[a,b]of BONES){const A=point(l,a,w,h),B=point(l,b,w,h);if(!A||!B)continue;ctx.strokeStyle='rgba(148,163,184,.48)';ctx.lineWidth=Math.max(2,w/350);ctx.beginPath();ctx.moveTo(A.x,A.y);ctx.lineTo(B.x,B.y);ctx.stroke();}for(const[k,ids]of groups){const A=point(l,ids[0],w,h),B=point(l,ids[1],w,h),D=point(l,ids[2],w,h);if(!A||!B||!D)continue;
  // No verdict for this joint this frame (either no evaluation is running
  // right now — transitional movement between key phases — or this
  // phase's rules don't judge this particular joint) -> neutral gray,
  // not a default green. A frame we never judged is not "correct".
  const hasVerdict = ev && k in (ev.jointStatus || {});
  const ok = hasVerdict ? ev.jointStatus[k] !== false : null;
  const color = ok === null ? 'rgba(148,163,184,.75)' : ok ? '#10B981' : '#EF4444';
  ctx.strokeStyle=color;ctx.lineWidth=Math.max(3,w/200);ctx.beginPath();ctx.moveTo(A.x,A.y);ctx.lineTo(B.x,B.y);ctx.lineTo(D.x,D.y);ctx.stroke();ctx.fillStyle=color;ctx.beginPath();ctx.arc(B.x,B.y,Math.max(4,w/115),0,Math.PI*2);ctx.fill();
  if(hasVerdict){const d=ev.jointDetail?.[k];if(d){const text=ok?`✓ ${d.value}°`:`✗ ${d.value}° (need ${d.min}-${d.max})`;ctx.font=`900 ${Math.max(11,w/58)}px sans-serif`;const tw=ctx.measureText(text).width;ctx.fillStyle='rgba(3,7,18,.86)';ctx.fillRect(B.x+8,B.y-20,tw+10,22);ctx.fillStyle=color;ctx.fillText(text,B.x+13,B.y-4);}}
}ctx.restore();}
function drawStatus(ctx,ev,phase,w,h){
  ctx.save();
  if(ev){
    // Only ever shown during a phase we actually judged (stance/impact/
    // follow-through) — see the phase gating in renderAnnotatedVideo.
    // Showing a pass/fail verdict on every frame of a continuous swing
    // used to flag totally normal mid-swing transitions as "GALAT" just
    // because they don't match the AT-IMPACT ideal angles.
    const bad=Object.values(ev.jointStatus||{}).some(v=>v===false);
    const text=bad?`✗ GALAT — ${ev.message||'Form check karo'}`:`✓ SAHI — ${ev.message||'Position theek hai'}`;
    ctx.font=`900 ${Math.max(12,w/44)}px sans-serif`;const tw=Math.min(w-40,ctx.measureText(text).width);const x=(w-tw-28)/2,y=h-52;
    ctx.fillStyle=bad?'rgba(239,68,68,.92)':'rgba(16,185,129,.92)';ctx.beginPath();ctx.roundRect?ctx.roundRect(x,y,tw+28,34,9):ctx.rect(x,y,tw+28,34);ctx.fill();ctx.fillStyle='#fff';ctx.fillText(text,x+14,y+23);
  }
  ctx.fillStyle='rgba(3,7,18,.82)';ctx.fillRect(12,Math.max(34,w/14)+8,170,24);ctx.fillStyle='#fff';ctx.font=`800 ${Math.max(10,w/70)}px sans-serif`;ctx.fillText(phase,20,Math.max(34,w/14)+25);
  ctx.restore();
}
function phaseAt(t,p){if(!p)return'MOVEMENT';if(t<=p.stanceSec)return'STANCE';if(t<=p.triggerSec)return'TRIGGER';if(t<=p.backswingSec)return'BACKSWING';if(t<=p.impactSec)return'IMPACT';return'FOLLOW-THROUGH';}

// A verdict (red/green + SAHI/GALAT card) only makes sense at the phases
// we actually have a rule set for — trying to judge mid-swing transition
// frames (TRIGGER/BACKSWING) against any fixed ideal is comparing the
// wrong moment to the wrong rule, which is what caused nonsense-looking
// flicker through the whole clip before.
function rulesForPhase(phase, category) {
  if (phase === "STANCE") return STANCE_RANGES[category];
  if (phase === "IMPACT") return IDEAL_RANGES[category];
  if (phase === "FOLLOW-THROUGH") return FOLLOW_THROUGH_RANGES[category];
  return null;
}

/* ───────────────────────── Share-ready 2-part video ─────────────────────────
   Part 1: user ki ORIGINAL video + skeleton (real-time, normal speed)
   Part 2: wahi video SLOW MOTION me + ball trajectory (sirf tab jab ball track hui ho)
   Intro / outro / watermark me app ka logo. Output download + share ke liye ready. */

const SLOW_RATE = 0.3;      // slow-motion speed (0.3x)
const INTRO_SEC = 1.2, SWITCH_SEC = 1.0, OUTRO_SEC = 1.8;
const LOGO_SRC = "/icon-192.png";
const GREEN = "#10B981", GOLD = "#F59E0B";

const loadLogo = () => new Promise((res) => {
  const img = new Image();
  img.onload = () => res(img);
  img.onerror = () => res(null);
  img.src = LOGO_SRC;
});

function roundedClip(ctx, x, y, s, r) {
  ctx.beginPath();
  if (ctx.roundRect) ctx.roundRect(x, y, s, s, r); else ctx.rect(x, y, s, s);
}
function drawLogo(ctx, logo, x, y, s) {
  ctx.save();
  roundedClip(ctx, x, y, s, s * 0.22); ctx.clip();
  if (logo && logo.complete && logo.naturalWidth) ctx.drawImage(logo, x, y, s, s);
  else { ctx.fillStyle = GREEN; ctx.fillRect(x, y, s, s); }
  ctx.restore();
}
function drawWatermark(ctx, logo, brand, w, h) {
  const s = Math.max(26, w / 20);
  ctx.save();
  ctx.globalAlpha = 0.92;
  ctx.font = `900 ${Math.max(11, w / 50)}px sans-serif`;
  const tw = ctx.measureText(brand).width;
  const padX = 8, boxW = s + tw + padX * 3, boxH = s + 12, x = w - boxW - 12, y = 12;
  ctx.fillStyle = "rgba(3,7,18,.72)";
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, boxW, boxH, 12) : ctx.rect(x, y, boxW, boxH); ctx.fill();
  drawLogo(ctx, logo, x + padX, y + 6, s);
  ctx.fillStyle = "#fff"; ctx.fillText(brand, x + padX * 2 + s, y + boxH / 2 + w / 130);
  ctx.restore();
}
export function drawBrandBar(ctx, logo, brand, w) {
  const bh = Math.max(34, w / 14), s = bh * 0.74;
  ctx.save();
  const g = ctx.createLinearGradient(0, 0, 0, bh * 1.5);
  g.addColorStop(0, "rgba(3,7,18,.88)"); g.addColorStop(1, "rgba(3,7,18,0)");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, bh * 1.5);
  ctx.font = `900 ${Math.round(bh * 0.46)}px sans-serif`;
  const tw = ctx.measureText(brand).width, total = s + 10 + tw, x = (w - total) / 2, y = (bh - s) / 2;
  drawLogo(ctx, logo, x, y, s);
  ctx.fillStyle = "#fff"; ctx.textBaseline = "middle"; ctx.fillText(brand, x + s + 10, bh / 2);
  ctx.restore();
}
function drawVignette(ctx, w, h, strength = 0.45) {
  const g = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.35, w / 2, h / 2, Math.max(w, h) * 0.75);
  g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(1, `rgba(0,0,0,${strength})`);
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
}
function drawTag(ctx, text, color, w, h) {
  ctx.save();
  ctx.font = `900 ${Math.max(11, w / 48)}px sans-serif`;
  const tw = ctx.measureText(text).width, x = 12, y = Math.max(34, w / 14) + 8;
  ctx.fillStyle = "rgba(3,7,18,.82)";
  ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x, y, tw + 26, 28, 8) : ctx.rect(x, y, tw + 26, 28); ctx.fill();
  ctx.fillStyle = color; ctx.beginPath(); ctx.arc(x + 12, y + 14, 4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#fff"; ctx.fillText(text, x + 22, y + 19);
  ctx.restore();
}
// Full-screen branded card (intro / switch / outro). `p` = 0..1 progress for fade in/out.
function drawCard(ctx, w, h, p, { logo, title, sub, accent = GREEN, big = false }) {
  const a = Math.min(1, p / 0.18, (1 - p) / 0.18);
  const g = ctx.createLinearGradient(0, 0, 0, h);
  g.addColorStop(0, "#0B0F17"); g.addColorStop(1, "#05080D");
  ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  ctx.save(); ctx.globalAlpha = Math.max(0, a);
  const s = Math.min(w, h) * (big ? 0.26 : 0.18), cx = w / 2, cy = h / 2 - s * 0.35;
  const glow = ctx.createRadialGradient(cx, cy + s / 2, 0, cx, cy + s / 2, s * 1.4);
  glow.addColorStop(0, accent + "55"); glow.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);
  const pop = 0.92 + 0.08 * Math.min(1, p / 0.3);
  ctx.translate(cx, cy + s / 2); ctx.scale(pop, pop); ctx.translate(-cx, -(cy + s / 2));
  drawLogo(ctx, logo, cx - s / 2, cy, s);
  ctx.textAlign = "center";
  ctx.fillStyle = "#fff"; ctx.font = `900 ${Math.max(18, w / 20)}px sans-serif`;
  ctx.fillText(title, cx, cy + s + w / 11);
  if (sub) { ctx.fillStyle = accent; ctx.font = `800 ${Math.max(12, w / 38)}px sans-serif`; ctx.fillText(sub, cx, cy + s + w / 11 + w / 17); }
  ctx.restore();
}

const clamp01 = (x) => Math.max(0, Math.min(1, x));
const sleepFrame = () => new Promise((r) => requestAnimationFrame(r));

// Time-based card: runs for `sec`, calling drawFn(p) each animation frame.
async function playCard(sec, drawFn) {
  const t0 = performance.now();
  for (;;) {
    const p = clamp01((performance.now() - t0) / (sec * 1000));
    drawFn(p);
    if (p >= 1) break;
    await sleepFrame();
  }
}

function seekTo(video, t) {
  return new Promise((resolve) => {
    const done = () => { video.removeEventListener("seeked", done); resolve(); };
    video.addEventListener("seeked", done);
    video.currentTime = Math.max(0, Math.min(t, Math.max(0, video.duration - 0.05)));
    setTimeout(done, 1500); // safety: some browsers skip 'seeked' if already there
  });
}

// Plays the <video> from `start` until `end` (or natural end) at `rate`, calling draw(currentTime) every frame.
async function playSegment(video, { start = 0, end = Infinity, rate = 1, draw }) {
  video.pause();
  await seekTo(video, start);
  video.playbackRate = rate;
  try { await video.play(); } catch { return; }
  let frameT = null;
  const onFrame = (_n, meta) => { frameT = meta?.mediaTime ?? null; if (!video.paused && !video.ended) video.requestVideoFrameCallback(onFrame); };
  if (video.requestVideoFrameCallback) video.requestVideoFrameCallback(onFrame);
  await new Promise((resolve) => {
    const tick = () => {
      draw(frameT != null && Math.abs(frameT - video.currentTime) < 0.25 ? frameT : video.currentTime);
      if (video.ended || video.currentTime >= end - 0.02 || video.paused) { resolve(); return; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  video.pause();
}

/**
 * Returns { url, blob, mime, ext, hasSlowMo } or null (unsupported browser).
 * onProgress(msg) optional — UI ko status dikhane ke liye.
 */
export async function renderAnnotatedVideo(file, frames, { brand = "Cricket AI Coach", ballTrack = null, category = "batting", handedness = "right", phaseDetection = null, ballChoice = null, onProgress = () => {} } = {}) {
  if (!file || !frames?.length || typeof MediaRecorder === "undefined") return null;

  // mp4 pehle (WhatsApp/iPhone gallery me chalta hai), warna webm
  const mime = ["video/mp4;codecs=avc1.42E01E", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"].find((x) => MediaRecorder.isTypeSupported(x));
  if (!mime) return null;
  const ext = mime.startsWith("video/mp4") ? "mp4" : "webm";

  const logo = await loadLogo();
  const video = document.createElement("video");
  video.muted = true; video.playsInline = true; video.preload = "auto";
  const url = URL.createObjectURL(file); video.src = url;
  await new Promise((res, rej) => { video.onloadedmetadata = res; video.onerror = () => rej(new Error("Video render load failed")); });

  const w = Math.min(960, video.videoWidth || 720) & ~1;
  const h = Math.round(w * ((video.videoHeight || 405) / (video.videoWidth || 720))) & ~1;
  const canvas = document.createElement("canvas"); canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d");

  let trail = ballTrack?.points?.length ? ballTrack.points : [];
  let trajectory = ballTrack?.trajectory || buildBallTrajectory(trail);
  let hasSlowMo = trail.length >= 4 && (trajectory?.curvePoints?.length || 0) > 3;
  if (!hasSlowMo && isChoice(ballChoice)) {
    const est = estimateTrajectoryFromChoice(frames, ballChoice, handedness, phaseDetection?.impactSec);
    if (est) { trail = est.points; trajectory = est.trajectory; hasSlowMo = true; }
  }
  const lane = hasSlowMo ? estimatePitchLane(trajectory, frames) : null;

  // slow-mo window: ball ke aas-paas (poori clip lambi na ho)
  const ts = (trajectory?.points || []).map((p) => p.t).filter((t) => typeof t === "number");
  let slowStart = ts.length ? Math.max(0, Math.min(...ts) - 0.6) : 0;
  let slowEnd = ts.length ? Math.min(video.duration, Math.max(...ts) + 1.0) : video.duration;

  // Sirf line + length chuni ho: impact ke aas-paas slow-mo + pitch map (PiP)
  const impactT = phaseDetection?.impactSec;
  const hasChoice = isChoice(ballChoice) && typeof impactT === "number";
  if (hasChoice && !hasSlowMo) {
    slowStart = Math.max(0, impactT - 1.1);
    slowEnd = Math.min(video.duration, impactT + 0.9);
  }

  const stream = canvas.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 5_000_000 });
  const chunks = []; rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  const done = new Promise((resolve) => (rec.onstop = () => resolve(new Blob(chunks, { type: mime }))));
  rec.start(250);

  const nearestFrame = (t) => frames.reduce((b, x) => (!b || Math.abs(x.t - t) < Math.abs(b.t - t) ? x : b), null);

  try {
    // ── Intro ──
    onProgress("Intro bana raha hoon...");
    await playCard(INTRO_SEC, (p) => drawCard(ctx, w, h, p, { logo, title: brand, sub: "AI SHOT ANALYSIS", big: true }));

    // ── Part 1: original + skeleton ──
    onProgress("Part 1: skeleton video record ho raha hai (video ke barabar time lagega)...");
    await playSegment(video, {
      start: 0, rate: 1,
      draw: (t) => {
        ctx.drawImage(video, 0, 0, w, h);
        const f = nearestFrame(t);
        const phase = phaseAt(t, phaseDetection);
        const rules = rulesForPhase(phase, category);
        const ev = rules ? computeVideoFrameEvaluation(f?.landmarks, category, handedness, rules) : null;
        drawSkeleton(ctx, f?.landmarks, ev, handedness, w, h);
        drawStatus(ctx, ev, phase, w, h);
        drawBrandBar(ctx, logo, brand, w);
      },
    });

    // ── Part 2: slow-mo + ball trajectory ──
    if (hasSlowMo || hasChoice) {
      onProgress("Part 2: slow-motion replay...");
      await playCard(SWITCH_SEC, (p) => drawCard(ctx, w, h, p, { logo, title: "SLOW MOTION REPLAY", sub: hasSlowMo ? "BALL TRAJECTORY • TAPPA" : "LINE • LENGTH • IMPACT", accent: GOLD }));
      await playSegment(video, {
        start: slowStart, end: slowEnd, rate: SLOW_RATE,
        draw: (t) => {
          ctx.drawImage(video, 0, 0, w, h);
          drawVignette(ctx, w, h);
          if (hasSlowMo) {
            drawPitchLane(ctx, lane, w, h);
            drawBallTrajectory(ctx, trajectory, w, h, t);
          }
          if (hasChoice) {
            const pw = Math.max(120, Math.round(w * 0.24));
            drawPitchMapCanvas(ctx, 12, Math.round(h - pw * 1.95 - 12), pw, ballChoice, handedness, t, impactT);
          }
          drawTag(ctx, `SLOW MOTION ${SLOW_RATE}x`, GOLD, w, h);
          drawBrandBar(ctx, logo, brand, w);
        },
      });
    }

    // ── Outro ──
    onProgress("Final touch...");
    await playCard(OUTRO_SEC, (p) => drawCard(ctx, w, h, p, { logo, title: brand, sub: "Apni batting ka AI coach • Try karo", big: true }));
  } finally {
    await sleepFrame();
    if (rec.state !== "inactive") rec.stop();
  }

  const blob = await done;
  URL.revokeObjectURL(url);
  return { url: URL.createObjectURL(blob), blob, mime: blob.type || mime, ext, hasSlowMo: hasSlowMo || hasChoice };
}
