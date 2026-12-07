// Timefit as a Mac app.
//
// The app is a window plus the same backend `npm run api` runs — Fastify boots
// inside Electron's own node, on a port the OS picks, and the window loads it.
// Nothing about the pipeline changes: lib/check.mjs, lib/judge.mjs and the
// lexicon are the exact files the CLI and the regression runner use.
//
// Being an app buys one thing a published page cannot have: the key. It lives
// in a file on this Mac, is read and written in the main process, and is never
// visible to the window — the renderer has no node, never receives the key in
// any response, and only ever talks to 127.0.0.1. The draft goes nowhere else.

import { app, BrowserWindow, Menu, shell, dialog } from "electron";
import { join } from "node:path";

// A window with no menu loses ⌘C/⌘V/⌘A, which in a tool you type Korean prose
// into is not a detail. The roles give the native behaviour for free.
function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: "appMenu" },
    { role: "editMenu" },
    {
      label: "보기",
      submenu: [
        { role: "reload", label: "새로 고침" },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "resetZoom", label: "실제 크기" },
        { role: "zoomIn", label: "확대" },
        { role: "zoomOut", label: "축소" },
        { type: "separator" },
        { role: "togglefullscreen", label: "전체 화면" },
      ],
    },
    { role: "windowMenu" },
  ]));
}

let server = null;

async function main() {
  buildMenu();

  const userData = app.getPath("userData");
  const { start } = await import("../server/app.mjs");
  server = await start({
    port: 0,                                          // let the OS pick
    cacheFile: join(userData, "cache.sqlite"),        // the app bundle is read-only
    keyDir: userData,     // only the app may store one
  });

  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 720,
    minHeight: 480,
    title: "Timefit",
    backgroundColor: "#faf8f4",
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true },
  });

  // Links in the draft or the sidebar belong in the browser, not in here.
  win.webContents.setWindowOpenHandler(({ url }) => {
    shell.openExternal(url);
    return { action: "deny" };
  });

  win.once("ready-to-show", () => win.show());
  await win.loadURL(server.url);

  console.log(`timefit.app  ${server.url}`);
  console.log(`  사전 ${server.lex.things.length}개 · 지역 ${server.lex.regions.join(", ")}`);
  console.log(`  키 ${server.keySource ?? "없음 — 사전만"}`);
}

app.whenReady().then(main).catch((err) => {
  dialog.showErrorBox("Timefit을 열지 못했다", String(err.stack ?? err));
  app.quit();
});

// One window, one tool. Closing it means done — no Dock icon left running.
app.on("window-all-closed", () => app.quit());
app.on("before-quit", async () => { await server?.close(); });
