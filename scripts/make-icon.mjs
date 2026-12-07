// The Dock icon, drawn in code.
//
// Prose with a word flagged, and an hourglass — the two halves of what Timefit
// does. No image editor in the loop: this writes the PNG byte by byte (zlib is
// in node), then `sips` and `iconutil` turn it into the .icns.
//
//   node scripts/make-icon.mjs [variant]   →  build/icon.png + build/icon.icns
//
// Variants exist so a layout can be looked at before it is committed to:
//   lines   prose and hourglass side by side (default)
//   glass   the hourglass alone, flagged

import { deflateSync } from "node:zlib";
import { writeFileSync, mkdirSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { ROOT } from "../lib/lexicon.mjs";

const N = 1024;
const SS = 3;                       // 3×3 supersampling, for clean curves
const PAD = 100;                    // macOS insets its icons: 824 of 1024
const K = (N - 2 * PAD) / N;        // design space → canvas

const PAPER = [0xfa, 0xf8, 0xf4];
const INK   = [0x2e, 0x2c, 0x28];
const RED   = [0xb3, 0x26, 0x1e];

// An hourglass as four pieces: two caps and two trapezoids sharing a neck.
// Trapezoids rather than triangles because a point-to-point waist disappears
// the moment the icon is drawn at 32 pixels. The lower bulb is drawn in red —
// sand already fallen, in the same colour as the flag. Filled all in one ink it
// reads as a bowtie.
const hourglass = ({ x, y, w, h, cap = 54, neck = 56 }) => {
  const x0 = x - w / 2, x1 = x + w / 2, mid = y + h / 2;
  const i0 = x0 + 20, i1 = x1 - 20;             // glass sits inside the caps
  return {
    ink: [
      { rect: [x0, y, x1, y + cap], r: 26 },
      { rect: [x0, y + h - cap, x1, y + h], r: 26 },
      { poly: [[i0, y + cap], [i1, y + cap], [x + neck / 2, mid], [x - neck / 2, mid]] },
    ],
    sand: [
      { poly: [[x - neck / 2, mid], [x + neck / 2, mid], [i1, y + h - cap], [i0, y + h - cap]] },
    ],
  };
};

const GLASS_A = hourglass({ x: 762, y: 262, w: 268, h: 500 });
const GLASS_B = hourglass({ x: 512, y: 168, w: 384, h: 620, cap: 68, neck: 72 });

const VARIANTS = {
  lines: {
    ink: [
      { rect: [110, 286, 536, 356], r: 35 },
      { rect: [110, 436, 452, 506], r: 35 },
      { rect: [110, 586, 380, 656], r: 35 },     // the flagged word
      ...GLASS_A.ink,
    ],
    sand: GLASS_A.sand,
    wave: { x0: 110, x1: 380, cy: 722, amp: 26, wl: 135, half: 12 },
  },
  glass: {
    ink: GLASS_B.ink,
    sand: GLASS_B.sand,
    wave: { x0: 300, x1: 724, cy: 882, amp: 32, wl: 212, half: 15 },
  },
};

const name = process.argv[2] ?? "lines";
const V = VARIANTS[name];
if (!V) { console.error(`모르는 변형: ${name} (${Object.keys(VARIANTS).join(", ")})`); process.exit(1); }

const inRoundRect = (x, y, [x0, y0, x1, y1], r) => {
  const cx = Math.min(Math.max(x, x0 + r), x1 - r);
  const cy = Math.min(Math.max(y, y0 + r), y1 - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
};

// Convex only, which every piece here is: inside means the same side of all edges.
const inPoly = (x, y, pts) => {
  let sign = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % pts.length];
    const c = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    if (c === 0) continue;
    if (sign === 0) sign = Math.sign(c);
    else if (Math.sign(c) !== sign) return false;
  }
  return true;
};

const hits = (x, y, shapes) =>
  shapes.some((s) => (s.rect ? inRoundRect(x, y, s.rect, s.r) : inPoly(x, y, s.poly)));

// Vertical distance to the sine curve, corrected by its slope — close enough to
// true distance for a stroke this thick, and far cheaper than segment sweeps.
function onWave(x, y) {
  const w = V.wave;
  if (x < w.x0 || x > w.x1) return false;
  const t = (2 * Math.PI) / w.wl;
  const yc = w.cy + w.amp * Math.sin(t * (x - w.x0));
  const slope = w.amp * t * Math.cos(t * (x - w.x0));
  return Math.abs(y - yc) / Math.hypot(1, slope) <= w.half;
}

const px = Buffer.alloc(N * N * 4);
for (let y = 0; y < N; y++) {
  for (let x = 0; x < N; x++) {
    let bg = 0, ink = 0, red = 0;
    for (let sy = 0; sy < SS; sy++) {
      for (let sx = 0; sx < SS; sx++) {
        const fx = x + (sx + 0.5) / SS;
        const fy = y + (sy + 0.5) / SS;
        if (!inRoundRect(fx, fy, [PAD, PAD, N - PAD, N - PAD], 185)) continue;
        bg++;
        const dx = (fx - PAD) / K, dy = (fy - PAD) / K;   // into design space
        if (onWave(dx, dy) || hits(dx, dy, V.sand)) red++;
        else if (hits(dx, dy, V.ink)) ink++;
      }
    }
    const n = SS * SS;
    const i = (y * N + x) * 4;
    if (!bg) { px[i + 3] = 0; continue; }           // outside the squircle
    // Composite ink and red over paper by coverage.
    const a = bg / n;
    const ci = ink / bg, cr = red / bg, cp = 1 - ci - cr;
    for (let c = 0; c < 3; c++) {
      px[i + c] = Math.round(PAPER[c] * cp + INK[c] * ci + RED[c] * cr);
    }
    px[i + 3] = Math.round(a * 255);
  }
}

// --- PNG container ---------------------------------------------------------
const CRC = Int32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c;
});
const crc32 = (buf) => {
  let c = ~0;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
};
const chunk = (type, data) => {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
};

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(N, 0);
ihdr.writeUInt32BE(N, 4);
ihdr[8] = 8;        // bit depth
ihdr[9] = 6;        // RGBA
const raw = Buffer.alloc(N * (N * 4 + 1));
for (let y = 0; y < N; y++) {
  raw[y * (N * 4 + 1)] = 0;                                   // filter: none
  px.copy(raw, y * (N * 4 + 1) + 1, y * N * 4, (y + 1) * N * 4);
}
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

mkdirSync(join(ROOT, "build"), { recursive: true });
const out = join(ROOT, `build/icon${process.env.ICON_SUFFIX ?? ""}.png`);
writeFileSync(out, png);
console.log(`${out}  ${name}  ${(png.length / 1024).toFixed(0)}KB`);

if (process.env.ICON_SUFFIX) process.exit(0);   // a variant preview, not the icon

// --- .icns -----------------------------------------------------------------
// sips and iconutil ship with macOS, so the whole icon pipeline is first-party.
const iconset = join(ROOT, "build/icon.iconset");
rmSync(iconset, { recursive: true, force: true });
mkdirSync(iconset);
for (const [size, label] of [
  [16, "16x16"], [32, "16x16@2x"], [32, "32x32"], [64, "32x32@2x"],
  [128, "128x128"], [256, "128x128@2x"], [256, "256x256"], [512, "256x256@2x"],
  [512, "512x512"], [1024, "512x512@2x"],
]) {
  execFileSync("sips", ["-z", String(size), String(size), out,
    "--out", join(iconset, `icon_${label}.png`)], { stdio: "ignore" });
}
execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(ROOT, "build/icon.icns")]);
rmSync(iconset, { recursive: true, force: true });
console.log(join(ROOT, "build/icon.icns"));
