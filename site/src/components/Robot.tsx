/** An original mascot. Its eyes follow the pointer (scripts/stage.ts) and its mouth moves while it answers. */
export default function Robot({ talking = false }: { talking?: boolean }) {
  return (
    <svg className={`robot${talking ? " talking" : ""}`} data-robot viewBox="0 0 240 240" aria-hidden="true">
      <defs>
        <linearGradient id="shell" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.6" stopColor="#eceef6" />
          <stop offset="1" stopColor="#c3c9dd" />
        </linearGradient>
        <linearGradient id="glass" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a2d46" />
          <stop offset="1" stopColor="#0e1020" />
        </linearGradient>
        <radialGradient id="lamp" cx="0.35" cy="0.3" r="0.8">
          <stop offset="0" stopColor="#ffd9a8" />
          <stop offset="1" stopColor="#ff7a45" />
        </radialGradient>
      </defs>
      <ellipse className="shadow" cx="120" cy="231" rx="62" ry="6" />
      <path d="M78 228c0-22 16-32 42-32s42 10 42 32z" fill="url(#shell)" />
      <circle cx="120" cy="213" r="5" fill="#46c98b" />
      <rect x="106" y="180" width="28" height="20" rx="6" fill="#9aa1ba" />
      <g className="head">
        <path d="M120 38V20" stroke="#9aa1ba" strokeWidth="6" strokeLinecap="round" />
        <circle className="lamp" cx="120" cy="15" r="9" fill="url(#lamp)" />
        <rect x="16" y="92" width="24" height="50" rx="11" fill="#aab1c8" />
        <rect x="200" y="92" width="24" height="50" rx="11" fill="#aab1c8" />
        <rect x="28" y="34" width="184" height="154" rx="62" fill="url(#shell)" />
        <rect x="47" y="60" width="146" height="104" rx="44" fill="url(#glass)" />
        <path d="M70 72c18-7 52-9 78-6-30 4-62 14-84 34-4-12-2-23 6-28z" fill="#ffffff" opacity="0.09" />
        <g className="eyes">
          <g className="lids">
            <rect x="79" y="88" width="26" height="34" rx="13" fill="#8fe3ff" />
            <rect x="135" y="88" width="26" height="34" rx="13" fill="#8fe3ff" />
            <circle cx="97" cy="98" r="5" fill="#ffffff" />
            <circle cx="153" cy="98" r="5" fill="#ffffff" />
          </g>
        </g>
        <path className="smile" d="M103 138q17 14 34 0" fill="none" stroke="#8fe3ff" strokeWidth="6" strokeLinecap="round" />
        <ellipse className="mouth" cx="120" cy="142" rx="13" ry="8" fill="#8fe3ff" />
        <circle cx="66" cy="132" r="8" fill="#ff8fa8" opacity="0.4" />
        <circle cx="174" cy="132" r="8" fill="#ff8fa8" opacity="0.4" />
      </g>
    </svg>
  );
}
