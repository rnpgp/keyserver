import { SafeHtml } from "./html";

const CENTER_X = 320;
const CENTER_Y = 280;

function round(value: number): string {
  return value.toFixed(2);
}

function tickMarks(): string {
  const lines: string[] = [];
  const total = 72;
  for (let i = 0; i < total; i++) {
    const angle = (i / total) * Math.PI * 2 - Math.PI / 2;
    const major = i % 6 === 0;
    const inner = major ? 254 : 258;
    const outer = 266;
    const x1 = CENTER_X + Math.cos(angle) * inner;
    const y1 = CENTER_Y + Math.sin(angle) * inner;
    const x2 = CENTER_X + Math.cos(angle) * outer;
    const y2 = CENTER_Y + Math.sin(angle) * outer;
    lines.push(
      `<line class="lens-tick${major ? " lens-tick-major" : ""}" x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}"/>`,
    );
  }
  return lines.join("");
}

function hatchLines(): string {
  const lines: string[] = [];
  for (let x = -420; x <= 1020; x += 14) {
    lines.push(`<line class="lens-hatchline" x1="${x}" y1="70" x2="${x + 400}" y2="490"/>`);
  }
  return lines.join("");
}

/**
 * The Keyline Lens: RNP's vesica symbol drawn as precise linework with
 * an instrument ring, fingerprint ticks, a hatched center lens, and a scan
 * beam that the client script speeds up while a lookup is active.
 */
export function lensMotif(extraClass = ""): SafeHtml {
  const svg = `<svg class="keyline-lens ${extraClass}" viewBox="0 0 640 560" role="img" aria-labelledby="lens-title lens-desc" xmlns="http://www.w3.org/2000/svg">
    <title id="lens-title">Keyline lens</title>
    <desc id="lens-desc">The RNP vesica symbol drawn as a fine technical line motif, ringed with fingerprint tick marks and swept by a scanning line.</desc>
    <defs>
      <pattern id="lens-grid" width="20" height="20" patternUnits="userSpaceOnUse">
        <path d="M20 0H0V20" class="lens-gridline" fill="none"/>
      </pattern>
      <clipPath id="lens-clip">
        <path d="M167.49,83.73a83.57,83.57,0,0,0-29.87-64,83.59,83.59,0,0,0,0,128.09A83.57,83.57,0,0,0,167.49,83.73Z" transform="translate(31 104) scale(2.1)"/>
      </clipPath>
    </defs>
    <rect x="0" y="0" width="640" height="560" fill="url(#lens-grid)"/>
    <g class="lens-instrument">
      <circle cx="320" cy="280" r="266" class="lens-ring"/>
      <circle cx="320" cy="280" r="240" class="lens-ring lens-ring-dashed"/>
      <line x1="320" y1="18" x2="320" y2="542" class="lens-cross"/>
      <line x1="58" y1="280" x2="582" y2="280" class="lens-cross"/>
      ${tickMarks()}
    </g>
    <g class="lens-shapes">
      <path class="lens-gold" d="M95.79,83.73a95.44,95.44,0,0,1,31.82-71.27,83.73,83.73,0,1,0,0,142.54A95.44,95.44,0,0,1,95.79,83.73Z" transform="translate(31 104) scale(2.1)"/>
      <path class="lens-blue" d="M179.46,83.73A95.44,95.44,0,0,1,147.6,155a83.73,83.73,0,1,0,0-142.54A95.44,95.44,0,0,1,179.46,83.73Z" transform="translate(31 104) scale(2.1)"/>
    </g>
    <g clip-path="url(#lens-clip)">
      <g class="lens-hatch">${hatchLines()}</g>
      <rect class="lens-scan" x="0" y="0" width="3" height="560"/>
    </g>
    <g class="lens-shapes lens-shapes-front">
      <path class="lens-teal" d="M167.49,83.73a83.57,83.57,0,0,0-29.87-64,83.59,83.59,0,0,0,0,128.09A83.57,83.57,0,0,0,167.49,83.73Z" transform="translate(31 104) scale(2.1)"/>
    </g>
    <g class="lens-instrument lens-nodes">
      <circle cx="320" cy="280" r="3.5" class="lens-node"/>
      <circle cx="175" cy="280" r="2" class="lens-node lens-node-soft"/>
      <circle cx="465" cy="280" r="2" class="lens-node lens-node-soft"/>
      <path class="lens-bracket" d="M12 26V12h14"/>
      <path class="lens-bracket" d="M628 26V12h-14"/>
      <path class="lens-bracket" d="M12 534v14h14"/>
      <path class="lens-bracket" d="M628 534v14h-14"/>
    </g>
    <g class="lens-notes" aria-hidden="true">
      <text x="40" y="28" class="lens-note">KEYLINE LENS</text>
      <text x="40" y="46" class="lens-note lens-note-dim">RNP VESICA · V4 / V6 FINGERPRINT</text>
      <text x="600" y="28" text-anchor="end" class="lens-note lens-note-dim">SHA-1 / SHA-256 · 40 / 64 HEX</text>
      <text x="600" y="548" text-anchor="end" class="lens-note lens-note-dim">0x99 / 0x9B · LEN · BODY</text>
    </g>
  </svg>`;
  return new SafeHtml(svg);
}
