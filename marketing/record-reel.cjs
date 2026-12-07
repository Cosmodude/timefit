// Renders marketing/reel-canvas.html and writes a real video file.
//
//   npm run reel
//
// Why Electron: this machine has no ffmpeg and no ImageMagick, and macOS has
// denied Screen Recording, so neither an encoder nor a window capture was
// available. Electron ships Chromium, and Chromium has MediaRecorder — which
// encodes H.264/MP4 in process. The reel is drawn into a <canvas> and the
// canvas stream is recorded, so nothing outside this window is captured and no
// screen permission is needed.
//
// The window has to stay visible and unoccluded while it runs: Chromium
// throttles timers in hidden windows, and a throttled timer would stretch the
// reel out and drop frames.

const { app, BrowserWindow, ipcMain } = require("electron");
const { writeFileSync } = require("node:fs");
const { join } = require("node:path");

app.commandLine.appendSwitch("disable-background-timer-throttling");
app.commandLine.appendSwitch("disable-renderer-backgrounding");

const OUT_DIR = __dirname;

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 760,
    height: 520,
    title: "Timefit — 릴 녹화 중",
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      backgroundThrottling: false,
    },
  });

  win.loadFile(join(__dirname, "reel-canvas.html"));

  ipcMain.on("reel", (_e, { bytes, mime, frames, seconds }) => {
    const ext = mime.startsWith("video/mp4") ? "mp4" : "webm";
    const out = join(OUT_DIR, `timefit-demo.${ext}`);
    writeFileSync(out, Buffer.from(bytes));
    console.log(JSON.stringify({
      file: out,
      mime,
      frames,
      seconds,
      bytes: bytes.length,
    }));
    app.quit();
  });

  // Never hang the shell if the renderer dies before it reports.
  setTimeout(() => {
    console.error("시간 초과 — 렌더러가 끝내지 못했다.");
    app.exit(1);
  }, 180_000);
});

app.on("window-all-closed", () => app.quit());
