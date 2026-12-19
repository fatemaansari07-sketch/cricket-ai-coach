
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { buildManualBall } from "../lib/manualBall";
import { LINES, LENGTHS, isChoice } from "../lib/ballChoice";
import PitchMap from "./PitchMap";

const PHASES = [
  { key: "stance", label: "Stance", hint: "Batsman ready khada hai, shot shuru nahi hua" },
  { key: "impact", label: "Impact", hint: "Bat ball se mil raha hai" },
  { key: "followThrough", label: "Follow-through", hint: "Shot poora, bat upar finish" },
];

const BALL = [
  { key: "release", label: "1 Release", hint: "Jis frame mein ball pehli baar dikhe, us jagah tap karo" },
  { key: "bounce", label: "2 Bounce", hint: "Jahan ball zameen par girti hai, wahan tap karo" },
  { key: "end", label: "3 Bat tak", hint: "Jis frame mein ball bat se lag rahi hai (ya aakhri baar dikhe), wahan tap karo" },
  { key: "afterHit", label: "4 Bat ke baad", hint: "Bat se lagne ke baad ball jahan ja rahi hai, wahan tap karo (optional)" },
];

const EMPTY_BALL = {
  release: null,
  bounce: null,
  end: null,
  afterHit: null,
  mids: [],      // beech ke extra points (optional) — line ko asli ball par set karte hain
  six: false,
};

export default function PhasePicker({
  file,
  initial,
  allowBall = true,
  handedness = "right",
  onConfirm,
  onSkip,
}) {
  const videoRef = useRef(null);

  // Jo frame screen par dikh raha hai uska asli time (tap isi time par save hota hai),
  // taaki line aur ball video mein ek saath chalein.
  const frameT = useRef(null);
  const trackerEl = useRef(null);

  const startFrameTracker = () => {
    const v = videoRef.current;

    if (!v || trackerEl.current === v || !v.requestVideoFrameCallback) return;

    trackerEl.current = v;

    const cb = (_now, meta) => {
      frameT.current = meta.mediaTime;
      v.requestVideoFrameCallback(cb);
    };

    v.requestVideoFrameCallback(cb);
  };

  const [url, setUrl] = useState(null);
  const [dur, setDur] = useState(0);
  const [active, setActive] = useState("stance");

  // Flow: "phases" (stance/impact/follow-through) -> "ask" (ball track karna hai?) -> "ball"
  const [step, setStep] = useState("phases");

  // true ho to agla tap "beech ka extra point" banta hai (release/bounce/bat wale tap ki jagah)
  const [addMid, setAddMid] = useState(false);

  // Ball step ka seedha tareeka: user sirf LINE + LENGTH chunta hai (video par tap nahi).
  const [choice, setChoice] = useState({ line: null, length: null });
  // Advanced: ball par exact tap (optional, purana tareeka)
  const [advanced, setAdvanced] = useState(true);

  const [times, setTimes] = useState({
    stance: null,
    impact: null,
    followThrough: null,
  });

  const [ball, setBall] = useState(EMPTY_BALL);
  const [now, setNow] = useState(0);
  const [fineBase, setFineBase] = useState(0);
  const [, force] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!file) return;

    const u = URL.createObjectURL(file);
    setUrl(u);

    return () => URL.revokeObjectURL(u);
  }, [file]);

  const seek = (t) => {
    const v = videoRef.current;
    if (!v || !Number.isFinite(t)) return;

    v.pause();

    const c = Math.max(
      0,
      Math.min((v.duration || 0) - 0.001, t)
    );

    v.currentTime = c;
    setNow(c);
  };

  const onMeta = () => {
    const d = videoRef.current?.duration || 0;
    setDur(d);

    const i = initial || {};

    const ok = [
      i.stanceSec,
      i.contactSec,
      i.followThroughSec,
    ].every((x) => typeof x === "number");

    const t = ok
      ? {
          stance: i.stanceSec,
          impact: i.contactSec,
          followThrough: i.followThroughSec,
        }
      : {
          stance: d * 0.2,
          impact: d * 0.5,
          followThrough: d * 0.75,
        };

    setTimes(t);
    seek(t.stance);
  };

  const isBall = BALL.some((b) => b.key === active);

  // Ball tab par hamesha video ka asli time follow karo. Pehle tap kiye hue point ka time
  // use hota tha, isliye slider/◀▶ dabane par frame aage-peeche kood jaata tha.
  const cur = isBall ? now : (times[active] ?? now);

  const setActiveTime = (t) => {
    const c = Math.max(0, Math.min(dur, t));

    if (!isBall) {
      setTimes((p) => ({
        ...p,
        [active]: c,
      }));
    }

    seek(c);
  };

  // Bada slider / ◀ ▶: time set karo aur fine slider ka centre yahin le aao.
  const coarse = (t) => {
    const c = Math.max(0, Math.min(dur, t));
    setFineBase(c);
    setActiveTime(c);
  };

  const pick = (k) => {
    setActive(k);
    setAddMid(false);

    const b = BALL.find((x) => x.key === k);
    const target = b ? ball[k]?.t : times[k];

    if (target != null) {
      seek(target);
      setFineBase(target);
    } else {
      setFineBase(now);
    }
  };

  // Mobile aur desktop dono ke click/tap se ball point select karo.
  const onTap = (e) => {
    if (!isBall || !allowBall) return;

    const v = videoRef.current;

    if (!v || !v.videoWidth || !v.videoHeight) return;

    e.preventDefault();

    const r = v.getBoundingClientRect();

    const scale = Math.min(
      r.width / v.videoWidth,
      r.height / v.videoHeight
    );

    const dw = v.videoWidth * scale;
    const dh = v.videoHeight * scale;

    const ox = r.left + (r.width - dw) / 2;
    const oy = r.top + (r.height - dh) / 2;

    const x = (e.clientX - ox) / dw;
    const y = (e.clientY - oy) / dh;

    // Video ke actual area ke bahar tap ignore karo.
    if (x < 0 || x > 1 || y < 0 || y > 1) return;

    const point = {
      x: Math.max(0, Math.min(1, x)),
      y: Math.max(0, Math.min(1, y)),
      t:
        frameT.current != null &&
        Math.abs(frameT.current - v.currentTime) < 0.1
          ? frameT.current
          : v.currentTime,
    };

    if (addMid) {
      // Beech ka extra point: same frame par dobara tap kiya to purana badal do
      setBall((previous) => ({
        ...previous,
        mids: [...(previous.mids || []).filter((m) => Math.abs(m.t - point.t) > 0.015), point].sort((a, b) => a.t - b.t),
      }));
      return;
    }

    setBall((previous) => ({
      ...previous,
      [active]: point,
    }));
  };

  const dotPos = (p) => {
    const v = videoRef.current;

    if (!v || !v.videoWidth) return null;

    const r = v.getBoundingClientRect();
    const host = v.parentElement?.getBoundingClientRect();

    if (!host) return null;

    const scale = Math.min(
      r.width / v.videoWidth,
      r.height / v.videoHeight
    );

    const dw = v.videoWidth * scale;
    const dh = v.videoHeight * scale;

    return {
      left:
        r.left - host.left +
        (r.width - dw) / 2 +
        p.x * dw,

      top:
        r.top - host.top +
        (r.height - dh) / 2 +
        p.y * dh,
    };
  };

  const snap = async (t) => {
    const v = videoRef.current;

    if (!v) return null;

    await new Promise((resolve) => {
      const to = setTimeout(resolve, 5000);

      v.onseeked = () => {
        clearTimeout(to);
        resolve();
      };

      v.currentTime = Math.max(
        0,
        Math.min((v.duration || t) - 0.001, t)
      );
    });

    await new Promise((r) => setTimeout(r, 80));

    const c = document.createElement("canvas");

    c.width = v.videoWidth;
    c.height = v.videoHeight;

    const ctx = c.getContext("2d");

    if (!ctx || !c.width || !c.height) return null;

    ctx.drawImage(v, 0, 0, c.width, c.height);

    return {
      dataUrl: c.toDataURL("image/jpeg", 0.85),
      aspect: c.width / c.height,
    };
  };

  const confirm = async (skipBall = false) => {
    if (busy) return;

    setBusy(true);

    let shots = null;

    try {
      shots = {
        stance: await snap(times.stance),
        impact: await snap(times.impact),
        followThrough: await snap(times.followThrough),
      };
    } catch {
      shots = null;
    }

    onConfirm({
      stanceSec: times.stance,
      contactSec: times.impact,
      followThroughSec: times.followThrough,
      ball: !skipBall && ballSet ? ball : null,
      ballChoice: !skipBall && isChoice(choice) ? { line: choice.line, length: choice.length } : null,
      shots,
    });
  };

  const valid =
    times.stance != null &&
    times.impact != null &&
    times.followThrough != null &&
    times.stance < times.impact &&
    times.impact < times.followThrough;

  const ballSet = !!(
    ball.release &&
    ball.bounce &&
    ball.end
  );

  const ballOk =
    !ballSet ||
    (
      ball.release.t < ball.bounce.t &&
      ball.bounce.t < ball.end.t &&
      (!ball.afterHit || ball.end.t < ball.afterHit.t)
    );

  const selectedCount = [
    ball.release,
    ball.bounce,
    ball.end,
  ].filter(Boolean).length;

  const anyBall = selectedCount > 0 || !!ball.afterHit;

  const choiceOk = isChoice(choice);

  // chips mode: line + length dono chune hon; advanced mode: purane taps ke rules
  const canGo = advanced
    ? valid && ballOk && (!anyBall || ballSet)
    : valid && choiceOk;

  const hint = (
    PHASES.concat(BALL).find((p) => p.key === active) || {}
  ).hint;

  // OK dabane par: ball allowed ho to pooch lo, warna seedha confirm.
  const goNext = () => {
    if (!valid) return;
    if (!allowBall) {
      confirm(true);
      return;
    }
    setStep("ask");
  };

  const startBall = () => {
    setStep("ball");
    pick("release");
  };

  const backToPhases = () => {
    setStep("phases");
    pick("stance");
  };

  const tabBtn = (p, val, isB) => (
    <button
      key={p.key}
      type="button"
      onClick={() => pick(p.key)}
      style={{
        flex: 1,
        padding: "9px 2px",
        borderRadius: 10,
        border:
          active === p.key
            ? "2px solid " + (isB ? "#ef4444" : "#22c55e")
            : "1px solid #334",

        background:
          active === p.key
            ? (isB ? "#3a1313" : "#12301f")
            : "#111723",

        color: "#fff",
        fontSize: 12,
        fontWeight: 700,
        cursor: "pointer",
      }}
    >
      {p.label}
      <br />
      <span style={{ fontWeight: 400, fontSize: 11, opacity: 0.8 }}>
        {val}
      </span>
    </button>
  );

  return createPortal(
    <div
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 2147483000,
        background: "#05070B",
        color: "#fff",
        display: "flex",
        flexDirection: "column",
      }}
    >
      {/* Video hamesha upar fixed, scroll nahi hota */}
      <div style={{ flex: "none", padding: "10px 16px 8px", borderBottom: "1px solid #1b2333" }}>
       <div style={{ maxWidth: 520, margin: "0 auto" }}>
        <div
          onClick={onTap}
          style={{
            position: "relative",
            touchAction: "manipulation",
            userSelect: "none",
            WebkitUserSelect: "none",
            cursor: isBall ? "crosshair" : "default",
          }}
        >
          <video
            ref={videoRef}
            src={url || undefined}
            muted
            playsInline
            preload="auto"
            onLoadedMetadata={(e) => {
              onMeta(e);
              startFrameTracker();
            }}
            onSeeked={() => force((n) => n + 1)}
            onTimeUpdate={() => {
              const v = videoRef.current;

              if (v && !v.paused) {
                setNow(v.currentTime);
              }
            }}
            style={{
              width: "100%",
              maxHeight: "38vh",
              background: "#000",
              borderRadius: 12,
              objectFit: "contain",
              display: "block",
              pointerEvents: "none",
            }}
          />

          {allowBall && step === "ball" && advanced && (() => {
            const dots = BALL
              .map((b, i) => (ball[b.key] ? { key: b.key, n: i + 1, pos: dotPos(ball[b.key]) } : null))
              .filter((d) => d && d.pos);

            if (!dots.length) return null;

            const width =
              videoRef.current?.parentElement?.clientWidth || 520;

            const height =
              videoRef.current?.parentElement?.clientHeight || 300;

            // 3 points ho jaayein to final jaisa curved preview dikhao
            const manual =
              ball.release && ball.bounce && ball.end
                ? buildManualBall(ball.release, ball.bounce, ball.end, ball.afterHit, { six: ball.six, mids: ball.mids })
                : null;

            const toPath = (arr) =>
              arr
                .map((p, i) => {
                  const q = dotPos(p);
                  return q ? `${i ? "L" : "M"}${q.left},${q.top}` : "";
                })
                .join(" ");

            let prePath = null, postPath = null, polyPts = null;

            if (manual) {
              const cp = manual.trajectory.curvePoints;
              const hit = manual.trajectory.hitPoint;
              prePath = toPath(hit ? cp.filter((p) => p.t <= hit.t) : cp);
              postPath = hit ? toPath(cp.filter((p) => p.t >= hit.t)) : null;
            } else if (dots.length >= 2) {
              polyPts = dots.map((d) => `${d.pos.left},${d.pos.top}`).join(" ");
            }

            return (
              <svg
                aria-hidden="true"
                viewBox={`0 0 ${width} ${height}`}
                preserveAspectRatio="none"
                style={{
                  position: "absolute",
                  inset: 0,
                  width: "100%",
                  height: "100%",
                  pointerEvents: "none",
                  overflow: "visible",
                }}
              >
                {prePath && (
                  <path d={prePath} fill="none" stroke="#d4141c" strokeWidth="7"
                    strokeLinecap="round" strokeLinejoin="round" />
                )}

                {postPath && (
                  <path d={postPath} fill="none" stroke="#f59e0b" strokeWidth="7"
                    strokeLinecap="round" strokeLinejoin="round" />
                )}

                {polyPts && (
                  <polyline points={polyPts} fill="none" stroke="#d4141c" strokeWidth="7"
                    strokeLinecap="round" strokeLinejoin="round" />
                )}

                {dots.map((d) => (
                  <g key={d.key}>
                    <circle cx={d.pos.left} cy={d.pos.top} r="10"
                      fill={d.key === "afterHit" ? "#f59e0b" : "#ef4444"} />

                    <circle cx={d.pos.left} cy={d.pos.top} r="10"
                      fill="none" stroke="#fff" strokeWidth="2" />

                    <text x={d.pos.left} y={d.pos.top + 4} textAnchor="middle"
                      fontSize="10" fontWeight="bold" fill="#fff">
                      {d.n}
                    </text>
                  </g>
                ))}

                {(ball.mids || []).map((m, i) => {
                  const q = dotPos(m);
                  if (!q) return null;
                  return (
                    <g key={"mid" + i}>
                      <circle cx={q.left} cy={q.top} r="7" fill="#fff" stroke="#ef4444" strokeWidth="2.5" />
                      <text x={q.left} y={q.top + 3.5} textAnchor="middle" fontSize="10" fontWeight="bold" fill="#ef4444">+</text>
                    </g>
                  );
                })}
              </svg>
            );
          })()}
        </div>
       </div>
      </div>

      {/* Controls: sirf ye hissa scroll hota hai */}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: "12px 16px 24px" }}>
       <div style={{ maxWidth: 520, margin: "0 auto" }}>
        {step === "phases" && (
          <>
            <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 2 }}>
              Step 1: Shot ke 3 moments
            </div>

            <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 8 }}>
              Tab chuno, slider ya ◀ ▶ se sahi frame par roko. Teeno ho jaayein to OK dabao.
            </div>

            <div style={{ display: "flex", gap: 6, margin: "6px 0" }}>
              {PHASES.map((p) =>
                tabBtn(
                  p,
                  times[p.key] != null
                    ? times[p.key].toFixed(2) + "s"
                    : "-",
                  false
                )
              )}
            </div>
          </>
        )}

        {step === "ask" && (
          <div style={{ padding: "8px 0" }}>
            <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 4 }}>
              Ball ki line aur length dikhani hai?
            </div>

            <div style={{ fontSize: 13, opacity: 0.75, marginBottom: 14 }}>
              Ye optional hai. Haan par 2 tap me line + length chunoge aur pitch map banega, Skip par seedha analysis.
            </div>

            <button
              type="button"
              disabled={busy}
              onClick={startBall}
              style={{
                width: "100%",
                padding: 14,
                borderRadius: 12,
                background: "#22c55e",
                color: "#05110a",
                fontWeight: 800,
                fontSize: 15,
                border: 0,
              }}
            >
              Haan, line + length chuno
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => confirm(true)}
              style={{
                width: "100%",
                marginTop: 8,
                padding: 14,
                borderRadius: 12,
                background: "#1b2333",
                color: "#fff",
                fontWeight: 700,
                fontSize: 15,
                border: "1px solid #334",
              }}
            >
              {busy ? "Photos le raha hai..." : "Skip, seedha analyze karo"}
            </button>

            <button
              type="button"
              onClick={backToPhases}
              style={{ width: "100%", marginTop: 8, padding: 10, background: "transparent", color: "#9aa4b5", border: 0, fontSize: 13 }}
            >
              ← Peeche, frames badlo
            </button>
          </div>
        )}

        {allowBall && step === "ball" && !advanced && (
          <div>
            <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 2 }}>
              Step 2: Ball kahan padi?
            </div>

            <div style={{ fontSize: 12, opacity: 0.75, marginBottom: 10 }}>
              Bas 2 tap: line aur length chuno. Baaki app khud dikhayega.
            </div>

            <div style={{ fontSize: 12, fontWeight: 700, margin: "6px 0 6px", color: "#9aa4b5" }}>LINE</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {LINES.map((l) => {
                const on = choice.line === l.key;
                return (
                  <button
                    key={l.key}
                    type="button"
                    onClick={() => setChoice((c) => ({ ...c, line: l.key }))}
                    style={{
                      padding: "9px 12px",
                      borderRadius: 10,
                      border: "1.5px solid " + (on ? "#22c55e" : "#334"),
                      background: on ? "rgba(34,197,94,0.16)" : "#121a2a",
                      color: "#fff",
                      fontWeight: 700,
                      fontSize: 13,
                      textAlign: "left",
                    }}
                  >
                    {l.label}
                    {l.sub ? <div style={{ fontSize: 10, fontWeight: 500, opacity: 0.65 }}>{l.sub}</div> : null}
                  </button>
                );
              })}
            </div>

            <div style={{ fontSize: 12, fontWeight: 700, margin: "12px 0 6px", color: "#9aa4b5" }}>LENGTH</div>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {LENGTHS.map((l) => {
                const on = choice.length === l.key;
                return (
                  <button
                    key={l.key}
                    type="button"
                    onClick={() => setChoice((c) => ({ ...c, length: l.key }))}
                    style={{
                      padding: "9px 12px",
                      borderRadius: 10,
                      border: "1.5px solid " + (on ? "#22c55e" : "#334"),
                      background: on ? "rgba(34,197,94,0.16)" : "#121a2a",
                      color: "#fff",
                      fontWeight: 700,
                      fontSize: 13,
                      textAlign: "left",
                    }}
                  >
                    {l.label}
                    {l.sub ? <div style={{ fontSize: 10, fontWeight: 500, opacity: 0.65 }}>{l.sub}</div> : null}
                  </button>
                );
              })}
            </div>

            {choiceOk && (
              <div style={{ display: "flex", justifyContent: "center", marginTop: 12 }}>
                <PitchMap choice={choice} handedness={handedness} height={170} />
              </div>
            )}

            <button
              type="button"
              onClick={() => { setAdvanced(true); pick("release"); }}
              style={{ width: "100%", marginTop: 10, padding: 8, background: "transparent", color: "#6b7a90", border: 0, fontSize: 11, textDecoration: "underline" }}
            >
              Ball par tap karke exact track karna hai
            </button>
          </div>
        )}

        {allowBall && step === "ball" && advanced && (
          <>
            <div style={{ fontWeight: 800, fontSize: 17, marginBottom: 2 }}>
              Step 2: Ball track
            </div>
            
            <div style={{ fontSize: 12, opacity: 0.7, margin: "8px 0 4px" }}>
              Ball ki laal line — pehle 3 points tap karo, 4th (bat ke baad) optional:
            </div>

            <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
              {BALL.map((b) =>
                tabBtn(
                  b,
                  ball[b.key]
                    ? "✓ " + ball[b.key].t.toFixed(2) + "s"
                    : "tap",
                  true
                )
              )}
            </div>

            <div
              style={{
                fontSize: 12,
                color: selectedCount === 3 ? "#4ade80" : "#f87171",
                marginTop: 5,
                fontWeight: 700,
              }}
            >
              Selected points: {selectedCount}/3
              {ball.afterHit ? " + bat ke baad ✓" : ""}
            </div>

            <button
              type="button"
              onClick={() => setBall((previous) => ({ ...previous, six: !previous.six }))}
              style={{
                marginTop: 8,
                padding: "8px 12px",
                borderRadius: 10,
                border: "1px solid #334",
                background: ball.six ? "#f59e0b" : "#1b2333",
                color: ball.six ? "#111" : "#fff",
                fontWeight: 700,
                fontSize: 13,
              }}
            >
              {ball.six ? "🚀 Chhakka (six) — bat ke baad curve" : "➡️ Bat ke baad seedha (chhakka ho to dabao)"}
            </button>

            <div style={{ marginTop: 14, padding: 10, borderRadius: 12, background: "#0f1624", border: "1px solid #1b2333" }}>
              <div style={{ fontSize: 13, fontWeight: 800 }}>
                🎯 Line ball ke upar chahiye? Beech me points jodo
              </div>

              <div style={{ fontSize: 12, opacity: 0.75, margin: "4px 0 8px" }}>
                Slider se un frames par jao jahan ball release aur bounce ke beech (ya bounce aur bat ke beech) hawa me hai, aur ball par tap karo. Line har point se guzregi. 1-2 points bhi kaafi hain.
              </div>

              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={!ballSet}
                  onClick={() => setAddMid((v) => !v)}
                  style={{
                    padding: "9px 12px",
                    borderRadius: 10,
                    border: "1px solid " + (addMid ? "#ef4444" : "#334"),
                    background: addMid ? "#ef4444" : "#1b2333",
                    color: "#fff",
                    fontWeight: 800,
                    fontSize: 13,
                    opacity: ballSet ? 1 : 0.45,
                  }}
                >
                  {addMid ? "✋ Ab ball par tap karo (band karne ke liye dabao)" : "＋ Beech ka point jodo"}
                </button>

                {(ball.mids || []).length > 0 && (
                  <button
                    type="button"
                    onClick={() => setBall((previous) => ({ ...previous, mids: (previous.mids || []).slice(0, -1) }))}
                    style={{ padding: "9px 12px", borderRadius: 10, border: "1px solid #334", background: "transparent", color: "#9aa4b5", fontSize: 13 }}
                  >
                    ↩ Last point hatao
                  </button>
                )}
              </div>

              <div style={{ fontSize: 12, marginTop: 8, fontWeight: 700, color: (ball.mids || []).length ? "#4ade80" : "#9aa4b5" }}>
                {ballSet ? `Beech ke points: ${(ball.mids || []).length}` : "Pehle 3 points tap karo, phir yahan se beech ke points jodo."}
              </div>
            </div>

            <button
              type="button"
              onClick={() => setAdvanced(false)}
              style={{ width: "100%", marginTop: 10, padding: 8, background: "transparent", color: "#6b7a90", border: 0, fontSize: 11, textDecoration: "underline" }}
            >
              Tap nahi karna — sirf line/length chunna hai
            </button>
          </>
        )}

        {(step === "phases" || (step === "ball" && advanced)) && (
         <>
        <div style={{ fontSize: 12, opacity: 0.75, margin: "8px 0" }}>
          {step === "ball" && addMid
            ? "Beech ka point: frame aise roko jahan ball saaf dikhe, phir ball ke bilkul upar tap karo."
            : hint}
        </div>

        <div style={{ fontSize: 12, opacity: 0.8, margin: "4px 0", display: "flex", justifyContent: "space-between" }}>
          <span>Bada slider — poori video</span>
          <span style={{ fontWeight: 700 }}>{cur.toFixed(2)}s</span>
        </div>

        <input
          type="range"
          min={0}
          max={dur || 1}
          step={0.01}
          value={cur}
          onChange={(e) => coarse(parseFloat(e.target.value))}
          style={{ width: "100%" }}
        />

        {[
          { title: "Piche", items: [[-0.1, "◀◀ Tez"], [-0.033, "◀ Slow"], [-0.01, "◀ Ultra slow"]] },
          { title: "Aage", items: [[0.1, "Tez ▶▶"], [0.033, "Slow ▶"], [0.01, "Ultra slow ▶"]] },
        ].map((row) => (
          <div key={row.title} style={{ marginTop: 8 }}>
            <div style={{ fontSize: 12, opacity: 0.8, marginBottom: 4 }}>{row.title}</div>

            <div style={{ display: "flex", gap: 8 }}>
              {row.items.map(([d, l]) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => coarse(cur + d)}
                  style={{
                    flex: 1,
                    padding: "10px 4px",
                    borderRadius: 10,
                    background: "#1b2333",
                    color: "#fff",
                    border: Math.abs(d) < 0.02 ? "1px solid #f59e0b" : "1px solid #334",
                    fontSize: 13,
                    fontWeight: 600,
                  }}
                >
                  {l}
                </button>
              ))}
            </div>
          </div>
        ))}

        <div style={{ fontSize: 12, opacity: 0.8, margin: "12px 0 4px" }}>
          Fine slider — bahut chhota (±0.5 second)
        </div>

        <input
          type="range"
          min={-0.5}
          max={0.5}
          step={0.005}
          value={Math.max(-0.5, Math.min(0.5, cur - fineBase))}
          onChange={(e) => setActiveTime(fineBase + parseFloat(e.target.value))}
          style={{ width: "100%" }}
        />
         </>
        )}

        {step === "phases" && !valid && (
          <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>
            Order sahi rakho: Stance → Impact → Follow-through (time badhta hua).
          </div>
        )}

        {step === "ball" && anyBall && !ballSet && (
          <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>
            Ball line ke liye teeno points select karo, ya Ball reset karo.
          </div>
        )}

        {step === "ball" && ballSet && !ballOk && (
          <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>
            Ball ka order sahi rakho: Release → Bounce → Bat tak → Bat ke baad (time badhta hua).
          </div>
        )}

        {step === "ball" && anyBall && (
          <button
            type="button"
            onClick={() => { setBall({ ...EMPTY_BALL, mids: [] }); setAddMid(false); }}
            style={{
              marginTop: 8,
              background: "transparent",
              color: "#9aa4b5",
              border: 0,
              fontSize: 12,
            }}
          >
            Ball reset
          </button>
        )}

        {step === "phases" && (
          <>
            <button
              type="button"
              disabled={!valid || busy}
              onClick={goNext}
              style={{
                width: "100%",
                marginTop: 14,
                padding: 14,
                borderRadius: 12,
                background: valid ? "#22c55e" : "#334",
                color: "#05110a",
                fontWeight: 800,
                fontSize: 15,
                border: 0,
                cursor: valid && !busy ? "pointer" : "not-allowed",
              }}
            >
              {busy ? "Photos le raha hai..." : allowBall ? "OK, aage" : "Confirm — is frame se analyze karo"}
            </button>

            <button
              type="button"
              onClick={onSkip}
              style={{
                width: "100%",
                marginTop: 8,
                padding: 10,
                background: "transparent",
                color: "#9aa4b5",
                border: 0,
                fontSize: 13,
              }}
            >
              Auto rehne do
            </button>
          </>
        )}

        {step === "ball" && (
          <>
            <button
              type="button"
              disabled={!canGo || busy}
              onClick={() => confirm(false)}
              style={{
                width: "100%",
                marginTop: 14,
                padding: 14,
                borderRadius: 12,
                background: canGo ? "#22c55e" : "#334",
                color: "#05110a",
                fontWeight: 800,
                fontSize: 15,
                border: 0,
                cursor: canGo && !busy ? "pointer" : "not-allowed",
              }}
            >
              {busy ? "Photos le raha hai..." : "Confirm — is frame se analyze karo"}
            </button>

            <button
              type="button"
              onClick={() => setStep("ask")}
              style={{
                width: "100%",
                marginTop: 8,
                padding: 10,
                background: "transparent",
                color: "#9aa4b5",
                border: 0,
                fontSize: 13,
              }}
            >
              ← Peeche
            </button>
          </>
        )}
       </div>
      </div>
    </div>,
    document.body
  );
}
