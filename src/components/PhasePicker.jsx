import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const PHASES = [
  { key: "stance", label: "Stance", hint: "Batsman ready khada hai, shot shuru nahi hua" },
  { key: "impact", label: "Impact", hint: "Bat ball se mil raha hai" },
  { key: "followThrough", label: "Follow-through", hint: "Shot poora, bat upar finish" },
];

/** Full-screen helper: user fixes the exact stance / impact / follow-through frame by scrubbing the video. */
export default function PhasePicker({ file, initial, onConfirm, onSkip }) {
  const videoRef = useRef(null);
  const [url, setUrl] = useState(null);
  const [dur, setDur] = useState(0);
  const [active, setActive] = useState("stance");
  const [times, setTimes] = useState({ stance: null, impact: null, followThrough: null });
  const [now, setNow] = useState(0);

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
  const setActiveTime = (t) => { const c = Math.max(0, Math.min(dur, t)); setTimes((p) => ({ ...p, [active]: c })); seek(c); };
  const pick = (k) => { setActive(k); if (times[k] != null) seek(times[k]); };

  const valid = times.stance != null && times.stance < times.impact && times.impact < times.followThrough;
  const cur = times[active] ?? now;

  return createPortal(
    <div style={{ position: "fixed", inset: 0, zIndex: 2147483000, background: "#05070B", color: "#fff", overflowY: "auto", padding: 16 }}>
      <div style={{ maxWidth: 520, margin: "0 auto" }}>
        <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 4 }}>Exact frame chuno</div>
        <div style={{ fontSize: 13, opacity: 0.75, marginBottom: 12 }}>
          Har tab par jao, slider ya ◀ ▶ se sahi frame par roko. Phir "Confirm" dabao — angle isi frame se nikalenge.
        </div>
        <video ref={videoRef} src={url || undefined} muted playsInline preload="auto" onLoadedMetadata={onMeta}
          onTimeUpdate={() => { const v = videoRef.current; if (v && !v.paused) setNow(v.currentTime); }}
          style={{ width: "100%", maxHeight: "48vh", background: "#000", borderRadius: 12 }} />
        <div style={{ display: "flex", gap: 6, margin: "12px 0" }}>
          {PHASES.map((p) => (
            <button key={p.key} onClick={() => pick(p.key)}
              style={{ flex: 1, padding: "10px 4px", borderRadius: 10, border: active === p.key ? "2px solid #22c55e" : "1px solid #334", background: active === p.key ? "#12301f" : "#111723", color: "#fff", fontSize: 13, fontWeight: 700 }}>
              {p.label}<br /><span style={{ fontWeight: 400, fontSize: 11, opacity: 0.8 }}>{times[p.key] != null ? times[p.key].toFixed(2) + "s" : "-"}</span>
            </button>
          ))}
        </div>
        <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 8 }}>{PHASES.find((p) => p.key === active).hint}</div>
        <input type="range" min={0} max={dur || 1} step={0.01} value={cur} onChange={(e) => setActiveTime(parseFloat(e.target.value))} style={{ width: "100%" }} />
        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          {[[-0.1, "◀◀"], [-0.033, "◀"], [0.033, "▶"], [0.1, "▶▶"]].map(([d, l]) => (
            <button key={l} onClick={() => setActiveTime(cur + d)} style={{ flex: 1, padding: 10, borderRadius: 10, background: "#1b2333", color: "#fff", border: "1px solid #334", fontSize: 16 }}>{l}</button>
          ))}
        </div>
        {!valid && <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>Order sahi rakho: Stance → Impact → Follow-through (time badhta hua).</div>}
        <button disabled={!valid} onClick={() => onConfirm({ stanceSec: times.stance, contactSec: times.impact, followThroughSec: times.followThrough })}
          style={{ width: "100%", marginTop: 14, padding: 14, borderRadius: 12, background: valid ? "#22c55e" : "#334", color: "#05110a", fontWeight: 800, fontSize: 15, border: 0 }}>
          Confirm — is frame se analyze karo
        </button>
        <button onClick={onSkip} style={{ width: "100%", marginTop: 8, padding: 10, background: "transparent", color: "#9aa4b5", border: 0, fontSize: 13 }}>
          Auto rehne do
        </button>
      </div>
    </div>,
    document.body
  );
}
