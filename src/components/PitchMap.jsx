import { pitchGeometry } from "../lib/ballChoice";

/** Upar se pitch ka naksha: line + length ke hisaab se ball ka raasta. */
export default function PitchMap({ choice, handedness = "right", height = 190 }) {
  const g = pitchGeometry(choice, handedness);
  if (!g) return null;

  const W = 120, H = 230, sx = 22, sw = 76, top = 16, bot = 206;
  const X = (nx) => sx + nx * sw;
  const Y = (ny) => top + ny * (bot - top);
  const zones = [3, 6, 8.5].map((d) => Y(1 - d / 20.12));

  return (
    <svg viewBox={`0 0 ${W} ${H}`} height={height} style={{ display: "block" }} role="img" aria-label={`${g.len.text}, ${g.line.text}`}>
      <rect x="0" y="0" width={W} height={H} rx="10" fill="#07110c" />
      <rect x={sx} y={top} width={sw} height={bot - top} fill="#b99a62" />
      {zones.map((yy, i) => <line key={i} x1={sx} x2={sx + sw} y1={yy} y2={yy} stroke="rgba(0,0,0,.2)" />)}
      <line x1={sx - 4} x2={sx + sw + 4} y1={Y(0.045)} y2={Y(0.045)} stroke="#fff" strokeWidth="1.5" />
      <line x1={sx - 4} x2={sx + sw + 4} y1={Y(0.955)} y2={Y(0.955)} stroke="#fff" strokeWidth="1.5" />
      <rect x={X(0.5) - 8} y={Y(0) - 2} width="16" height="4" fill="#f4f3ee" />
      <rect x={X(0.5) - 8} y={Y(1) - 2} width="16" height="4" fill="#f4f3ee" />
      <polyline
        points={[g.release, g.bounce, g.impact].map((p) => `${X(p.x)},${Y(p.y)}`).join(" ")}
        fill="none" stroke="#e0b24a" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"
      />
      <circle cx={X(g.bounce.x)} cy={Y(g.bounce.y)} r="6" fill="none" stroke="#ef4444" strokeWidth="2.5" />
      <circle cx={X(g.impact.x)} cy={Y(g.impact.y)} r="4.5" fill="#fff" stroke="#b3261e" strokeWidth="2" />
      <text x={W / 2} y="9.5" textAnchor="middle" fontSize="7" fontWeight="700" fill="#9aa4b5">BOWLER</text>
      <text x={W / 2} y={H - 6} textAnchor="middle" fontSize="7" fontWeight="700" fill="#9aa4b5">BATTER</text>
    </svg>
  );
}
