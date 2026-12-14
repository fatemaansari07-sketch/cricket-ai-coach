import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const PHASES = [
  { key: "stance", label: "Stance", hint: "Batsman ready khada hai, shot shuru nahi hua" },
  { key: "impact", label: "Impact", hint: "Bat ball se mil raha hai" },
  { key: "followThrough", label: "Follow-through", hint: "Shot poora, bat upar finish" },
];
const BALL = [
  { key: "release", label: "1 Release", hint: "Jis frame mein ball pehli baar dikhe — slider se frame rokho, phir video par ball par TAP karo" },
  { key: "bounce", label: "2 Bounce", hint: "Jahan ball zameen par girti hai (tappa) — wahan TAP karo" },
  { key: "end", label: "3 Aage", hint: "Aakhri frame jahan ball dikhe (batsman/stumps ke paas) — wahan TAP karo" },
];

/** Full-screen helper: user fixes the exact stance / impact / follow-through frame (and optionally the ball path with 3 taps). */
export default function PhasePicker({ file, initial, allowBall = true, onConfirm, onSkip }) {
  const videoRef = useRef(null);
  const [url, setUrl] = useState(null);
  const [dur, setDur] = useState(0);
  const [active, setActive] = useState("stance");
  const [times, setTimes] = useState({ stance: null, impact: null, followThrough: null });
  const [ball, setBall] = useState({ release: null, bounce: null, end: null });
  const [now, setNow] = useState(0);
  const [, force] = useState(0);

  useEffect(() => { const u = URL.createObjectURL(file); setUrl(u); return () => URL.revokeObjectURL(u); }, [file]);

  const onMeta = () => {
    const d = videoRef.current?.duration || 0;
    setDur(d);
    const i = initial || {};
    const ok = [i.stanceSec, i.contactSec, i.followThroughSec].every((x) => typeof x === "number");
    const t = ok
      ? { stance: i.stanceSec, impact: i.contactSec, followThrough: i.followThroughSec }
      : { stance: d * 0.2, impact: d * 0.5, followThrough: d * 0.75 };
    setTimes(t);
    seek(t.stance);
  };

  const seek = (t) => {
    const v = videoRef.current; if (!v) return;
    v.pause();
    const c = Math.max(0, Math.min((v.duration || 0) - 0.001, t));
    v.currentTime = c; setNow(c);
  };
  const isBall = BALL.some((b) => b.key === active);
  const cur = isBall ? (ball[active]?.t ?? now) : (times[active] ?? now);
  const setActiveTime = (t) => {
    const c = Math.max(0, Math.min(dur, t));
    if (!isBall) setTimes((p) => ({ ...p, [active]: c }));
    seek(c);
  };
  const pick = (k) => {
    setActive(k);
    const b = BALL.find((x) => x.key === k);
    if (b) { if (ball[k]) seek(ball[k].t); }
    else if (times[k] != null) seek(times[k]);
  };

  // tap on the video -> normalized position of the VISIBLE video picture (object-fit: contain)
  const onTap = (e) => {
    if (!isBall) return;
    const v = videoRef.current; if (!v || !v.videoWidth) return;
    // Use the actual displayed video rectangle (not the outer player box).
    // This keeps taps accurate on Android when object-fit:contain adds bars.
    const r = v.getBoundingClientRect();
    const scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const dw = v.videoWidth * scale, dh = v.videoHeight * scale;
    const ox = r.left + (r.width - dw) / 2, oy = r.top + (r.height - dh) / 2;
    const x = (e.clientX - ox) / dw, y = (e.clientY - oy) / dh;
    if (x < 0 || x > 1 || y < 0 || y > 1) return;
    e.preventDefault?.();
    setBall((p) => ({ ...p, [active]: { x, y, t: v.currentTime } }));
  };
  const dotPos = (p) => {
    const v = videoRef.current; if (!v || !v.videoWidth) return null;
    const r = v.getBoundingClientRect(), host = v.parentElement.getBoundingClientRect();
    const scale = Math.min(r.width / v.videoWidth, r.height / v.videoHeight);
    const dw = v.videoWidth * scale, dh = v.videoHeight * scale;
    return { left: r.left - host.left + (r.width - dw) / 2 + p.x * dw, top: r.top - host.top + (r.height - dh) / 2 + p.y * dh };
  };

  const [busy, setBusy] = useState(false);
  const snap = async (t) => {
    const v = videoRef.current; if (!v) return null;
    await new Promise((resolve) => { const to = setTimeout(resolve, 5000); v.onseeked = () => { clearTimeout(to); resolve(); }; v.currentTime = Math.max(0, Math.min((v.duration || t) - 0.001, t)); });
    await new Promise((r) => setTimeout(r, 80));
    const c = document.createElement("canvas"); c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext("2d").drawImage(v, 0, 0, c.width, c.height);
    return { dataUrl: c.toDataURL("image/jpeg", 0.85), aspect: c.width / c.height };
  };
  const confirm = async () => {
    setBusy(true);
    let shots = null;
    try { shots = { stance: await snap(times.stance), impact: await snap(times.impact), followThrough: await snap(times.followThrough) }; } catch { shots = null; }
    onConfirm({ stanceSec: times.stance, contactSec: times.impact, followThroughSec: times.followThrough, ball: ballSet ? ball : null, shots });
  };

  const valid = times.stance != null && times.stance < times.impact && times.impact < times.followThrough;
  const ballSet = ball.release && ball.bounce && ball.end;
  const ballOk = !ballSet || (ball.release.t < ball.bounce.t && ball.bounce.t < ball.end.t);
  const anyBall = ball.release || ball.bounce || ball.end;
  const canGo = valid && ballOk && (!anyBall || ballSet);
  const hint = (PHASES.concat(BALL).find((p) => p.key === active) || {}).hint;
  const tabBtn = (p, val, isB) => (
    <button key={p.key} onClick={() => pick(p.key)}
      style={{ flex: 1, padding: "9px 2px", borderRadius: 10, border: active === p.key ? "2px solid " + (isB ? "#ef4444" : "#22c55e") : "1px solid #334", background: active === p.key ? (isB ? "#3a1313" : "#12301f") : "#111723", color: "#fff", fontSize: 12, fontWeight: 700 }}>
      {p.label}<br /><span style={{ fontWeight: 400, fontSize: 11, opacity: 0.8 }}>{val}</span>
    </button>
  );

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 2147483000, background: "#05070B", color: "#fff", overflowY: "auto", padding: 16 }}>
      <div style={{ maxWidth: 520, margin: "0 auto" }}>
        <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 4 }}>Exact frame chuno</div>
        <div style={{ fontSize: 13, opacity: 0.75, marginBottom: 12 }}>
          Har tab par jao, slider ya ◀ ▶ se sahi frame par roko. Phir "Confirm" dabao — angle isi frame se nikalenge.
        </div>
        <div style={{ position: "relative" }}>
          <video ref={videoRef} src={url || undefined} muted playsInline preload="auto" onLoadedMetadata={onMeta} onPointerUp={onTap}
            onSeeked={() => force((n) => n + 1)}
            onTimeUpdate={() => { const v = videoRef.current; if (v && !v.paused) setNow(v.currentTime); }}
            style={{ width: "100%", maxHeight: "48vh", background: "#000", borderRadius: 12, objectFit: "contain", display: "block", touchAction: "manipulation" }} />
          {allowBall && (() => {
            const a = ball.release && dotPos(ball.release), b = ball.bounce && dotPos(ball.bounce), c = ball.end && dotPos(ball.end);
            return a && b && c ? <svg aria-hidden="true" viewBox={`0 0 ${videoRef.current?.parentElement?.clientWidth || 520} ${videoRef.current?.parentElement?.clientHeight || 300}`} preserveAspectRatio="none" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", pointerEvents: "none", overflow: "visible" }}>
              <polyline points={`${a.left},${a.top} ${b.left},${b.top} ${c.left},${c.top}`} fill="none" stroke="#ef4444" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
            </svg> : null;
          })()}
          {allowBall && BALL.map((b) => { const p = ball[b.key]; const pos = p && dotPos(p); return pos ? (
            <div key={b.key} style={{ position: "absolute", left: pos.left - 8, top: pos.top - 8, width: 16, height: 16, borderRadius: 8, border: "2px solid #fff", background: "#ef4444", pointerEvents: "none", opacity: active === b.key ? 1 : 0.6 }} />
          ) : null; })}
        </div>
        <div style={{ display: "flex", gap: 6, margin: "12px 0 6px" }}>
          {PHASES.map((p) => tabBtn(p, times[p.key] != null ? times[p.key].toFixed(2) + "s" : "-", false))}
        </div>
        {allowBall && (
          <>
            <div style={{ fontSize: 12, opacity: 0.7, margin: "8px 0 4px" }}>Ball ki laal line (optional) — ball ke 3 point TAP karo:</div>
            <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
              {BALL.map((b) => tabBtn(b, ball[b.key] ? "✓ " + ball[b.key].t.toFixed(2) + "s" : "tap", true))}
            </div>
          </>
        )}
        <div style={{ fontSize: 12, opacity: 0.75, margin: "8px 0" }}>{hint}</div>
        <input type="range" min={0} max={dur || 1} step={0.01} value={cur} onChange={(e) => setActiveTime(parseFloat(e.target.value))} style={{ width: "100%" }} />
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          {[[-0.1, "◀◀"], [-0.033, "◀"], [0.033, "▶"], [0.1, "▶▶"]].map(([d, l]) => (
            <button key={l} onClick={() => setActiveTime(cur + d)} style={{ flex: 1, padding: 10, borderRadius: 10, background: "#1b2333", color: "#fff", border: "1px solid #334", fontSize: 16 }}>{l}</button>
          ))}
        </div>
        {!valid && <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>Order sahi rakho: Stance → Impact → Follow-through (time badhta hua).</div>}
        {anyBall && !ballSet && <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>Ball line ke liye teeno tap karo (Release, Bounce, Aage), warna teeno hata do ("Ball reset").</div>}
        {ballSet && !ballOk && <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>Ball ka order: Release → Bounce → Aage (time badhta hua).</div>}
        {anyBall && <button onClick={() => setBall({ release: null, bounce: null, end: null })} style={{ marginTop: 8, background: "transparent", color: "#9aa4b5", border: 0, fontSize: 12 }}>Ball reset</button>}
        <button disabled={!canGo || busy} onClick={confirm}
          style={{ width: "100%", marginTop: 14, padding: 14, borderRadius: 12, background: canGo ? "#22c55e" : "#334", color: "#05110a", fontWeight: 800, fontSize: 15, border: 0 }}>
          {busy ? "Photos le raha hai..." : "Confirm — is frame se analyze karo"}
        </button>
        <button onClick={onSkip} style={{ width: "100%", marginTop: 8, padding: 10, background: "transparent", color: "#9aa4b5", border: 0, fontSize: 13 }}>
          Auto rehne do
        </button>
      </div>
    </div>,
    document.body
  );
}
