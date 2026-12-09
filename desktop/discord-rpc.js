const net = require("node:net");
const crypto = require("node:crypto");
const path = require("node:path");
const os = require("node:os");

const OP_HANDSHAKE = 0;
const OP_FRAME = 1;
const OP_CLOSE = 2;
const OP_PING = 3;
const OP_PONG = 4;

const MOSA_WEB_ORIGIN = "https://mosamusic.my.id";
const FALLBACK_LARGE_IMAGE = `${MOSA_WEB_ORIGIN}/assets/icon-512.png`;
const MOSA_SMALL_IMAGE = `${MOSA_WEB_ORIGIN}/assets/icon-192.png`;

// Optional built-in Discord Application ID (can be overridden in Settings -> Discord Rich Presence)
const DEFAULT_CLIENT_ID = process.env.MOSA_DISCORD_CLIENT_ID || "";

function clampDiscordText(raw, maxLen = 128, fallback = "Mosa Music") {
  let text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) text = fallback;
  if (text.length < 2) text = `${text} `;
  if (text.length > maxLen) text = `${text.slice(0, maxLen - 1)}…`;
  return text;
}

function getSafeHttpsImage(url, fallback) {
  if (typeof url !== "string") return fallback;
  const trimmed = url.trim();
  if (!/^https:\/\//i.test(trimmed) || trimmed.length > 256) return fallback;
  return trimmed;
}

function encodeFrame(op, payload) {
  const json = Buffer.from(JSON.stringify(payload), "utf8");
  const header = Buffer.alloc(8);
  header.writeInt32LE(op, 0);
  header.writeInt32LE(json.length, 4);
  return Buffer.concat([header, json]);
}

function getIpcPath(index) {
  if (process.platform === "win32") {
    return `\\\\?\\pipe\\discord-ipc-${index}`;
  }
  const dir =
    process.env.XDG_RUNTIME_DIR ||
    process.env.TMPDIR ||
    process.env.TMP ||
    process.env.TEMP ||
    os.tmpdir();
  return path.join(dir, `discord-ipc-${index}`);
}

class DiscordPresenceManager {
  constructor({ onStatusChange } = {}) {
    this.onStatusChange = typeof onStatusChange === "function" ? onStatusChange : () => {};
    this.config = {
      enabled: true,
      clientId: DEFAULT_CLIENT_ID,
      displayType: 0, // 0 = Mosa Music, 1 = Artist, 2 = Song Title
      showWhenPaused: false,
    };
    this.socket = null;
    this.recvBuf = Buffer.alloc(0);
    this.connected = false;
    this.connecting = false;
    this.discordUser = null;
    this.lastError = "";
    this.reconnectTimer = null;
    this.lastPlayback = null;
    this.lastSentSig = "";
    this.lastSentStartSec = 0;
    this.destroyed = false;
  }

  getStatus() {
    let state = "disabled";
    let message = "Discord Rich Presence dimatikan";
    if (this.config.enabled) {
      if (!/^\d{17,22}$/.test(this.config.clientId || "")) {
        state = "needs_client_id";
        message = "Masukkan Discord Application ID (Mosa Music) di bawah";
      } else if (this.connected) {
        state = "connected";
        const tag = this.discordUser?.global_name || this.discordUser?.username || "Discord";
        message = `Terhubung ke Discord (${tag})`;
      } else if (this.lastError) {
        state = "waiting";
        message = this.lastError;
      } else {
        state = "waiting";
        message = "Menunggu aplikasi Discord Desktop aktif...";
      }
    }
    return {
      ...this.config,
      state,
      connected: this.connected,
      user: this.discordUser,
      message,
    };
  }

  emitStatus() {
    this.onStatusChange(this.getStatus());
  }

  configure(partial = {}) {
    const prevClientId = this.config.clientId;
    const prevEnabled = this.config.enabled;

    if (typeof partial.enabled === "boolean") this.config.enabled = partial.enabled;
    if (typeof partial.clientId === "string") {
      this.config.clientId = partial.clientId.replace(/\D/g, "").slice(0, 22);
    }
    if (partial.displayType === 0 || partial.displayType === 1 || partial.displayType === 2) {
      this.config.displayType = partial.displayType;
    }
    if (typeof partial.showWhenPaused === "boolean") {
      this.config.showWhenPaused = partial.showWhenPaused;
    }

    this.lastSentSig = "";

    if (!this.config.enabled || !/^\d{17,22}$/.test(this.config.clientId)) {
      this.disconnect(true);
      this.emitStatus();
      return this.getStatus();
    }

    if (prevClientId !== this.config.clientId || !prevEnabled || !this.connected) {
      this.disconnect(false);
      this.connect();
    } else if (this.lastPlayback) {
      this.pushPlayback(this.lastPlayback, true);
    }

    this.emitStatus();
    return this.getStatus();
  }

  scheduleReconnect() {
    if (this.destroyed) return;
    if (this.reconnectTimer) return;
    if (!this.config.enabled || !/^\d{17,22}$/.test(this.config.clientId)) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, 8000);
  }

  connect() {
    if (this.destroyed || this.connected || this.connecting) return;
    if (!this.config.enabled || !/^\d{17,22}$/.test(this.config.clientId)) {
      this.emitStatus();
      return;
    }

    this.connecting = true;
    this.lastError = "";
    this.tryPipeIndex(0);
  }

  tryPipeIndex(index) {
    if (this.destroyed || !this.config.enabled) {
      this.connecting = false;
      return;
    }
    if (index > 9) {
      this.connecting = false;
      this.connected = false;
      this.discordUser = null;
      this.lastError = "Discord Desktop belum terbuka — akan otomatis tersambung saat dibuka";
      this.emitStatus();
      this.scheduleReconnect();
      return;
    }

    const pipePath = getIpcPath(index);
    const sock = net.createConnection(pipePath);
    let opened = false;

    const handleFail = () => {
      sock.removeAllListeners();
      try { sock.destroy(); } catch {}
      if (!opened) {
        this.tryPipeIndex(index + 1);
      }
    };

    sock.once("error", handleFail);

    sock.once("connect", () => {
      opened = true;
      sock.removeListener("error", handleFail);
      this.socket = sock;
      this.recvBuf = Buffer.alloc(0);

      sock.on("data", (chunk) => this.handleData(chunk));
      sock.on("error", () => this.handleClose());
      sock.on("close", () => this.handleClose());

      try {
        sock.write(encodeFrame(OP_HANDSHAKE, { v: 1, client_id: this.config.clientId }));
      } catch {
        this.handleClose();
      }
    });
  }

  handleData(chunk) {
    this.recvBuf = Buffer.concat([this.recvBuf, chunk]);
    while (this.recvBuf.length >= 8) {
      const op = this.recvBuf.readInt32LE(0);
      const len = this.recvBuf.readInt32LE(4);
      if (len < 0 || len > 1024 * 1024) {
        this.handleClose();
        return;
      }
      if (this.recvBuf.length < 8 + len) return;

      const body = this.recvBuf.subarray(8, 8 + len).toString("utf8");
      this.recvBuf = this.recvBuf.subarray(8 + len);

      let msg = null;
      try {
        msg = JSON.parse(body);
      } catch {
        continue;
      }

      if (op === OP_PING) {
        try { this.socket?.write(encodeFrame(OP_PONG, msg)); } catch {}
        continue;
      }
      if (op === OP_CLOSE) {
        this.lastError = msg?.message
          ? `Discord menolak koneksi: ${msg.message}`
          : "Koneksi Discord tertutup — cek kembali Application ID";
        this.handleClose();
        return;
      }
      if (op === OP_FRAME) {
        if (msg.evt === "READY") {
          this.connecting = false;
          this.connected = true;
          this.discordUser = msg.data?.user || null;
          this.lastError = "";
          this.lastSentSig = "";
          this.emitStatus();
          if (this.lastPlayback) {
            this.pushPlayback(this.lastPlayback, true);
          }
        } else if (msg.evt === "ERROR") {
          this.lastError = msg.data?.message || "Discord RPC error";
          this.emitStatus();
        }
      }
    }
  }

  handleClose() {
    if (this.socket) {
      this.socket.removeAllListeners();
      try { this.socket.destroy(); } catch {}
      this.socket = null;
    }
    const wasConnected = this.connected;
    this.connected = false;
    this.connecting = false;
    this.discordUser = null;
    this.lastSentSig = "";
    if (wasConnected || this.lastError) {
      this.emitStatus();
    }
    this.scheduleReconnect();
  }

  sendCommand(cmd, args) {
    if (!this.connected || !this.socket || this.socket.destroyed) return false;
    try {
      this.socket.write(
        encodeFrame(OP_FRAME, {
          cmd,
          args,
          nonce: crypto.randomUUID(),
        })
      );
      return true;
    } catch {
      this.handleClose();
      return false;
    }
  }

  clearActivity() {
    this.lastSentSig = "CLEARED";
    return this.sendCommand("SET_ACTIVITY", {
      pid: process.pid,
      activity: null,
    });
  }

  pushPlayback(playback, force = false) {
    this.lastPlayback = playback || null;
    if (!this.config.enabled || !this.connected) return;

    if (!playback || !playback.title) {
      if (this.lastSentSig !== "CLEARED") this.clearActivity();
      return;
    }

    const isPlaying = Boolean(playback.isPlaying);
    if (!isPlaying && !this.config.showWhenPaused) {
      if (this.lastSentSig !== "CLEARED") this.clearActivity();
      return;
    }

    const durationSec = Math.max(0, Math.round(Number(playback.duration) || 0));
    const currentSec = Math.max(0, Math.min(durationSec || 99999, Number(playback.current) || 0));
    const nowSec = Math.floor(Date.now() / 1000);
    const startSec = isPlaying && durationSec > 5 ? Math.max(0, nowSec - Math.floor(currentSec)) : 0;
    const endSec = isPlaying && durationSec > 5 ? startSec + durationSec : 0;

    const baseSig = `${playback.id || playback.title}|${playback.artist}|${isPlaying ? 1 : 0}|${durationSec}|${this.config.displayType}`;
    const startDrift = Math.abs(startSec - this.lastSentStartSec);

    if (!force && baseSig === this.lastSentSig && (!isPlaying || startDrift <= 3)) {
      return;
    }

    const largeImage = getSafeHttpsImage(playback.artwork, FALLBACK_LARGE_IMAGE);
    const shareUrl =
      playback.videoId && /^[A-Za-z0-9_-]{8,15}$/.test(playback.videoId)
        ? `${MOSA_WEB_ORIGIN}/?play=${encodeURIComponent(playback.videoId)}`
        : `${MOSA_WEB_ORIGIN}/`;

    const activity = {
      type: 2, // Listening -> "Listening to Mosa Music"
      status_display_type: this.config.displayType,
      details: clampDiscordText(playback.title, 128, "Mosa Music"),
      state: clampDiscordText(playback.artist, 128, "Mosa Music"),
      assets: {
        large_image: largeImage,
        large_text: clampDiscordText(playback.album || "Mosa Music", 128, "Mosa Music"),
        small_image: MOSA_SMALL_IMAGE,
        small_text: isPlaying ? "Mosa Music" : "Paused · Mosa Music",
      },
      buttons: [
        {
          label: "Listen on Mosa Music",
          url: shareUrl,
        },
      ],
    };

    if (isPlaying && startSec > 0 && endSec > startSec) {
      activity.timestamps = {
        start: startSec,
        end: endSec,
      };
    }

    if (this.sendCommand("SET_ACTIVITY", { pid: process.pid, activity })) {
      this.lastSentSig = baseSig;
      this.lastSentStartSec = startSec;
    }
  }

  disconnect(clearFirst = true) {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (clearFirst && this.connected) {
      this.clearActivity();
    }
    if (this.socket) {
      this.socket.removeAllListeners();
      try { this.socket.end(); } catch {}
      try { this.socket.destroy(); } catch {}
      this.socket = null;
    }
    this.connected = false;
    this.connecting = false;
    this.discordUser = null;
    this.lastSentSig = "";
  }

  destroy() {
    this.destroyed = true;
    this.disconnect(true);
  }
}

module.exports = { DiscordPresenceManager, encodeFrame, clampDiscordText, DEFAULT_CLIENT_ID };
