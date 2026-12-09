const { app, BrowserWindow, shell, session, ipcMain, Menu } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { DiscordPresenceManager } = require("./discord-rpc.js");

const LIVE_APP_URL = "https://mosamusic.my.id/";
let mainWindow = null;
let embeddedServer = null;
let discordRpc = null;

function getDiscordConfigPath() {
  return path.join(app.getPath("userData"), "discord-rpc.json");
}

function loadDiscordConfig() {
  try {
    const raw = fs.readFileSync(getDiscordConfigPath(), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveDiscordConfig(cfg) {
  try {
    const clean = {
      enabled: Boolean(cfg.enabled),
      clientId: typeof cfg.clientId === "string" ? cfg.clientId : "",
      displayType: cfg.displayType === 1 || cfg.displayType === 2 ? cfg.displayType : 0,
      showWhenPaused: Boolean(cfg.showWhenPaused),
    };
    fs.writeFileSync(getDiscordConfigPath(), JSON.stringify(clean, null, 2), "utf8");
  } catch {}
}

function setupDiscordBridge() {
  discordRpc = new DiscordPresenceManager({
    onStatusChange: (status) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send("discord:status", status);
      }
    },
  });

  const saved = loadDiscordConfig();
  discordRpc.configure(saved);

  ipcMain.handle("discord:get-status", () => discordRpc.getStatus());
  ipcMain.handle("discord:set-config", (_event, partial) => {
    const next = discordRpc.configure(partial || {});
    saveDiscordConfig(next);
    return next;
  });
  ipcMain.on("discord:update-playback", (_event, payload) => {
    discordRpc.pushPlayback(payload, Boolean(payload?.force));
  });
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

async function createWindow() {
  const webRoot = path.join(__dirname, "web-bundle");
  const musicDir = app.getPath("music");
  const { startEmbeddedServer } = await import("./embedded-server.mjs");
  const started = await startEmbeddedServer({ webRoot, musicDir });
  embeddedServer = started.server;
  const localOrigin = `http://127.0.0.1:${started.port}`;

  setupDiscordBridge();

  // Clear stale HTTP disk cache on startup (keeps localStorage playlists/likes intact)
  try {
    await session.defaultSession.clearCache();
  } catch {}

  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 420,
    minHeight: 620,
    title: "Mosa Music",
    backgroundColor: "#000000",
    icon: path.join(webRoot, "assets", "icon.ico"),
    autoHideMenuBar: true,
    titleBarStyle: "hidden",
    titleBarOverlay: {
      color: "#00000000",
      symbolColor: "#ffffff",
      height: 34,
    },
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: path.join(__dirname, "preload.js"),
      additionalArguments: [
        `--mosa-local-origin=${localOrigin}`,
        `--mosa-app-version=${app.getVersion()}`,
      ],
    },
  });

  mainWindow.webContents.on("context-menu", (_event, params) => {
    if (params.isEditable) {
      Menu.buildFromTemplate([
        { role: "cut", label: "Cut" },
        { role: "copy", label: "Copy" },
        { role: "paste", label: "Paste" },
        { type: "separator" },
        { role: "selectAll", label: "Select All" },
      ]).popup({ window: mainWindow });
    } else if (params.selectionText) {
      Menu.buildFromTemplate([{ role: "copy", label: "Copy" }]).popup({ window: mainWindow });
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: "deny" };
  });

  // Load live HTTPS origin so YouTube IFrame playback works on 100% of licensed songs
  // and web updates arrive live with in-app update notifications.
  // Falls back cleanly to local embedded server if the PC is offline.
  let fellBackToOffline = false;
  mainWindow.webContents.on("did-fail-load", (_event, errorCode, _desc, validatedURL, isMainFrame) => {
    if (!isMainFrame || fellBackToOffline) return;
    if (errorCode === -3) return; // ERR_ABORTED
    if (validatedURL && validatedURL.startsWith(LIVE_APP_URL)) {
      fellBackToOffline = true;
      mainWindow.loadURL(`${localOrigin}/`).catch(() => {});
    }
  });

  try {
    await mainWindow.loadURL(LIVE_APP_URL);
  } catch {
    if (!fellBackToOffline && mainWindow && !mainWindow.isDestroyed()) {
      fellBackToOffline = true;
      await mainWindow.loadURL(`${localOrigin}/`).catch(() => {});
    }
  }

  mainWindow.on("closed", () => {
    mainWindow = null;
  });
}

app.whenReady().then(createWindow);

app.on("before-quit", () => {
  if (discordRpc) {
    try { discordRpc.destroy(); } catch {}
  }
});

app.on("window-all-closed", () => {
  if (discordRpc) {
    try { discordRpc.destroy(); } catch {}
  }
  if (embeddedServer) {
    try { embeddedServer.close(); } catch {}
  }
  if (process.platform !== "darwin") app.quit();
});

app.on("activate", () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
