"use strict";
// A minimal animated-GIF encoder.
//
// Written by hand because this machine has no ffmpeg, no ImageMagick, and no
// way to install an encoder. It does three things:
//
//   1. picks a 255-colour palette by popularity — the reel is flat colour plus
//      antialiased text, so a few dozen buckets cover every frame;
//   2. diffs each frame against the one before it, so unchanged pixels become
//      transparent and the frame shrinks to the box that actually moved;
//   3. LZW-compresses what is left.
//
// Palette index 255 is reserved to mean "unchanged", so the colour table holds
// 255 colours, not 256.

const TRANSPARENT = 255;

// --- a growable byte sink --------------------------------------------------

class Out {
  constructor() { this.b = Buffer.alloc(1 << 20); this.n = 0; }
  need(k) {
    if (this.n + k <= this.b.length) return;
    let cap = this.b.length;
    while (cap < this.n + k) cap *= 2;
    const next = Buffer.alloc(cap);
    this.b.copy(next, 0, 0, this.n);
    this.b = next;
  }
  byte(v) { this.need(1); this.b[this.n++] = v & 0xff; }
  short(v) { this.byte(v); this.byte(v >> 8); }
  str(s) { for (let i = 0; i < s.length; i++) this.byte(s.charCodeAt(i)); }
  bytes(a) { this.need(a.length); for (let i = 0; i < a.length; i++) this.b[this.n++] = a[i]; }
  done() { return this.b.subarray(0, this.n); }
}

// --- quantiser -------------------------------------------------------------

// `frames` are RGBA Uint8ClampedArrays, all the same length.
function buildPalette(frames) {
  const hist = new Map();                  // 6 bits per channel
  for (const rgba of frames) {
    for (let i = 0; i < rgba.length; i += 8) {   // every other pixel is plenty
      const r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      const key = ((r >> 2) << 12) | ((g >> 2) << 6) | (b >> 2);
      const e = hist.get(key);
      if (e) { e[0]++; e[1] += r; e[2] += g; e[3] += b; }
      else hist.set(key, [1, r, g, b]);
    }
  }
  const top = [...hist.values()].sort((a, b) => b[0] - a[0]).slice(0, TRANSPARENT);
  const pal = new Uint8Array(768);
  top.forEach((e, i) => {
    pal[i * 3] = Math.round(e[1] / e[0]);
    pal[i * 3 + 1] = Math.round(e[2] / e[0]);
    pal[i * 3 + 2] = Math.round(e[3] / e[0]);
  });
  return { pal, size: top.length, buckets: hist.size };
}

function mapper(pal, size) {
  const cache = new Map();
  return (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    const hit = cache.get(key);
    if (hit !== undefined) return hit;
    let best = 0, bestD = Infinity;
    for (let i = 0; i < size; i++) {
      const dr = r - pal[i * 3], dg = g - pal[i * 3 + 1], db = b - pal[i * 3 + 2];
      const d = dr * dr + dg * dg + db * db;
      if (d < bestD) { bestD = d; best = i; if (d === 0) break; }
    }
    cache.set(key, best);
    return best;
  };
}

// --- LZW -------------------------------------------------------------------

function lzw(indices, minCodeSize) {
  const out = [];
  const clear = 1 << minCodeSize, eoi = clear + 1;
  let codeSize = minCodeSize + 1, next = clear + 2;
  let dict = new Map();
  let cur = 0, bits = 0;

  const put = (code) => {
    cur |= code << bits;
    bits += codeSize;
    while (bits >= 8) { out.push(cur & 0xff); cur >>>= 8; bits -= 8; }
  };

  put(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const key = prefix * 256 + k;
    const found = dict.get(key);
    if (found !== undefined) { prefix = found; continue; }
    put(prefix);
    if (next === 4096) {           // the table is full; start a new one
      put(clear);
      dict = new Map();
      codeSize = minCodeSize + 1;
      next = clear + 2;
    } else {
      // Widen BEFORE assigning, not after. The decoder adds its entries one
      // code behind the encoder, so bumping on `next === 1 << codeSize` writes
      // one code too wide and the whole stream after it decodes as noise.
      if (next >= (1 << codeSize) && codeSize < 12) codeSize++;
      dict.set(key, next++);
    }
    prefix = k;
  }
  put(prefix);
  put(eoi);
  if (bits > 0) out.push(cur & 0xff);
  return out;
}

// --- frames ----------------------------------------------------------------

// Turns one RGBA frame into { left, top, w, h, indices }, transparent wherever
// it matches `prev` (the previous frame's full index plane, or null).
function diffFrame(rgba, prev, w, h, toIndex) {
  const plane = new Uint8Array(w * h);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const i = toIndex(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]);
      plane[p] = i;
      if (prev === null || prev[p] !== i) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }

  if (x1 < 0) {            // nothing moved — GIF still needs a 1x1 image
    return { left: 0, top: 0, w: 1, h: 1, indices: new Uint8Array([TRANSPARENT]), plane };
  }

  const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
  const indices = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const p = (y + y0) * w + (x + x0);
      indices[y * bw + x] = (prev !== null && prev[p] === plane[p]) ? TRANSPARENT : plane[p];
    }
  }
  return { left: x0, top: y0, w: bw, h: bh, indices, plane };
}

// --- the file --------------------------------------------------------------

// frames: [{ rgba, delay }], delay in hundredths of a second.
function encode({ width, height, frames }) {
  const { pal, size, buckets } = buildPalette(frames.map((f) => f.rgba));
  const toIndex = mapper(pal, size);

  const o = new Out();
  o.str("GIF89a");
  o.short(width); o.short(height);
  o.byte(0xf7);                       // global table, 256 entries
  o.byte(0); o.byte(0);
  o.bytes(pal);

  o.byte(0x21); o.byte(0xff); o.byte(0x0b); o.str("NETSCAPE2.0");
  o.byte(0x03); o.byte(0x01); o.short(0); o.byte(0);   // loop forever

  let prev = null;
  for (const f of frames) {
    const d = diffFrame(f.rgba, prev, width, height, toIndex);
    prev = d.plane;

    o.byte(0x21); o.byte(0xf9); o.byte(0x04);
    o.byte((1 << 2) | 1);             // leave the frame in place; index 255 is see-through
    o.short(f.delay);
    o.byte(TRANSPARENT); o.byte(0);

    o.byte(0x2c);
    o.short(d.left); o.short(d.top); o.short(d.w); o.short(d.h);
    o.byte(0);

    o.byte(8);
    const data = lzw(d.indices, 8);
    for (let i = 0; i < data.length; i += 255) {
      const n = Math.min(255, data.length - i);
      o.byte(n);
      for (let j = 0; j < n; j++) o.byte(data[i + j]);
    }
    o.byte(0);
  }
  o.byte(0x3b);
  return { bytes: Buffer.from(o.done()), colours: size, buckets };
}

module.exports = { encode };
