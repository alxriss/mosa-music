/**
 * Mosa Listening Unified Audio Engine
 * Supports:
 * 1) Native HTML5 <audio> direct streams (Audius Nonstop Audio, PC Music folder, uploaded phone/PC audio)
 *    - Detached from AudioContext and attached to DOM with playsinline so iOS Safari & Android Chrome
 *      keep playing seamlessly when opening WhatsApp, switching tabs, or locking the screen (zero settings!).
 *    - Synchronous background auto-next on 'ended' + full Media Session API Lock Screen controls.
 * 2) Built-in Mosa Studio Ambient Sessions rendered synchronously to seamless WAV Blobs for native <audio>
 *    background playback (no AudioContext suspension when switching apps!).
 * 3) Official YouTube IFrame Player API (YT.Player) for YouTube catalog & Video mode.
 */

const STUDIO_SESSIONS = [
  {
    id: "studio-nocturne",
    title: "Nocturne in Sand",
    artist: "Mosa Ensemble",
    album: "Studio Ambient Rhodes · Nonstop",
    mood: "Studio Ambient",
    artwork: "",
    duration: 26,
    bpm: 74,
    type: "synth",
    source: "studio",
    bgReady: true,
    palette: { lead: "triangle", pad: "sine", cutoff: 1450 },
    chords: [
      [293.66, 369.99, 440.0, 554.37, 659.25],
      [246.94, 293.66, 369.99, 440.0, 554.37],
      [196.0, 246.94, 293.66, 369.99, 440.0],
      [220.0, 277.18, 329.63, 392.0, 493.88],
    ],
    melody: [659.25, 0, 554.37, 587.33, 440.0, 0, 493.88, 554.37],
  },
  {
    id: "studio-velvet-rain",
    title: "Velvet Rain",
    artist: "Kora & Lin",
    album: "Midnight Lo-Fi Session · Nonstop",
    mood: "Studio Ambient",
    artwork: "",
    duration: 28,
    bpm: 70,
    type: "synth",
    source: "studio",
    bgReady: true,
    palette: { lead: "sine", pad: "triangle", cutoff: 1180 },
    chords: [
      [174.61, 220.0, 261.63, 329.63, 392.0],
      [164.81, 196.0, 246.94, 293.66, 392.0],
      [146.83, 174.61, 220.0, 261.63, 329.63],
      [130.81, 164.81, 196.0, 246.94, 293.66],
    ],
    melody: [523.25, 493.88, 0, 440.0, 392.0, 0, 440.0, 523.25],
  },
  {
    id: "studio-still-horizon",
    title: "Still Horizon",
    artist: "Sora Studio",
    album: "Warm Analog Pad · Nonstop",
    mood: "Studio Ambient",
    artwork: "",
    duration: 31,
    bpm: 62,
    type: "synth",
    source: "studio",
    bgReady: true,
    palette: { lead: "sine", pad: "sine", cutoff: 1050 },
    chords: [
      [130.81, 196.0, 246.94, 293.66, 329.63],
      [110.0, 164.81, 196.0, 246.94, 261.63],
      [174.61, 220.0, 261.63, 329.63, 392.0],
      [196.0, 246.94, 293.66, 329.63, 392.0],
    ],
    melody: [392.0, 0, 493.88, 0, 523.25, 493.88, 392.0, 0],
  },
];

const ACOUSTIC_PRESETS = {
  pure: { label: "Studio pure", lowGain: 1.5, midGain: 0, highFreq: 14000, noiseLevel: 0.006 },
  warm: { label: "Warm vinyl", lowGain: 5.5, midGain: 1.2, highFreq: 3400, noiseLevel: 0.022 },
  silence: { label: "Deep silence", lowGain: 2.5, midGain: -1.5, highFreq: 2200, noiseLevel: 0.002 },
  spatial: { label: "Midnight spatial", lowGain: 4.0, midGain: 2.0, highFreq: 7800, noiseLevel: 0.01 },
};

const TWO_PI = Math.PI * 2;
const studioWavCache = new Map();

/**
 * Synchronously synthesizes a warm stereo 16-bit PCM WAV Blob for a built-in Studio Session.
 * Synchronous generation (< 20ms) guarantees iOS Safari user-gesture audio blessing stays intact
 * AND playback runs natively via <audio loop> without AudioContext suspension in WhatsApp / lock screen!
 */
function buildStudioSessionWavUrl(session) {
  if (studioWavCache.has(session.id)) {
    return studioWavCache.get(session.id);
  }

  const sampleRate = 22050;
  const eighthSec = 60 / (session.bpm || 70) / 2;
  const stepsPerChord = 8;
  const chordCount = session.chords.length;
  const cycles = 2; // 2 full 4-chord cycles (~26-31s)
  const totalSteps = chordCount * stepsPerChord * cycles;
  const totalSec = totalSteps * eighthSec;
  const numSamples = Math.max(1, Math.floor(totalSec * sampleRate));

  const left = new Float32Array(numSamples);
  const right = new Float32Array(numSamples);

  const chordDurSec = stepsPerChord * eighthSec;
  const chordSamples = Math.floor(chordDurSec * sampleRate);

  for (let c = 0; c < chordCount * cycles; c++) {
    const chord = session.chords[c % chordCount];
    const startSample = Math.floor(c * chordDurSec * sampleRate);
    const endSample = Math.min(numSamples, startSample + chordSamples);
    const len = endSample - startSample;
    if (len <= 0) continue;

    for (let v = 0; v < chord.length; v++) {
      const baseFreq = v === 0 ? chord[v] * 0.5 : chord[v];
      const detuneRatio = Math.pow(2, ((v - 2) * 3.2) / 1200);
      const freqL = baseFreq * detuneRatio;
      const freqR = baseFreq / detuneRatio;
      const amp = v === 0 ? 0.14 : 0.068;
      const panL = v % 2 === 0 ? 0.62 : 0.42;
      const panR = 1 - panL;

      for (let i = 0; i < len; i++) {
        const t = i / sampleRate;
        const norm = i / len;
        // Soft attack + warm sustain + smooth tail so chord transitions never click
        let env;
        if (t < 0.22) env = t / 0.22;
        else if (norm > 0.86) env = Math.max(0, (1 - norm) / 0.14);
        else env = 1 - norm * 0.28;

        const wL = Math.sin(TWO_PI * freqL * t) + 0.18 * Math.sin(TWO_PI * freqL * 2 * t);
        const wR = Math.sin(TWO_PI * freqR * t) + 0.18 * Math.sin(TWO_PI * freqR * 2 * t);
        const idx = startSample + i;
        left[idx] += wL * env * amp * panL;
        right[idx] += wR * env * amp * panR;
      }
    }
  }

  // Gentle Rhodes bell melody & soft pillowy heartbeat pulse
  const stepSamples = Math.floor(eighthSec * sampleRate);
  for (let s = 0; s < totalSteps; s++) {
    const stepInBar = s % 8;
    const startSample = Math.floor(s * eighthSec * sampleRate);

    const melFreq = session.melody[stepInBar];
    if (melFreq > 0 && (s % 16 < 12 || stepInBar % 2 === 0)) {
      const noteLen = Math.min(numSamples - startSample, Math.floor(eighthSec * 2.1 * sampleRate));
      const panL = stepInBar % 4 < 2 ? 0.58 : 0.42;
      const panR = 1 - panL;
      for (let i = 0; i < noteLen; i++) {
        const t = i / sampleRate;
        const env = (t < 0.02 ? t / 0.02 : 1) * Math.exp(-t * 3.1);
        const sig = (Math.sin(TWO_PI * melFreq * t) + 0.22 * Math.sin(TWO_PI * melFreq * 2 * t)) * env * 0.07;
        left[startSample + i] += sig * panL;
        right[startSample + i] += sig * panR;
      }
    }

    if (stepInBar === 0 || stepInBar === 5) {
      const kickAmp = stepInBar === 0 ? 0.16 : 0.095;
      const kickLen = Math.min(numSamples - startSample, Math.floor(0.22 * sampleRate));
      let ph = 0;
      for (let i = 0; i < kickLen; i++) {
        const t = i / sampleRate;
        const f = 40 + 56 * Math.exp(-t * 22);
        ph += (TWO_PI * f) / sampleRate;
        const env = (t < 0.008 ? t / 0.008 : 1) * Math.exp(-t * 14);
        const sig = Math.sin(ph) * env * kickAmp;
        left[startSample + i] += sig;
        right[startSample + i] += sig;
      }
    }
  }

  // Tiny loop boundary crossfade (60ms) so looping is 100% click-free
  const fadeSamples = Math.min(Math.floor(sampleRate * 0.06), Math.floor(numSamples / 8));
  for (let i = 0; i < fadeSamples; i++) {
    const g = i / fadeSamples;
    left[i] *= g;
    right[i] *= g;
    left[numSamples - 1 - i] *= g;
    right[numSamples - 1 - i] *= g;
  }

  // Encode stereo 16-bit PCM WAV
  const dataSize = numSamples * 4;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
  };

  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, 2, true); // Stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataSize, true);

  let pos = 44;
  for (let i = 0; i < numSamples; i++) {
    // Gentle soft-clip warmth
    const l = Math.tanh(left[i] * 1.18);
    const r = Math.tanh(right[i] * 1.18);
    view.setInt16(pos, Math.max(-32768, Math.min(32767, Math.round(l * 32767))), true);
    view.setInt16(pos + 2, Math.max(-32768, Math.min(32767, Math.round(r * 32767))), true);
    pos += 4;
  }

  const blob = new Blob([buffer], { type: "audio/wav" });
  const url = URL.createObjectURL(blob);
  session.duration = Math.round(totalSec);
  studioWavCache.set(session.id, url);
  return url;
}

class MosaAudioEngine {
  constructor() {
    this.savedQueue = STUDIO_SESSIONS.map((t) => ({ ...t }));
    this.activeList = this.savedQueue;
    this.currentTrackObj = this.savedQueue[0];
    this.isPlaying = false;
    this.isBuffering = false;
    this.shuffle = false;
    this.repeatMode = "off"; // "off" | "all" | "one"
    this.preset = "pure";
    this.volume = 0.8;
    this.muted = false;

    this.lastPosSyncMs = 0;
    this.consecutiveAudioErrors = 0;
    this.consecutiveYtErrors = 0;
    this.failedYtVideoIds = new Set();
    this.altAttemptCounts = new Map();
    this.isFindingAlt = false;

    // Native Android ExoPlayer Foreground Service bridge (v1.0.8+ APK)
    this.androidNativeActive = false;
    this.androidVideoMode = false;
    this.androidNativePos = 0;
    this.androidNativeDur = 0;
    this.androidNativeLastTickMs = 0;
    this.androidFallbackIds = new Set();
    this.androidPendingSeekSec = 0;

    // Persistent DOM-attached native <audio> element (kept OUTSIDE AudioContext so iOS Safari
    // & Android Chrome keep playing seamlessly when opening WhatsApp, switching tabs, or locking screen!)
    this.audioEl = this.createNativeAudioElement();
    this.bindNativeAudioEvents();

    this.initMediaSession();
    this.initVisibilitySync();

    // Official YouTube IFrame Player API state
    this.ytPlayer = null;
    this.ytReady = false;
    this.ytMountId = "yt-player-mount";
    this.pendingYtVideoId = null;
    this.ytLoadingApi = false;

    this.synthBins = new Uint8Array(128);
    this.onTrackEnded = null;
    this.onTracksUpdated = null;
    this.onStateChange = null;
    this.onAudioError = null;
  }

  createNativeAudioElement() {
    let el = document.getElementById("mosa-native-audio");
    if (!el) {
      el = document.createElement("audio");
      el.id = "mosa-native-audio";
      el.className = "visually-hidden";
      el.setAttribute("playsinline", "");
      el.setAttribute("webkit-playsinline", "");
      el.setAttribute("x-webkit-airplay", "allow");
      el.preload = "auto";
      if (document.body) {
        document.body.appendChild(el);
      } else {
        window.addEventListener("DOMContentLoaded", () => {
          if (!el.isConnected && document.body) document.body.appendChild(el);
        });
      }
    }
    el.playsInline = true;
    el.volume = this.volume;
    el.muted = this.muted;
    return el;
  }

  isNativeAudioTrack(track) {
    return Boolean(track && (track.type === "file" || track.type === "stream" || track.type === "synth"));
  }

  hasNativeAndroidEngine() {
    try {
      return Boolean(
        window.MosaAndroid &&
        typeof window.MosaAndroid.playNativeQueue === "function" &&
        window.MosaAndroid.isNativeAudioAvailable?.()
      );
    } catch {
      return false;
    }
  }

  shouldUseAndroidNative(track = this.currentTrack) {
    return Boolean(
      this.hasNativeAndroidEngine() &&
      !this.androidVideoMode &&
      track &&
      track.type === "youtube" &&
      track.videoId &&
      !this.androidFallbackIds.has(track.videoId)
    );
  }

  isBackgroundSafe(track = this.currentTrack) {
    return this.isNativeAudioTrack(track) || this.shouldUseAndroidNative(track);
  }

  serializeQueueForAndroid(list) {
    const arr = (Array.isArray(list) && list.length > 0 ? list : [this.currentTrack]).filter(Boolean).slice(0, 80);
    return arr.map((t) => ({
      id: t.id || "",
      videoId: t.videoId || "",
      title: t.title || "Mosa Music",
      artist: t.artist || "Mosa Music",
      album: t.album || "Mosa Music",
      artwork: t.artwork || "",
      duration: Math.max(0, Math.round(Number(t.duration) || 0)),
      type: t.type || "youtube",
      url: t.url || "",
    }));
  }

  startAndroidNativeQueue(autoPlay = true, seekSec = 0) {
    const track = this.currentTrack;
    if (!track || !this.hasNativeAndroidEngine()) return false;
    const list = this.activeList.length > 0 ? this.activeList : this.savedQueue;
    const compact = this.serializeQueueForAndroid(list);
    let idx = compact.findIndex((t) => t.id === track.id || (track.videoId && t.videoId === track.videoId));
    if (idx === -1) {
      compact.unshift({
        id: track.id || "",
        videoId: track.videoId || "",
        title: track.title || "Mosa Music",
        artist: track.artist || "Mosa Music",
        album: track.album || "Mosa Music",
        artwork: track.artwork || "",
        duration: Math.max(0, Math.round(Number(track.duration) || 0)),
        type: track.type || "youtube",
        url: track.url || "",
      });
      idx = 0;
    }
    this.audioEl.pause();
    this.pauseYouTubeOnly();
    this.androidNativeActive = true;
    this.androidNativePos = Math.max(0, seekSec || 0);
    this.androidNativeDur = Number(track.duration) || 0;
    this.androidNativeLastTickMs = Date.now();
    this.androidPendingSeekSec = seekSec > 1 ? seekSec : 0;
    this.isBuffering = autoPlay;
    this.isPlaying = autoPlay;
    try {
      window.MosaAndroid.nativeSetVolume?.(this.volume, this.muted);
      window.MosaAndroid.playNativeQueue(
        JSON.stringify(compact),
        idx,
        Boolean(autoPlay),
        Boolean(this.shuffle),
        this.repeatMode
      );
    } catch {
      this.androidNativeActive = false;
      return false;
    }
    if (this.onStateChange) this.onStateChange();
    return true;
  }

  syncFromAndroidNative(rawState) {
    let st = rawState;
    if (typeof rawState === "string") {
      try {
        st = JSON.parse(rawState);
      } catch {
        return;
      }
    }
    if (!st || typeof st !== "object") return;
    if (!st.nativeMode) {
      if (this.androidNativeActive) {
        this.androidNativeActive = false;
        this.isPlaying = false;
        this.isBuffering = false;
        if (this.onStateChange) this.onStateChange();
      }
      return;
    }

    this.androidNativeActive = true;
    this.isPlaying = Boolean(st.isPlaying);
    this.isBuffering = Boolean(st.isBuffering);
    this.androidNativePos = Math.max(0, Number(st.currentSec) || 0);
    if (Number(st.durationSec) > 0) {
      this.androidNativeDur = Number(st.durationSec);
    }
    this.androidNativeLastTickMs = Date.now();

    if (st.trackId && this.currentTrackObj?.id !== st.trackId) {
      const found =
        this.activeList.find((t) => t.id === st.trackId || (st.videoId && t.videoId === st.videoId)) ||
        this.savedQueue.find((t) => t.id === st.trackId || (st.videoId && t.videoId === st.videoId));
      if (found) {
        this.currentTrackObj = found;
      } else if (st.videoId) {
        this.currentTrackObj = {
          id: st.trackId,
          videoId: st.videoId,
          title: st.title || "Mosa Music",
          artist: st.artist || "Mosa Music",
          album: st.album || "Mosa Music",
          artwork: st.artwork || "",
          duration: Math.round(this.androidNativeDur || 0),
          type: "youtube",
          source: "youtube",
        };
      }
    }
    if (this.currentTrackObj && this.androidNativeDur > 0) {
      this.currentTrackObj.duration = Math.round(this.androidNativeDur);
    }

    if (this.androidPendingSeekSec > 1 && this.isPlaying && !this.isBuffering) {
      const targetSec = this.androidPendingSeekSec;
      this.androidPendingSeekSec = 0;
      try {
        window.MosaAndroid.nativeSeekTo?.(targetSec);
      } catch {}
    }

    if (this.onStateChange) this.onStateChange();
  }

  handleAndroidNativeFallback(videoId) {
    if (videoId) this.androidFallbackIds.add(videoId);
    this.androidNativeActive = false;
    if (this.currentTrackObj?.type === "youtube" && (!videoId || this.currentTrackObj.videoId === videoId)) {
      this.play();
    }
  }

  setAndroidVideoMode(enabled) {
    const next = Boolean(enabled);
    if (!this.hasNativeAndroidEngine() || this.androidVideoMode === next) return;
    const wasPlaying = this.isPlaying;
    const curSec = this.getTimeInfo().current || 0;
    this.androidVideoMode = next;
    const track = this.currentTrackObj;
    if (!track || track.type !== "youtube") return;

    if (next) {
      // Switch from Native ExoPlayer -> YouTube IFrame for Video viewing
      if (this.androidNativeActive) {
        this.androidNativeActive = false;
        try {
          window.MosaAndroid.nativeStopForWebView?.();
        } catch {}
      }
      if (wasPlaying) {
        this.play();
        if (curSec > 2) {
          window.setTimeout(() => {
            if (this.ytPlayer && this.ytReady) {
              try { this.ytPlayer.seekTo(curSec, true); } catch {}
            }
          }, 850);
        }
      }
    } else {
      // Switch back from YouTube IFrame -> Native ExoPlayer for uninterrupted background playback
      this.pauseYouTubeOnly();
      if (wasPlaying && this.shouldUseAndroidNative(track)) {
        this.startAndroidNativeQueue(true, curSec);
      }
    }
  }

  resolveTrackAudioUrl(track) {
    if (!track) return "";
    if (track.type === "synth") {
      return buildStudioSessionWavUrl(track);
    }
    return track.url || "";
  }

  bindNativeAudioEvents() {
    this.audioEl.addEventListener("ended", () => {
      if (!this.isNativeAudioTrack(this.currentTrackObj)) return;
      // Do NOT mark playbackState = "paused" before advancing; keep OS background audio session alive!
      if (this.onTrackEnded) {
        this.onTrackEnded();
      } else {
        this.isPlaying = false;
        this.isBuffering = false;
        this.syncMediaSession();
        if (this.onStateChange) this.onStateChange();
      }
    });

    this.audioEl.addEventListener("waiting", () => {
      if (!this.isNativeAudioTrack(this.currentTrackObj)) return;
      this.isBuffering = true;
      if (this.onStateChange) this.onStateChange();
    });

    this.audioEl.addEventListener("playing", () => {
      if (!this.isNativeAudioTrack(this.currentTrackObj)) return;
      this.consecutiveAudioErrors = 0;
      this.isBuffering = false;
      this.isPlaying = true;
      if (Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0) {
        this.currentTrackObj.duration = Math.round(this.audioEl.duration);
      }
      this.syncMediaSession(true);
      if (this.onStateChange) this.onStateChange();
    });

    this.audioEl.addEventListener("play", () => {
      if (!this.isNativeAudioTrack(this.currentTrackObj)) return;
      this.isPlaying = true;
      this.syncMediaSession(true);
      if (this.onStateChange) this.onStateChange();
    });

    this.audioEl.addEventListener("pause", () => {
      if (!this.isNativeAudioTrack(this.currentTrackObj)) return;
      if (this.audioEl.ended) return;
      this.isBuffering = false;
      this.isPlaying = false;
      this.syncMediaSession(true);
      if (this.onStateChange) this.onStateChange();
    });

    this.audioEl.addEventListener("loadedmetadata", () => {
      if (!this.isNativeAudioTrack(this.currentTrackObj)) return;
      if (Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0) {
        this.currentTrackObj.duration = Math.round(this.audioEl.duration);
        this.syncMediaSession(true);
        if (this.onStateChange) this.onStateChange();
      }
    });

    // Keeps Lock Screen / Notification scrubber accurate while user is in WhatsApp (rAF is paused there!)
    this.audioEl.addEventListener("timeupdate", () => {
      if (!this.isPlaying || !this.isNativeAudioTrack(this.currentTrackObj)) return;
      const now = Date.now();
      if (now - this.lastPosSyncMs >= 4500) {
        this.lastPosSyncMs = now;
        this.syncMediaSession(false);
      }
    });

    this.audioEl.addEventListener("error", () => {
      if (!this.isNativeAudioTrack(this.currentTrackObj) || !this.isPlaying) return;
      this.isBuffering = false;
      this.isPlaying = false;
      this.consecutiveAudioErrors++;
      const title = this.currentTrackObj?.title || "Track";
      if (this.onAudioError) {
        this.onAudioError(`Unable to stream "${title}". Trying next nonstop track...`);
      }
      if (this.consecutiveAudioErrors <= 3 && this.activeList.length > 1) {
        window.setTimeout(() => this.stepTrack(1), 500);
      } else {
        this.syncMediaSession(true);
        if (this.onStateChange) this.onStateChange();
      }
    });
  }

  get currentTrack() {
    return this.currentTrackObj || this.savedQueue[0];
  }

  initYouTubeApi(mountId = "yt-player-mount") {
    this.ytMountId = mountId;
    if (this.ytReady || this.ytLoadingApi) return;

    const createPlayer = () => {
      if (this.ytPlayer || !window.YT || !window.YT.Player) return;
      const host = document.getElementById(this.ytMountId);
      if (!host) return;

      this.ytPlayer = new window.YT.Player(this.ytMountId, {
        width: "100%",
        height: "100%",
        playerVars: {
          autoplay: 0,
          controls: 1,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            this.ytReady = true;
            try {
              const iframe = this.ytPlayer.getIframe?.();
              if (iframe) {
                iframe.setAttribute("referrerpolicy", "strict-origin-when-cross-origin");
                iframe.setAttribute("allow", "autoplay; encrypted-media; picture-in-picture");
              }
            } catch {}
            this.ytPlayer.setVolume(Math.round(this.volume * 100));
            if (this.muted) this.ytPlayer.mute();
            if (this.pendingYtVideoId) {
              const vid = this.pendingYtVideoId;
              this.pendingYtVideoId = null;
              this.ytPlayer.loadVideoById(vid);
            }
          },
          onStateChange: (ev) => {
            if (!this.currentTrackObj || this.currentTrackObj.type !== "youtube") return;
            const YTState = window.YT.PlayerState;
            if (ev.data === YTState.PLAYING) {
              this.consecutiveYtErrors = 0;
              this.isBuffering = false;
              this.isPlaying = true;
              const liveDur = this.ytPlayer.getDuration();
              if (Number.isFinite(liveDur) && liveDur > 0) {
                this.currentTrackObj.duration = Math.round(liveDur);
              }
              this.syncMediaSession(true);
              if (this.onStateChange) this.onStateChange();
            } else if (ev.data === YTState.BUFFERING) {
              this.isBuffering = true;
              if (this.onStateChange) this.onStateChange();
            } else if (ev.data === YTState.PAUSED) {
              this.isBuffering = false;
              this.isPlaying = false;
              this.syncMediaSession(true);
              if (this.onStateChange) this.onStateChange();
            } else if (ev.data === YTState.ENDED) {
              this.isBuffering = false;
              this.isPlaying = false;
              this.syncMediaSession(true);
              if (this.onTrackEnded) this.onTrackEnded();
            }
          },
          onError: (ev) => {
            if (!this.currentTrackObj || this.currentTrackObj.type !== "youtube") return;
            const failedTrack = this.currentTrackObj;
            const failedVid = failedTrack.videoId;
            if (failedVid) this.failedYtVideoIds.add(failedVid);

            this.isBuffering = false;
            this.isPlaying = false;
            this.consecutiveYtErrors++;

            const trackKey = failedTrack.id || failedVid || failedTrack.title;
            const attempts = this.altAttemptCounts.get(trackKey) || 0;
            const canTryAlt = (ev.data === 101 || ev.data === 150 || ev.data === 153 || ev.data === 100) && attempts < 2 && !this.isFindingAlt;

            if (canTryAlt) {
              this.altAttemptCounts.set(trackKey, attempts + 1);
              this.isFindingAlt = true;
              this.isBuffering = true;
              if (this.onAudioError) {
                this.onAudioError(`Mencari versi pemutar lain untuk "${failedTrack.title}"...`);
              }
              const excludeList = Array.from(this.failedYtVideoIds).slice(-12).join(",");
              const params = new URLSearchParams({
                title: failedTrack.title || "",
                artist: failedTrack.artist || "",
                duration: String(failedTrack.duration || 0),
                exclude: excludeList,
              });
              fetch(`/api/alt-video?${params.toString()}`)
                .then((r) => r.json())
                .then((data) => {
                  this.isFindingAlt = false;
                  if (this.currentTrackObj !== failedTrack) return;
                  if (data && data.found && data.track && data.track.videoId && !this.failedYtVideoIds.has(data.track.videoId)) {
                    failedTrack.videoId = data.track.videoId;
                    if (data.track.duration > 30) failedTrack.duration = data.track.duration;
                    this.isBuffering = true;
                    this.isPlaying = true;
                    if (this.ytReady && this.ytPlayer) {
                      this.ytPlayer.loadVideoById(data.track.videoId);
                    } else {
                      this.pendingYtVideoId = data.track.videoId;
                    }
                    if (this.onStateChange) this.onStateChange();
                    return;
                  }
                  this.isBuffering = false;
                  this.isPlaying = false;
                  if (this.onAudioError) {
                    this.onAudioError(`"${failedTrack.title}" tidak tersedia untuk diputar. Lanjut ke lagu berikutnya.`);
                  }
                  if (this.consecutiveYtErrors <= 4 && this.activeList.length > 1) {
                    window.setTimeout(() => this.stepTrack(1), 500);
                  } else if (this.onStateChange) {
                    this.onStateChange();
                  }
                })
                .catch(() => {
                  this.isFindingAlt = false;
                  this.isBuffering = false;
                  if (this.currentTrackObj === failedTrack && this.consecutiveYtErrors <= 4 && this.activeList.length > 1) {
                    window.setTimeout(() => this.stepTrack(1), 500);
                  }
                });
              return;
            }

            if (this.onAudioError) {
              this.onAudioError(`"${failedTrack.title}" tidak dapat diputar. Lanjut ke lagu berikutnya.`);
            }
            if (this.consecutiveYtErrors <= 4 && this.activeList.length > 1) {
              window.setTimeout(() => this.stepTrack(1), 650);
            } else if (this.onStateChange) {
              this.onStateChange();
            }
          },
        },
      });
    };

    if (window.YT && window.YT.Player) {
      createPlayer();
      return;
    }

    this.ytLoadingApi = true;
    const prevCallback = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      this.ytLoadingApi = false;
      if (typeof prevCallback === "function") prevCallback();
      createPlayer();
    };

    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      tag.async = true;
      document.head.appendChild(tag);
    }
  }

  initMediaSession() {
    if (!("mediaSession" in navigator)) return;
    const ms = navigator.mediaSession;
    const safeHandler = (action, fn) => {
      try {
        ms.setActionHandler(action, fn);
      } catch {}
    };
    safeHandler("play", () => this.play());
    safeHandler("pause", () => this.pause());
    safeHandler("stop", () => this.pause());
    safeHandler("previoustrack", () => this.stepTrack(-1));
    safeHandler("nexttrack", () => this.stepTrack(1));
    safeHandler("seekbackward", (details) => {
      const info = this.getTimeInfo();
      if (info.duration > 0) this.seek(Math.max(0, info.current - (details?.seekOffset || 10)) / info.duration);
    });
    safeHandler("seekforward", (details) => {
      const info = this.getTimeInfo();
      if (info.duration > 0) this.seek(Math.min(info.duration, info.current + (details?.seekOffset || 10)) / info.duration);
    });
    safeHandler("seekto", (details) => {
      const info = this.getTimeInfo();
      if (info.duration > 0 && Number.isFinite(details?.seekTime)) {
        this.seek(details.seekTime / info.duration);
      }
    });
  }

  syncMediaSession(updateMetadata = true) {
    if (!("mediaSession" in navigator)) return;
    const track = this.currentTrack;
    if (!track) return;
    try {
      if (updateMetadata && typeof window.MediaMetadata === "function") {
        const rawArt = track.artwork && !track.artwork.startsWith("data:image/svg")
          ? track.artwork
          : "assets/icon-512.png";
        const artUrl = new URL(rawArt, window.location.origin).href;
        const artType = /\.png(\?|$)/i.test(artUrl) ? "image/png" : "image/jpeg";
        navigator.mediaSession.metadata = new window.MediaMetadata({
          title: track.title || "Mosa Listening",
          artist: track.artist || "Mosa Listening",
          album: track.album || "Mosa Listening",
          artwork: [
            { src: artUrl, sizes: "480x480", type: artType },
            { src: artUrl, sizes: "512x512", type: artType },
          ],
        });
      }
      navigator.mediaSession.playbackState = this.isPlaying ? "playing" : "paused";
      const info = this.getTimeInfo();
      if (navigator.mediaSession.setPositionState && Number.isFinite(info.duration) && info.duration > 0) {
        navigator.mediaSession.setPositionState({
          duration: info.duration,
          playbackRate: 1,
          position: Math.max(0, Math.min(info.current, info.duration)),
        });
      }
    } catch {}
  }

  initVisibilitySync() {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState !== "visible") return;

      if (this.isNativeAudioTrack(this.currentTrackObj)) {
        const active = !this.audioEl.paused && !this.audioEl.ended;
        if (active !== this.isPlaying) {
          this.isPlaying = active;
          this.syncMediaSession(true);
          if (this.onStateChange) this.onStateChange();
        }
        return;
      }

      if (this.currentTrackObj?.type === "youtube" && this.ytPlayer && this.ytReady && window.YT?.PlayerState) {
        try {
          const st = this.ytPlayer.getPlayerState();
          const ytActive = st === window.YT.PlayerState.PLAYING || st === window.YT.PlayerState.BUFFERING;
          if (ytActive !== this.isPlaying) {
            this.isPlaying = ytActive;
            this.syncMediaSession(true);
            if (this.onStateChange) this.onStateChange();
          }
        } catch {}
      }
    });
  }

  applyPreset(presetKey) {
    this.preset = ACOUSTIC_PRESETS[presetKey] ? presetKey : "pure";
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.muted && this.volume > 0) this.muted = false;
    this.audioEl.volume = this.volume;
    this.audioEl.muted = this.muted;
    if (this.hasNativeAndroidEngine()) {
      try { window.MosaAndroid.nativeSetVolume?.(this.volume, this.muted); } catch {}
    }
    if (this.ytPlayer && this.ytReady) {
      if (this.muted) this.ytPlayer.mute();
      else this.ytPlayer.unMute();
      this.ytPlayer.setVolume(Math.round(this.volume * 100));
    }
  }

  toggleMute() {
    this.muted = !this.muted;
    this.audioEl.muted = this.muted;
    if (this.hasNativeAndroidEngine()) {
      try { window.MosaAndroid.nativeSetVolume?.(this.volume, this.muted); } catch {}
    }
    if (this.ytPlayer && this.ytReady) {
      if (this.muted) this.ytPlayer.mute();
      else this.ytPlayer.unMute();
    }
    return this.muted;
  }

  pauseYouTubeOnly() {
    if (this.ytPlayer && this.ytReady && typeof this.ytPlayer.pauseVideo === "function") {
      try {
        this.ytPlayer.pauseVideo();
      } catch {}
    }
  }

  stopAllEngines() {
    this.audioEl.pause();
    this.pauseYouTubeOnly();
    if (this.androidNativeActive) {
      this.androidNativeActive = false;
      try { window.MosaAndroid.nativeStopForWebView?.(); } catch {}
    }
  }

  play() {
    const track = this.currentTrack;
    if (!track) return;

    if (this.shouldUseAndroidNative(track)) {
      if (this.androidNativeActive) {
        this.isPlaying = true;
        try { window.MosaAndroid.nativePlay?.(); } catch {}
        if (this.onStateChange) this.onStateChange();
        return;
      }
      if (this.startAndroidNativeQueue(true, 0)) return;
    }

    if (track.type === "youtube") {
      if (this.androidNativeActive) {
        this.androidNativeActive = false;
        try { window.MosaAndroid.nativeStopForWebView?.(); } catch {}
      }
      this.audioEl.pause();
      this.initYouTubeApi(this.ytMountId);
      this.isBuffering = true;
      this.isPlaying = true;

      if (this.ytReady && this.ytPlayer) {
        const loadedId = this.ytPlayer.getVideoData?.()?.video_id;
        if (loadedId === track.videoId) {
          this.ytPlayer.playVideo();
        } else {
          this.ytPlayer.loadVideoById(track.videoId);
        }
      } else {
        this.pendingYtVideoId = track.videoId;
      }
      this.syncMediaSession(true);
      if (this.onStateChange) this.onStateChange();
      return;
    }

    // Native HTML5 <audio> path: Audius stream, PC Music folder, local uploaded audio, or Studio WAV loop!
    this.pauseYouTubeOnly();
    const resolvedUrl = this.resolveTrackAudioUrl(track);
    if (!resolvedUrl) return;

    this.audioEl.loop = track.type === "synth" && this.repeatMode !== "all";
    this.audioEl.volume = this.volume;
    this.audioEl.muted = this.muted;

    const targetHref = resolvedUrl.startsWith("blob:")
      ? resolvedUrl
      : new URL(resolvedUrl, window.location.origin).href;

    if (this.audioEl.src !== targetHref) {
      this.audioEl.src = resolvedUrl;
    }

    this.isBuffering = track.type === "stream";
    this.isPlaying = true;

    const playPromise = this.audioEl.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        this.isBuffering = false;
        this.isPlaying = false;
        this.syncMediaSession(true);
        if (this.onStateChange) this.onStateChange();
      });
    }

    this.syncMediaSession(true);
    if (this.onStateChange) this.onStateChange();
  }

  pause() {
    this.isPlaying = false;
    this.isBuffering = false;
    if (this.androidNativeActive) {
      try { window.MosaAndroid.nativePause?.(); } catch {}
      if (this.onStateChange) this.onStateChange();
      return;
    }
    this.stopAllEngines();
    this.syncMediaSession(true);
    if (this.onStateChange) this.onStateChange();
  }

  togglePlay() {
    if (this.isPlaying) this.pause();
    else this.play();
    return this.isPlaying;
  }

  playTrackFromList(track, list, autoPlay = true) {
    if (!track) return;
    if (Array.isArray(list) && list.length > 0) {
      this.activeList = list;
    }
    const sameTrack = this.currentTrackObj && this.currentTrackObj.id === track.id;
    if (sameTrack && autoPlay) {
      this.togglePlay();
      return;
    }

    this.consecutiveYtErrors = 0;
    this.consecutiveAudioErrors = 0;

    const nextIsNative = this.isNativeAudioTrack(track);
    const prevWasNative = this.isNativeAudioTrack(this.currentTrackObj);

    // Keep iOS/Android background audio session alive when transitioning directly between native tracks!
    if (nextIsNative && prevWasNative && autoPlay) {
      this.pauseYouTubeOnly();
    } else {
      this.stopAllEngines();
    }

    this.currentTrackObj = track;

    if (this.shouldUseAndroidNative(track)) {
      if (autoPlay) {
        this.startAndroidNativeQueue(true, 0);
      } else {
        this.androidNativeActive = false;
        if (this.onStateChange) this.onStateChange();
      }
      return;
    }

    if (nextIsNative) {
      const resolvedUrl = this.resolveTrackAudioUrl(track);
      this.audioEl.loop = track.type === "synth" && this.repeatMode !== "all";
      if (resolvedUrl) {
        this.audioEl.src = resolvedUrl;
        try {
          this.audioEl.currentTime = 0;
        } catch {}
      }
    }

    if (autoPlay) {
      this.play();
    } else {
      this.syncMediaSession(true);
      if (this.onStateChange) this.onStateChange();
    }
  }

  toggleShuffle() {
    this.shuffle = !this.shuffle;
    if (this.hasNativeAndroidEngine()) {
      try { window.MosaAndroid.nativeSetModes?.(this.shuffle, this.repeatMode); } catch {}
    }
    if (this.onStateChange) this.onStateChange();
    return this.shuffle;
  }

  cycleRepeatMode() {
    this.repeatMode = this.repeatMode === "off" ? "all" : this.repeatMode === "all" ? "one" : "off";
    if (this.currentTrackObj?.type === "synth") {
      this.audioEl.loop = this.repeatMode !== "all";
    }
    if (this.hasNativeAndroidEngine()) {
      try { window.MosaAndroid.nativeSetModes?.(this.shuffle, this.repeatMode); } catch {}
    }
    if (this.onStateChange) this.onStateChange();
    return this.repeatMode;
  }

  stepTrack(delta, fromTrackEnd = false) {
    if (this.androidNativeActive && !fromTrackEnd) {
      try {
        window.MosaAndroid.nativeStep?.(delta >= 0 ? 1 : -1);
        return;
      } catch {}
    }
    const list = this.activeList.length > 0 ? this.activeList : this.savedQueue;
    if (list.length === 0) return;

    if (fromTrackEnd && this.repeatMode === "one") {
      if (this.isNativeAudioTrack(this.currentTrackObj)) {
        try {
          this.audioEl.currentTime = 0;
        } catch {}
        this.audioEl.play().catch(() => {});
        this.isPlaying = true;
        this.syncMediaSession(false);
        if (this.onStateChange) this.onStateChange();
        return;
      }
      this.seek(0);
      this.play();
      if (this.onStateChange) this.onStateChange();
      return;
    }

    const idx = list.findIndex((t) => t.id === this.currentTrack.id);
    let nextIdx;
    if (this.shuffle && list.length > 1) {
      do {
        nextIdx = Math.floor(Math.random() * list.length);
      } while (nextIdx === idx);
    } else {
      nextIdx = idx === -1 ? 0 : (idx + delta + list.length) % list.length;
    }

    // Directly start next track synchronously (essential for iOS/Android background auto-next!)
    const nextTrack = list[nextIdx];
    if (nextTrack && nextTrack.id === this.currentTrackObj?.id) {
      try {
        this.audioEl.currentTime = 0;
      } catch {}
      this.play();
      return;
    }
    this.playTrackFromList(nextTrack, list, true);
  }

  saveToQueue(track) {
    if (!track) return false;
    if (this.savedQueue.some((t) => t.id === track.id)) return false;
    this.savedQueue.unshift({ ...track });
    if (this.onTracksUpdated) this.onTracksUpdated();
    return true;
  }

  removeFromQueue(trackId) {
    const idx = this.savedQueue.findIndex((t) => t.id === trackId);
    if (idx === -1) return false;
    this.savedQueue.splice(idx, 1);
    if (this.onTracksUpdated) this.onTracksUpdated();
    return true;
  }

  seek(ratio) {
    const clamped = Math.max(0, Math.min(1, ratio));
    const track = this.currentTrack;
    if (this.androidNativeActive) {
      const dur = this.androidNativeDur || track?.duration || 0;
      if (dur > 0) {
        const target = clamped * dur;
        this.androidNativePos = target;
        this.androidNativeLastTickMs = Date.now();
        try { window.MosaAndroid.nativeSeekTo?.(target); } catch {}
      }
      return;
    }
    if (track.type === "youtube") {
      if (this.ytPlayer && this.ytReady) {
        const dur = this.ytPlayer.getDuration?.() || track.duration || 0;
        if (dur > 0) this.ytPlayer.seekTo(clamped * dur, true);
      }
      return;
    }
    if (this.isNativeAudioTrack(track)) {
      if (Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0) {
        this.audioEl.currentTime = clamped * this.audioEl.duration;
        this.syncMediaSession(false);
      }
    }
  }

  getTimeInfo() {
    const track = this.currentTrack;
    if (!track) return { current: 0, duration: 0, ratio: 0 };

    if (this.androidNativeActive) {
      const dur = this.androidNativeDur || track.duration || 0;
      const elapsed =
        this.isPlaying && !this.isBuffering && this.androidNativeLastTickMs > 0
          ? Math.max(0, (Date.now() - this.androidNativeLastTickMs) / 1000)
          : 0;
      const cur = dur > 0 ? Math.min(dur, this.androidNativePos + elapsed) : this.androidNativePos + elapsed;
      return {
        current: Math.max(0, cur),
        duration: dur,
        ratio: dur > 0 ? clampVal(cur / dur) : 0,
      };
    }

    if (track.type === "youtube") {
      if (this.ytPlayer && this.ytReady) {
        const dur = this.ytPlayer.getDuration?.() || track.duration || 0;
        const cur = this.ytPlayer.getCurrentTime?.() || 0;
        return {
          current: Math.max(0, cur),
          duration: dur,
          ratio: dur > 0 ? clampVal(cur / dur) : 0,
        };
      }
      return { current: 0, duration: track.duration || 0, ratio: 0 };
    }

    const dur =
      Number.isFinite(this.audioEl.duration) && this.audioEl.duration > 0
        ? this.audioEl.duration
        : track.duration || 0;
    const cur = this.audioEl.currentTime || 0;
    return {
      current: cur,
      duration: dur,
      ratio: dur > 0 ? clampVal(cur / dur) : 0,
    };
  }

  addLocalFiles(fileList) {
    const added = [];
    for (const file of fileList) {
      if (!file.type.startsWith("audio/") && !/\.(mp3|wav|ogg|flac|m4a|aac|opus)$/i.test(file.name)) {
        continue;
      }
      const cleanTitle = file.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ");
      const url = URL.createObjectURL(file);
      const item = {
        id: `local-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: cleanTitle,
        artist: "Local audio · Nonstop",
        album: "Uploaded track",
        mood: file.type.replace("audio/", "").toUpperCase() || "Local",
        artwork: "",
        duration: 0,
        type: "file",
        source: "local-upload",
        bgReady: true,
        url,
      };
      this.savedQueue.unshift(item);
      added.push(item);

      const probe = new Audio();
      probe.src = url;
      probe.addEventListener("loadedmetadata", () => {
        if (Number.isFinite(probe.duration)) {
          item.duration = Math.round(probe.duration);
          if (this.onTracksUpdated) this.onTracksUpdated();
        }
      });
    }
    return added;
  }

  getVisualizerEnergy(nowSec) {
    if (!this.isPlaying) {
      return { bass: 0.14, mid: 0.12, treble: 0.09, bins: null };
    }

    // Musical rhythmic harmonic model synchronized to playback clock
    // (Keeps native <audio> cleanly detached from AudioContext so mobile background play never suspends!)
    const t = nowSec;
    const pulse = Math.pow(Math.abs(Math.sin(t * 2.85)), 2.2);
    const groove = 0.5 + 0.5 * Math.sin(t * 5.7 + Math.sin(t * 1.1));
    const shimmer = 0.5 + 0.5 * Math.cos(t * 8.4 + 0.7);
    const volScale = this.muted ? 0.15 : 0.4 + this.volume * 0.6;

    for (let i = 0; i < 64; i++) {
      const band = i / 64;
      const harmonic =
        Math.sin(t * (3.1 + band * 6.5) + i * 0.42) * 0.45 +
        Math.cos(t * (1.8 + band * 4.0) - i * 0.25) * 0.35 +
        pulse * (1 - band * 0.7) * 0.65;
      const val = clampVal(0.22 + harmonic * 0.55) * volScale;
      this.synthBins[i] = Math.round(val * 255);
    }

    return {
      bass: (0.28 + pulse * 0.58) * volScale,
      mid: (0.24 + groove * 0.46) * volScale,
      treble: (0.18 + shimmer * 0.4) * volScale,
      bins: this.synthBins,
    };
  }
}

function clampVal(v) {
  return Math.max(0, Math.min(1, v));
}

window.MosaAudioEngine = MosaAudioEngine;
window.MOSA_ACOUSTIC_PRESETS = ACOUSTIC_PRESETS;
