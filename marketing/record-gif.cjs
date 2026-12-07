// Draws one shot of the reel into an animated GIF for the README.
//
//   npm run reel:gif
//
// GitHub's markdown sanitiser drops <video>, and it refuses to preview an mp4
// this size out of the repo, so the only thing that actually moves on the
// front page is an animated image. This renders the same timeline as
// record-reel.cjs — marketing/reel-canvas.html, frame by frame — downscales
// each frame and hands it to the encoder in marketing/gif.cjs.
//
// The window has to stay visible: Chromium throttles timers in hidden windows.

const { app, BrowserWindow, ipcMain } = require("electron");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");
const { encode } = require("./gif.cjs");

app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");

// The whole reel. At 10 fps and 720px the diffed frames cost little, so there
// is no reason to show only an excerpt.
const START = 0;          // seconds into the reel
const DUR = 57.0;
const FPS = 10;
const OUT_W = 720, OUT_H = 405;
const HOLD = 120;         // hundredths of a second to rest on the last frame

const N = Math.round(DUR * FPS);
const out = join(__dirname, "timefit-demo.gif");

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 760, height: 520,
    title: "Timefit — GIF 렌더링 중",
    webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false },
  });

  win.loadFile(join(__dirname, "reel-canvas.html"), { query: { gif: "1" } });

  const frames = new Array(N);
  let got = 0;

  ipcMain.on("gif-frame", (_e, { i, bytes }) => {
    frames[i] = bytes;
    got++;
    if (got % 10 === 0) console.log(`  ${got}/${N} 프레임`);
  });

  ipcMain.on("gif-done", () => {
    if (got !== N) { console.error(`프레임이 모자란다: ${got}/${N}`); return app.exit(1); }
    console.log("인코딩 중…");
    const t0 = Date.now();
    const { bytes, colours, buckets } = encode({
      width: OUT_W, height: OUT_H,
      frames: frames.map((rgba, i) => ({
        rgba,
        delay: i === N - 1 ? HOLD : Math.round(100 / FPS),
      })),
    });
    writeFileSync(out, bytes);
    console.log(JSON.stringify({
      file: out, frames: N, fps: FPS, seconds: DUR,
      size: `${OUT_W}x${OUT_H}`, colours, buckets,
      bytes: bytes.length, mb: +(bytes.length / 1e6).toFixed(2),
      encodeMs: Date.now() - t0,
    }, null, 2));
    app.quit();
  });

  ipcMain.on("gif-error", (_e, msg) => { console.error(msg); app.exit(1); });

  win.webContents.once("did-finish-load", () => {
    win.webContents.executeJavaScript(`(async () => {
      const { ipcRenderer } = require("electron");
      try {
        await window.reelFontsReady();
        // Two-step downscale: 1920 -> 960 -> 720. One 2.67x step leaves the
        // Korean text mushy; halving first keeps the strokes.
        const mk = (w, h) => { const c = document.createElement("canvas");
          c.width = w; c.height = h; return c; };
        const mid = mk(960, 540), small = mk(${OUT_W}, ${OUT_H});
        const mctx = mid.getContext("2d", { alpha: false });
        const sctx = small.getContext("2d", { alpha: false });
        for (const c of [mctx, sctx]) {
          c.imageSmoothingEnabled = true;
          c.imageSmoothingQuality = "high";
        }
        for (let i = 0; i < ${N}; i++) {
          window.reelFrameAt(${START} + i / ${FPS});
          mctx.drawImage(window.reelCanvas, 0, 0, 960, 540);
          sctx.drawImage(mid, 0, 0, ${OUT_W}, ${OUT_H});
          const d = sctx.getImageData(0, 0, ${OUT_W}, ${OUT_H}).data;
          ipcRenderer.send("gif-frame", { i, bytes: new Uint8Array(d) });
          document.getElementById("log").textContent = "GIF " + (i + 1) + " / ${N}";
          await new Promise((r) => setTimeout(r, 0));
        }
        ipcRenderer.send("gif-done", {});
      } catch (e) { ipcRenderer.send("gif-error", String(e && e.stack || e)); }
    })()`);
  });

  setTimeout(() => { console.error("시간 초과."); app.exit(1); }, 240_000);
});

app.on("window-all-closed", () => app.quit());
