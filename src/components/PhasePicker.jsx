
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

const PHASES = [
  { key: "stance", label: "Stance", hint: "Batsman ready khada hai, shot shuru nahi hua" },
  { key: "impact", label: "Impact", hint: "Bat ball se mil raha hai" },
  { key: "followThrough", label: "Follow-through", hint: "Shot poora, bat upar finish" },
];

const BALL = [
  { key: "release", label: "1 Release", hint: "Jis frame mein ball pehli baar dikhe, us jagah tap karo" },
  { key: "bounce", label: "2 Bounce", hint: "Jahan ball zameen par girti hai, wahan tap karo" },
  { key: "end", label: "3 Aage", hint: "Aakhri frame jahan ball dikhe, wahan tap karo" },
];

const EMPTY_BALL = {
  release: null,
  bounce: null,
  end: null,
};

export default function PhasePicker({
  file,
  initial,
  allowBall = true,
  onConfirm,
  onSkip,
}) {
  const videoRef = useRef(null);

  const [url, setUrl] = useState(null);
  const [dur, setDur] = useState(0);
  const [active, setActive] = useState("stance");

  const [times, setTimes] = useState({
    stance: null,
    impact: null,
    followThrough: null,
  });

  const [ball, setBall] = useState(EMPTY_BALL);
  const [now, setNow] = useState(0);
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

  const cur = isBall
    ? (ball[active]?.t ?? now)
    : (times[active] ?? now);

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

  const pick = (k) => {
    setActive(k);

    const b = BALL.find((x) => x.key === k);

    if (b) {
      if (ball[k]) seek(ball[k].t);
    } else if (times[k] != null) {
      seek(times[k]);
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
      t: v.currentTime,
    };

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

  const confirm = async () => {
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
      ball: ballSet ? ball : null,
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
      ball.bounce.t < ball.end.t
    );

  const selectedCount = [
    ball.release,
    ball.bounce,
    ball.end,
  ].filter(Boolean).length;

  const anyBall = selectedCount > 0;

  const canGo =
    valid &&
    ballOk &&
    (!anyBall || ballSet);

  const hint = (
    PHASES.concat(BALL).find((p) => p.key === active) || {}
  ).hint;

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
        overflowY: "auto",
        padding: 16,
      }}
    >
      <div style={{ maxWidth: 520, margin: "0 auto" }}>
        <div style={{ fontWeight: 800, fontSize: 18, marginBottom: 4 }}>
          Exact frame chuno
        </div>

        <div style={{ fontSize: 13, opacity: 0.75, marginBottom: 12 }}>
          Har tab par jao, slider ya ◀ ▶ se sahi frame par roko.
          Phir Confirm dabao.
        </div>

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
            onLoadedMetadata={onMeta}
            onSeeked={() => force((n) => n + 1)}
            onTimeUpdate={() => {
              const v = videoRef.current;

              if (v && !v.paused) {
                setNow(v.currentTime);
              }
            }}
            style={{
              width: "100%",
              maxHeight: "48vh",
              background: "#000",
              borderRadius: 12,
              objectFit: "contain",
              display: "block",
              pointerEvents: "none",
            }}
          />

          {allowBall && (() => {
            const a = ball.release && dotPos(ball.release);
            const b = ball.bounce && dotPos(ball.bounce);
            const c = ball.end && dotPos(ball.end);

            const points = [a, b, c].filter(Boolean);

            if (!points.length) return null;

            const width =
              videoRef.current?.parentElement?.clientWidth || 520;

            const height =
              videoRef.current?.parentElement?.clientHeight || 300;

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
                {points.length >= 2 && (
                  <polyline
                    points={points
                      .map((p) => `${p.left},${p.top}`)
                      .join(" ")}
                    fill="none"
                    stroke="#ef4444"
                    strokeWidth="4"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                )}

                {points.map((p, i) => (
                  <g key={i}>
                    <circle
                      cx={p.left}
                      cy={p.top}
                      r="10"
                      fill="#ef4444"
                    />

                    <circle
                      cx={p.left}
                      cy={p.top}
                      r="10"
                      fill="none"
                      stroke="#fff"
                      strokeWidth="2"
                    />

                    <text
                      x={p.left}
                      y={p.top + 4}
                      textAnchor="middle"
                      fontSize="10"
                      fontWeight="bold"
                      fill="#fff"
                    >
                      {i + 1}
                    </text>
                  </g>
                ))}
              </svg>
            );
          })()}
        </div>

        <div style={{ display: "flex", gap: 6, margin: "12px 0 6px" }}>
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

        {allowBall && (
          <>
            <div style={{ fontSize: 12, opacity: 0.7, margin: "8px 0 4px" }}>
              Ball ki laal line — 3 points tap karo:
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
            </div>
          </>
        )}

        <div style={{ fontSize: 12, opacity: 0.75, margin: "8px 0" }}>
          {hint}
        </div>

        <input
          type="range"
          min={0}
          max={dur || 1}
          step={0.01}
          value={cur}
          onChange={(e) => setActiveTime(parseFloat(e.target.value))}
          style={{ width: "100%" }}
        />

        <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
          {[[-0.1, "◀◀"], [-0.033, "◀"], [0.033, "▶"], [0.1, "▶▶"]].map(([d, l]) => (
            <button
              key={l}
              type="button"
              onClick={() => setActiveTime(cur + d)}
              style={{
                flex: 1,
                padding: 10,
                borderRadius: 10,
                background: "#1b2333",
                color: "#fff",
                border: "1px solid #334",
                fontSize: 16,
              }}
            >
              {l}
            </button>
          ))}
        </div>

        {!valid && (
          <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>
            Order sahi rakho: Stance → Impact → Follow-through (time badhta hua).
          </div>
        )}

        {anyBall && !ballSet && (
          <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>
            Ball line ke liye teeno points select karo, ya Ball reset karo.
          </div>
        )}

        {ballSet && !ballOk && (
          <div style={{ color: "#f87171", fontSize: 12, marginTop: 10 }}>
            Ball ka order sahi rakho: Release → Bounce → Aage (time badhta hua).
          </div>
        )}

        {anyBall && (
          <button
            type="button"
            onClick={() => setBall({ ...EMPTY_BALL })}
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

        <button
          type="button"
          disabled={!canGo || busy}
          onClick={confirm}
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
      </div>
    </div>,
    document.body
  );
}
