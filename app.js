/**
 * Mosa Music — Mochy-Inspired Ambient Music App
 * Features:
 * - Ported 4x4 liquid ambient mesh backdrop shader (ambient.agsl) reacting to cover art
 * - Desktop collapsible glass rail + top floating player pill + right-side Queue/Lyrics pane
 * - Mobile floating mini-player + 5-tab glass bottom nav + swipe-down Full-Screen Player sheet
 * - Installable Mobile PWA (Service Worker + beforeinstallprompt + iOS standalone support)
 * - Live synced lyrics via LRCLIB with click-to-seek, depth blur, and bloom glow
 * - Song Gacha spin card, Playlists, Likes, History, Sleep Timer, PC Music & YouTube support
 */

(() => {
  const engine = new window.MosaAudioEngine();
  const STORAGE_KEY = "mosa_music_state_v1";

  // ========================================================================
  // PERSISTENT USER STATE (Profile, Likes, Playlists, History, Preferences)
  // ========================================================================

  const DEFAULT_STATE = {
    profileName: "Mosa",
    likedTracks: [],
    playlists: [],
    history: [],
    prefs: {
      ambient: true,
      lyricsBlur: true,
      lyricsScale: 100,
      railCollapsed: false,
    },
  };

  function loadState() {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        profileName: typeof parsed.profileName === "string" && parsed.profileName.trim() ? parsed.profileName.trim() : "Mosa",
        likedTracks: Array.isArray(parsed.likedTracks) ? parsed.likedTracks : [],
        playlists: Array.isArray(parsed.playlists) ? parsed.playlists : [],
        history: Array.isArray(parsed.history) ? parsed.history : [],
        prefs: { ...DEFAULT_STATE.prefs, ...(parsed.prefs || {}) },
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  const userState = loadState();
  function saveState() {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(userState));
      return true;
    } catch {
      try {
        // Free space by trimming old history entries and retry
        if (userState.history.length > 30) {
          userState.history = userState.history.slice(0, 30);
        }
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(userState));
        return true;
      } catch {
        return false;
      }
    }
  }

  // ========================================================================
  // DOM REFERENCES
  // ========================================================================

  const ambientCanvas = document.getElementById("ambient-backdrop-canvas");
  const fpAmbientCanvas = document.getElementById("fp-ambient-canvas");
  const fileInput = document.getElementById("audio-file-input");
  const toastEl = document.getElementById("mochy-toast");
  const liveStatus = document.getElementById("live-status");

  // Navigation & Rails
  const cornerLogoBtn = document.getElementById("corner-logo-btn");
  const railToggleBtn = document.getElementById("rail-toggle-btn");
  const railIconOpen = document.getElementById("rail-icon-open");
  const railIconClosed = document.getElementById("rail-icon-closed");
  const railTabBtns = Array.from(document.querySelectorAll(".rail-btn[data-tab]"));
  const phoneTabBtns = Array.from(document.querySelectorAll(".phone-tab-btn[data-tab]"));
  const pages = Array.from(document.querySelectorAll(".app-page"));
  const railLikedBtn = document.getElementById("rail-liked-btn");
  const railNewPlaylistBtn = document.getElementById("rail-new-playlist-btn");
  const railCustomPlaylists = document.getElementById("rail-custom-playlists");
  const railSettingsBtn = document.getElementById("rail-settings-btn");
  const railProfileBtn = document.getElementById("rail-profile-btn");
  const railProfileInitial = document.getElementById("rail-profile-initial");

  // Desktop Floating Pill
  const pillOpenFullBtn = document.getElementById("pill-open-full-btn");
  const pillArtWrap = document.getElementById("pill-art-wrap");
  const pillArtwork = document.getElementById("pill-artwork");
  const pillTitle = document.getElementById("pill-title");
  const pillArtist = document.getElementById("pill-artist");
  const pillPrevBtn = document.getElementById("pill-prev-btn");
  const pillPlayBtn = document.getElementById("pill-play-btn");
  const pillPlayIcon = document.getElementById("pill-play-icon");
  const pillPauseIcon = document.getElementById("pill-pause-icon");
  const pillNextBtn = document.getElementById("pill-next-btn");
  const pillShuffleBtn = document.getElementById("pill-shuffle-btn");
  const pillRepeatBtn = document.getElementById("pill-repeat-btn");
  const pillRepeatOne = document.getElementById("pill-repeat-one");
  const pillQueueBtn = document.getElementById("pill-queue-btn");
  const pillLyricsBtn = document.getElementById("pill-lyrics-btn");
  const pillVolBtn = document.getElementById("pill-vol-btn");
  const pillVolOn = document.getElementById("pill-vol-on");
  const pillVolOff = document.getElementById("pill-vol-off");
  const pillVolPopover = document.getElementById("pill-vol-popover");
  const desktopVolSlider = document.getElementById("desktop-vol-slider");
  const pillSeekHit = document.getElementById("pill-seek-hit");
  const pillSeekFill = document.getElementById("pill-seek-fill");

  // Desktop Side Pane
  const desktopSidePane = document.getElementById("desktop-side-pane");
  const paneTabBtns = Array.from(document.querySelectorAll(".pane-tab-btn"));
  const paneCloseBtn = document.getElementById("pane-close-btn");
  const paneQueueView = document.getElementById("pane-queue-view");
  const paneLyricsView = document.getElementById("pane-lyrics-view");
  const paneQueueCount = document.getElementById("pane-queue-count");
  const paneQueueClear = document.getElementById("pane-queue-clear");
  const desktopQueueList = document.getElementById("desktop-queue-list");
  const paneLyricsSource = document.getElementById("pane-lyrics-source");
  const paneLyricsList = document.getElementById("pane-lyrics-list");

  // Mobile Mini-Player
  const phoneMiniOpenBtn = document.getElementById("phone-mini-open-btn");
  const phoneMiniArtWrap = document.getElementById("phone-mini-art-wrap");
  const phoneMiniArt = document.getElementById("phone-mini-art");
  const phoneMiniTitle = document.getElementById("phone-mini-title");
  const phoneMiniArtist = document.getElementById("phone-mini-artist");
  const phoneMiniPlayBtn = document.getElementById("phone-mini-play-btn");
  const phoneMiniPlayIcon = document.getElementById("phone-mini-play-icon");
  const phoneMiniPauseIcon = document.getElementById("phone-mini-pause-icon");
  const phoneMiniNextBtn = document.getElementById("phone-mini-next-btn");
  const phoneMiniProgressFill = document.getElementById("phone-mini-progress-fill");

  // Full-Screen Player
  const fullPlayer = document.getElementById("full-player");
  const fpTopBar = fullPlayer.querySelector(".fp-top-bar");
  const fpCloseBtn = document.getElementById("fp-close-btn");
  const fpLayout = document.getElementById("fp-layout");
  const fpCompactArt = document.getElementById("fp-compact-art");
  const fpCompactTitle = document.getElementById("fp-compact-title");
  const fpCompactArtist = document.getElementById("fp-compact-artist");
  const fpLyricsSource = document.getElementById("fp-lyrics-source");
  const fpDesktopLyricsSrc = document.getElementById("fp-desktop-lyrics-src");
  const fpArtworkStage = document.getElementById("fp-artwork-stage");
  const fpCoverImg = document.getElementById("fp-cover-img");
  const fpYtVideoWrap = document.getElementById("fp-yt-video-wrap");
  const fpSongTitle = document.getElementById("fp-song-title");
  const fpSongArtist = document.getElementById("fp-song-artist");
  const fpLikeBtn = document.getElementById("fp-like-btn");
  const fpLyricTeaser = document.getElementById("fp-lyric-teaser");
  const fpLyricTeaserText = document.getElementById("fp-lyric-teaser-text");
  const fpSeekSlider = document.getElementById("fp-seek-slider");
  const fpTimeCur = document.getElementById("fp-time-cur");
  const fpTimeRem = document.getElementById("fp-time-rem");
  const fpShuffleBtn = document.getElementById("fp-shuffle-btn");
  const fpPrevBtn = document.getElementById("fp-prev-btn");
  const fpPlayBtn = document.getElementById("fp-play-btn");
  const fpPlayIcon = document.getElementById("fp-play-icon");
  const fpPauseIcon = document.getElementById("fp-pause-icon");
  const fpNextBtn = document.getElementById("fp-next-btn");
  const fpRepeatBtn = document.getElementById("fp-repeat-btn");
  const fpRepeatOne = document.getElementById("fp-repeat-one");
  const fpLyricsToggle = document.getElementById("fp-lyrics-toggle");
  const fpQueueToggle = document.getElementById("fp-queue-toggle");
  const fpAddPlBtn = document.getElementById("fp-add-pl-btn");
  const fpVideoToggle = document.getElementById("fp-video-toggle");
  const fpPanelTabs = Array.from(document.querySelectorAll(".fp-panel-tab"));
  const fpLyricsStage = document.getElementById("fp-lyrics-stage");
  const fpQueueStage = document.getElementById("fp-queue-stage");
  const fpLyricsList = document.getElementById("fp-lyrics-list");
  const fpQueueList = document.getElementById("fp-queue-list");

  // Home Page
  const homeFilterBtns = Array.from(document.querySelectorAll("#home-filter-chips .mochy-chip"));
  const homeQuickAccess = document.getElementById("home-quick-access");
  const shelfTopMixes = document.getElementById("shelf-top-mixes");
  const shelfRecStations = document.getElementById("shelf-rec-stations");
  const shelfPopularRadio = document.getElementById("shelf-popular-radio");
  const shelfPopularArtists = document.getElementById("shelf-popular-artists");
  const shelfPopularAlbums = document.getElementById("shelf-popular-albums");
  const heroCards = Array.from(document.querySelectorAll(".hero-card"));
  const heroDots = Array.from(document.querySelectorAll(".hero-dot"));
  const heroPrevBtn = document.getElementById("hero-prev-btn");
  const heroNextBtn = document.getElementById("hero-next-btn");
  const heroGreetArt = document.getElementById("hero-greet-art");
  const heroGreetingTitle = document.getElementById("hero-greeting-title");
  const heroGreetingSub = document.getElementById("hero-greeting-sub");
  const heroPlayBtn = document.getElementById("hero-play-btn");
  const heroPlayLabel = document.getElementById("hero-play-label");
  const heroGachaJumpBtn = document.getElementById("hero-gacha-jump-btn");
  const heroInstallBtn = document.getElementById("hero-install-btn");
  const heroOpenLocalBtn = document.getElementById("hero-open-local-btn");
  const heroOpenSearchBtn = document.getElementById("hero-open-search-btn");
  const gachaReelBox = document.getElementById("gacha-reel-box");
  const gachaReelImg = document.getElementById("gacha-reel-img");
  const gachaTitle = document.getElementById("gacha-title");
  const gachaSubtitle = document.getElementById("gacha-subtitle");
  const gachaRollBtn = document.getElementById("gacha-roll-btn");
  const gachaPlayWinnerBtn = document.getElementById("gacha-play-winner-btn");
  const quickPicksGrid = document.getElementById("quick-picks-grid");
  const quickPlayAllBtn = document.getElementById("quick-play-all-btn");
  const shelfGlobal = document.getElementById("shelf-global");
  const shelfIndo = document.getElementById("shelf-indo");
  const shelfPcWrap = document.getElementById("home-pc-shelf-wrap");
  const shelfPc = document.getElementById("shelf-pc");
  const shelfChill = document.getElementById("shelf-chill");

  // Search Page
  const searchForm = document.getElementById("search-form");
  const searchInput = document.getElementById("search-input");
  const searchClearBtn = document.getElementById("search-clear-btn");
  const searchFilterBtns = Array.from(document.querySelectorAll("#search-filter-chips .mochy-chip"));
  const searchStatusLine = document.getElementById("search-status-line");
  const moodBrowseWrap = document.getElementById("mood-browse-wrap");
  const moodGrid = document.getElementById("mood-grid");
  const searchResultsWrap = document.getElementById("search-results-wrap");
  const searchResultsHeading = document.getElementById("search-results-heading");
  const searchBackMoodsBtn = document.getElementById("search-back-moods-btn");
  const searchArtistsSection = document.getElementById("search-artists-section");
  const searchArtistsShelf = document.getElementById("search-artists-shelf");
  const searchAlbumsSection = document.getElementById("search-albums-section");
  const searchAlbumsShelf = document.getElementById("search-albums-shelf");
  const searchSongsSection = document.getElementById("search-songs-section");
  const searchSongsLabel = document.getElementById("search-songs-label");
  const searchResultsList = document.getElementById("search-results-list");

  // Detail Page (Artist / Album / Mix / Radio)
  const detailBackBtn = document.getElementById("detail-back-btn");
  const detailKindPill = document.getElementById("detail-kind-pill");
  const detailHero = document.getElementById("detail-hero");
  const detailHeroBg = document.getElementById("detail-hero-bg");
  const detailCoverImg = document.getElementById("detail-cover-img");
  const detailVerifiedBadge = document.getElementById("detail-verified-badge");
  const detailEyebrowText = document.getElementById("detail-eyebrow-text");
  const detailTitle = document.getElementById("detail-title");
  const detailSubtitleRow = document.getElementById("detail-subtitle-row");
  const detailDesc = document.getElementById("detail-desc");
  const detailPlayBtn = document.getElementById("detail-play-btn");
  const detailShuffleBtn = document.getElementById("detail-shuffle-btn");
  const detailRadioBtn = document.getElementById("detail-radio-btn");
  const detailSavePlBtn = document.getElementById("detail-save-pl-btn");
  const detailTracksSection = document.getElementById("detail-tracks-section");
  const detailTracksKicker = document.getElementById("detail-tracks-kicker");
  const detailTracksHeading = document.getElementById("detail-tracks-heading");
  const detailTracksList = document.getElementById("detail-tracks-list");
  const detailAlbumsSection = document.getElementById("detail-albums-section");
  const detailAlbumsShelf = document.getElementById("detail-albums-shelf");
  const detailSinglesSection = document.getElementById("detail-singles-section");
  const detailSinglesShelf = document.getElementById("detail-singles-shelf");
  const detailRelatedSection = document.getElementById("detail-related-section");
  const detailRelatedShelf = document.getElementById("detail-related-shelf");

  // Android Settings Card
  const androidBgCard = document.getElementById("android-bg-card");
  const androidBgBadge = document.getElementById("android-bg-badge");
  const androidBgDesc = document.getElementById("android-bg-desc");
  const androidBatteryRow = document.getElementById("android-battery-row");
  const androidBatteryStatus = document.getElementById("android-battery-status");
  const androidBatteryBtn = document.getElementById("android-battery-btn");
  const androidApkUpgradeRow = document.getElementById("android-apk-upgrade-row");

  // Library Page
  const libImportSpotifyBtn = document.getElementById("lib-import-spotify-btn");
  const libNewPlaylistBtn = document.getElementById("lib-new-playlist-btn");
  const libFilterBtns = Array.from(document.querySelectorAll("#library-filter-chips .mochy-chip"));
  const libPlaylistsSection = document.getElementById("lib-playlists-section");
  const libPlaylistGrid = document.getElementById("library-playlist-grid");
  const libSongsSection = document.getElementById("lib-songs-section");
  const libSongsHeading = document.getElementById("lib-songs-heading");
  const libPlayAllBtn = document.getElementById("lib-play-all-btn");
  const libAddSongsBtn = document.getElementById("lib-add-songs-btn");
  const libRenamePlBtn = document.getElementById("lib-rename-pl-btn");
  const libDeletePlBtn = document.getElementById("lib-delete-pl-btn");
  const libBackAllBtn = document.getElementById("lib-back-all-btn");
  const libPlBanner = document.getElementById("lib-pl-banner");
  const libPlCoverBtn = document.getElementById("lib-pl-cover-btn");
  const libPlCoverArt = document.getElementById("lib-pl-cover-art");
  const libPlBannerTitle = document.getElementById("lib-pl-banner-title");
  const libPlBannerSub = document.getElementById("lib-pl-banner-sub");
  const libPlQuickCoverInput = document.getElementById("lib-pl-quick-cover-input");
  const libChangeCoverBtn = document.getElementById("lib-change-cover-btn");
  const libAddSongsPanel = document.getElementById("lib-add-songs-panel");
  const plAddSearchInput = document.getElementById("pl-add-search-input");
  const plAddSearchClear = document.getElementById("pl-add-search-clear");
  const plAddPanelClose = document.getElementById("pl-add-panel-close");
  const plAddStatusHint = document.getElementById("pl-add-status-hint");
  const plAddResultsList = document.getElementById("pl-add-results-list");
  const libSongsList = document.getElementById("library-songs-list");

  // Local Page
  const localPlusBtn = document.getElementById("local-plus-btn");
  const localActionMenu = document.getElementById("local-action-menu");
  const localActUpload = document.getElementById("local-act-upload");
  const localActRescan = document.getElementById("local-act-rescan");
  const localFilterBtns = Array.from(document.querySelectorAll("#local-filter-chips .mochy-chip"));
  const localPlayAllBtn = document.getElementById("local-play-all-btn");
  const localShuffleBtn = document.getElementById("local-shuffle-btn");
  const localTracksList = document.getElementById("local-tracks-list");

  // Settings, PWA & Live Updates
  const pwaInstallBtn = document.getElementById("pwa-install-btn");
  const installStatusBadge = document.getElementById("install-status-badge");
  const settingProfileName = document.getElementById("setting-profile-name");
  const sleepTimerChips = Array.from(document.querySelectorAll("#sleep-timer-chips .mochy-chip"));
  const sleepTimerStatus = document.getElementById("sleep-timer-status");
  const settingAmbientToggle = document.getElementById("setting-ambient-toggle");
  const settingLyricsBlur = document.getElementById("setting-lyrics-blur");
  const settingLyricsSize = document.getElementById("setting-lyrics-size");
  const lyricsSizeVal = document.getElementById("lyrics-size-val");
  const settingsVersionLabel = document.getElementById("settings-version-label");
  const settingsCheckUpdateBtn = document.getElementById("settings-check-update-btn");
  const updateToast = document.getElementById("update-toast");
  const updateToastTitle = document.getElementById("update-toast-title");
  const updateToastNotes = document.getElementById("update-toast-notes");
  const updateApplyBtn = document.getElementById("update-apply-btn");
  const updateDismissBtn = document.getElementById("update-dismiss-btn");
  const discordStatusBadge = document.getElementById("discord-status-badge");
  const discordStatusDesc = document.getElementById("discord-status-desc");
  const discordPvArt = document.getElementById("discord-pv-art");
  const discordPvTitle = document.getElementById("discord-pv-title");
  const discordPvArtist = document.getElementById("discord-pv-artist");
  const discordPvCur = document.getElementById("discord-pv-cur");
  const discordPvDur = document.getElementById("discord-pv-dur");
  const discordPvFill = document.getElementById("discord-pv-fill");
  const settingDiscordEnabled = document.getElementById("setting-discord-enabled");
  const settingDiscordPaused = document.getElementById("setting-discord-paused");
  const discordDisplayChips = Array.from(document.querySelectorAll("#discord-display-chips .mochy-chip"));
  const settingDiscordClientId = document.getElementById("setting-discord-client-id");
  const settingDiscordPaste = document.getElementById("setting-discord-paste");
  const settingDiscordSave = document.getElementById("setting-discord-save");
  const discordUpgradeRow = document.getElementById("discord-upgrade-row");

  // Dialogs
  const playlistDialog = document.getElementById("playlist-dialog");
  const playlistDialogTitle = document.getElementById("playlist-dialog-title");
  const playlistDialogSub = document.getElementById("playlist-dialog-sub");
  const playlistDialogForm = document.getElementById("playlist-dialog-form");
  const playlistCoverPreviewBtn = document.getElementById("playlist-cover-preview-btn");
  const playlistCoverPreview = document.getElementById("playlist-cover-preview");
  const playlistCoverUploadBtn = document.getElementById("playlist-cover-upload-btn");
  const playlistCoverClearBtn = document.getElementById("playlist-cover-clear-btn");
  const playlistCoverFileInput = document.getElementById("playlist-cover-file-input");
  const playlistNameInput = document.getElementById("playlist-name-input");
  const playlistColorPicker = document.getElementById("playlist-color-picker");
  const playlistDialogError = document.getElementById("playlist-dialog-error");
  const playlistDialogCancel = document.getElementById("playlist-dialog-cancel");
  const playlistDialogSubmit = document.getElementById("playlist-dialog-submit");
  const addToPlDialog = document.getElementById("add-to-pl-dialog");
  const addToPlTrackName = document.getElementById("add-to-pl-track-name");
  const addToPlList = document.getElementById("add-to-pl-list");
  const addToPlNew = document.getElementById("add-to-pl-new");
  const addToPlClose = document.getElementById("add-to-pl-close");
  const spotifyImportDialog = document.getElementById("spotify-import-dialog");
  const spotifyImportForm = document.getElementById("spotify-import-form");
  const spotifyUrlInput = document.getElementById("spotify-url-input");
  const spotifyErrorMsg = document.getElementById("spotify-error-msg");
  const spotifyProgressBox = document.getElementById("spotify-progress-box");
  const spotifyPreviewCover = document.getElementById("spotify-preview-cover");
  const spotifyPreviewName = document.getElementById("spotify-preview-name");
  const spotifyPreviewMeta = document.getElementById("spotify-preview-meta");
  const spotifyProgressBar = document.getElementById("spotify-progress-bar");
  const spotifyProgressFill = document.getElementById("spotify-progress-fill");
  const spotifyProgressStatus = document.getElementById("spotify-progress-status");
  const spotifyDialogCancel = document.getElementById("spotify-dialog-cancel");
  const spotifyDialogSaveNow = document.getElementById("spotify-dialog-save-now");
  const spotifyDialogSubmit = document.getElementById("spotify-dialog-submit");

  // ========================================================================
  // RUNTIME STATE
  // ========================================================================

  let activeTab = "home";
  let sidePaneMode = null; // null | "queue" | "lyrics"
  let fullPlayerOpen = false;
  let fpDesktopPanel = "lyrics"; // "lyrics" | "queue"
  let fpPhoneView = "cover"; // "cover" | "lyrics" | "queue"
  let fpVideoActive = false;

  let heroIndex = 0;
  let heroAutoTimer = null;
  let gachaRolling = false;
  let gachaWinner = null;

  let globalTracks = [];
  let indoTracks = [];
  let chillTracks = [];
  let pcTracks = [];
  let uploadedTracks = [];

  let searchFilter = "all"; // "all" | "songs" | "artists" | "albums" | "local"
  let searchResults = [];
  let searchArtistResults = [];
  let searchAlbumResults = [];
  let searchLoading = false;
  let searchDebounce = null;
  let searchAbort = null;
  let activeMoodLabel = "";

  let homeFilter = "all"; // "all" | "mixes" | "artists" | "songs"
  let discoverData = {
    topMixes: [],
    recommendedStations: [],
    popularRadio: [],
    popularArtists: [],
    popularAlbums: [],
  };
  let detailHistory = [];
  let currentDetail = null;
  let detailRequestSeq = 0;

  let libraryFilter = "all"; // "all" | "playlists" | "liked" | "history"
  let activePlaylistId = null;
  let localFilter = "all"; // "all" | "pc" | "uploaded"
  let pendingAddTrack = null;

  let isSeekingFp = false;
  let lastHistoryId = null;
  let toastTimer = null;

  // Synced Lyrics state
  const lyricsCache = new Map();
  let activeLyrics = { found: false, isSynced: false, source: "LRCLIB", lines: [] };
  let activeLyricsTrackId = null;
  let activeLyricIdx = -1;

  // Sleep Timer state
  let sleepEndMs = 0;
  let sleepInterval = null;

  // PWA Install Prompt
  let deferredInstallPrompt = null;

  // ========================================================================
  // MOOD & GENRE CARDS (Search Browse)
  // ========================================================================

  const MOODS = [
    { label: "Indo Indie", sub: "Tulus · Bernadya · Hindia", color: "#ff5c8a", query: "Tulus Bernadya Hindia" },
    { label: "After Hours", sub: "The Weeknd · Midnight Synth", color: "#6366f1", query: "The Weeknd" },
    { label: "Late Night", sub: "Laufey · Jazz & Bossa", color: "#a855f7", query: "Laufey" },
    { label: "Acoustic", sub: "Nadin Amizah · Warm Strings", color: "#f59e0b", query: "Nadin Amizah" },
    { label: "R&B & Soul", sub: "Frank Ocean · SZA · Daniel Caesar", color: "#ec4899", query: "Frank Ocean SZA" },
    { label: "Global Pop", sub: "Billie Eilish · Sabrina · Ariana", color: "#38bdf8", query: "Billie Eilish" },
    { label: "Lo-Fi Chill", sub: "Study · Focus · Rainy Night", color: "#22c55e", query: "lofi chill beats" },
    { label: "Local Music", sub: "PC music/ folder & phone", color: "#14b8a6", local: true },
  ];

  const PLAYLIST_GRADIENTS = [
    "linear-gradient(135deg, #ff5c8a, #701a3d)",
    "linear-gradient(135deg, #6366f1, #1e1b4b)",
    "linear-gradient(135deg, #10b981, #064e3b)",
    "linear-gradient(135deg, #f59e0b, #78350f)",
    "linear-gradient(135deg, #38bdf8, #1e3a8a)",
    "linear-gradient(135deg, #a855f7, #3b0764)",
  ];

  let editingPlaylistId = null;
  let selectedPlaylistColor = PLAYLIST_GRADIENTS[0];
  let selectedPlaylistCover = "";
  let plAddPanelOpen = false;
  let plAddSearchDebounce = null;
  let plAddSearchAbort = null;
  let plAddCurrentResults = [];

  // ========================================================================
  // HELPERS
  // ========================================================================

  function formatTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    return `${m}:${String(s % 60).padStart(2, "0")}`;
  }

  function escapeHtml(str) {
    return String(str || "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;")
      .replaceAll("'", "&#39;");
  }

  function svgDataUri(svg) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.trim())}`;
  }

  function makeFallbackCover(seed, tag = "MOSA") {
    let h = 0;
    const str = String(seed || "mosa");
    for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
    const hue1 = h % 360;
    const hue2 = (hue1 + 42) % 360;
    return svgDataUri(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 320">
        <defs>
          <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="hsl(${hue1}, 62%, 34%)"/>
            <stop offset="100%" stop-color="hsl(${hue2}, 52%, 12%)"/>
          </linearGradient>
        </defs>
        <rect width="320" height="320" fill="url(#g)"/>
        <circle cx="160" cy="148" r="64" fill="none" stroke="rgba(255,255,255,0.22)" stroke-width="2"/>
        <circle cx="160" cy="148" r="24" fill="rgba(255,255,255,0.16)"/>
        <text x="160" y="274" text-anchor="middle" fill="rgba(255,255,255,0.75)" font-family="sans-serif" font-size="18" font-weight="700" letter-spacing="3">${escapeHtml(tag.slice(0, 10))}</text>
      </svg>
    `);
  }

  function getTrackArt(track) {
    if (track?.artwork) return track.artwork;
    return makeFallbackCover(track?.title || track?.id, track?.mood || "MOSA");
  }

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    window.clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => {
      toastEl.hidden = true;
    }, 2600);
    if (liveStatus) liveStatus.textContent = msg;
  }

  function updateSliderProgress(input) {
    const min = Number(input.min || 0);
    const max = Number(input.max || 100);
    const val = Number(input.value || 0);
    const pct = max > min ? ((val - min) / (max - min)) * 100 : 0;
    input.style.setProperty("--progress", `${pct.toFixed(1)}%`);
  }

  function getTimeGreeting() {
    const hr = new Date().getHours();
    const prefix = hr < 12 ? "Good morning" : hr < 18 ? "Good afternoon" : "Good evening";
    return `${prefix}, ${userState.profileName}`;
  }

  function isLiked(trackId) {
    return userState.likedTracks.some((t) => t.id === trackId);
  }

  function toggleLike(track) {
    if (!track) return;
    const idx = userState.likedTracks.findIndex((t) => t.id === track.id);
    if (idx !== -1) {
      userState.likedTracks.splice(idx, 1);
      showToast(`Removed "${track.title}" from Liked`);
    } else {
      userState.likedTracks.unshift({ ...track });
      showToast(`Liked "${track.title}"`);
    }
    saveState();
    syncPlaybackUI();
    if (activeTab === "library") renderLibraryPage();
  }

  function recordHistory(track) {
    if (!track || track.id === lastHistoryId) return;
    lastHistoryId = track.id;
    userState.history = userState.history.filter((t) => t.id !== track.id);
    userState.history.unshift({ ...track });
    if (userState.history.length > 30) userState.history.length = 30;
    saveState();
  }

  // ========================================================================
  // 1. LIVE 4x4 AMBIENT LIQUID MESH BACKDROP (Exact port of Mochy ambient.agsl)
  // ========================================================================

  const RESTING_4 = [
    [0.18, 0.08, 0.22],
    [0.32, 0.10, 0.20],
    [0.12, 0.06, 0.16],
    [0.24, 0.12, 0.10],
  ];

  function expand4To16(quad) {
    const out = [];
    for (let r = 0; r < 4; r++) {
      for (let c = 0; c < 4; c++) {
        const a = quad[(r < 2 ? 0 : 2) + (c < 2 ? 0 : 1)];
        const b = quad[((r + c) % 4)];
        out.push([
          a[0] * 0.72 + b[0] * 0.28,
          a[1] * 0.72 + b[1] * 0.28,
          a[2] * 0.72 + b[2] * 0.28,
        ]);
      }
    }
    return out;
  }

  function paletteFromSeed(seedStr) {
    let h = 2166136261;
    const s = String(seedStr || "mosa");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    const baseHue = (h % 360) / 360;
    const hslToRgb = (hue, sat, light) => {
      const hh = ((hue % 1) + 1) % 1;
      const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
      const p = 2 * light - q;
      const k = (t) => {
        const tt = ((t % 1) + 1) % 1;
        if (tt < 1 / 6) return p + (q - p) * 6 * tt;
        if (tt < 0.5) return q;
        if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
        return p;
      };
      return [k(hh + 1 / 3), k(hh), k(hh - 1 / 3)];
    };
    const quad = [
      hslToRgb(baseHue, 0.58, 0.18),
      hslToRgb(baseHue + 0.08, 0.65, 0.24),
      hslToRgb(baseHue - 0.12, 0.45, 0.12),
      hslToRgb(baseHue + 0.22, 0.52, 0.17),
    ];
    return expand4To16(quad);
  }

  const currentGrid = expand4To16(RESTING_4);
  let targetGrid = expand4To16(RESTING_4);
  let lastPaletteUrl = "";

  function setAmbientPaletteFromTrack(track) {
    if (!track) return;
    const key = track.artwork || track.id || track.title;
    if (key === lastPaletteUrl) return;
    lastPaletteUrl = key;

    // Immediately set a tasteful deterministic dark palette so transition starts instantly
    targetGrid = paletteFromSeed(track.title + track.artist);

    if (!track.artwork || track.artwork.startsWith("data:")) return;
    // Try CORS-safe sampling from the actual album artwork (updates smoothly if allowed!)
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        const c = document.createElement("canvas");
        c.width = 4;
        c.height = 4;
        const g = c.getContext("2d");
        g.drawImage(img, 0, 0, 4, 4);
        const data = g.getImageData(0, 0, 4, 4).data;
        const sampled = [];
        for (let i = 0; i < 16; i++) {
          // Tone down brightness so white typography & synced lyrics always stay crisp
          const r = (data[i * 4] / 255) * 0.42;
          const gr = (data[i * 4 + 1] / 255) * 0.42;
          const b = (data[i * 4 + 2] / 255) * 0.42;
          sampled.push([Math.max(0.04, r), Math.max(0.03, gr), Math.max(0.05, b)]);
        }
        targetGrid = sampled;
      } catch {
        // Cross-origin canvas taint — keep deterministic palette cleanly
      }
    };
    img.src = track.artwork;
  }

  const MESH_W = 56;
  const MESH_H = 36;
  const meshImgDataCache = new WeakMap();

  function renderAmbientCanvas(canvas, timeSec) {
    if (!canvas) return;
    if (canvas.width !== MESH_W || canvas.height !== MESH_H) {
      canvas.width = MESH_W;
      canvas.height = MESH_H;
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let imgData = meshImgDataCache.get(canvas);
    if (!imgData) {
      imgData = ctx.createImageData(MESH_W, MESH_H);
      meshImgDataCache.set(canvas, imgData);
    }
    const buf = imgData.data;

    // Exact ambient.agsl math: t = time * TAU / 100
    const TAU = Math.PI * 2;
    const t = (timeSec * TAU) / 100;
    const angle = 0.32 * Math.sin(t) + 0.12 * Math.sin(t * 3 + 1.1);
    const scale = 1 + 0.07 * Math.sin(t * 2 + 0.6);
    const cosA = Math.cos(angle) / scale;
    const sinA = Math.sin(angle) / scale;
    const aspect = MESH_W / MESH_H;

    let p = 0;
    for (let y = 0; y < MESH_H; y++) {
      const uvY = (y + 0.5) / MESH_H;
      const cy0 = uvY - 0.5;
      const vShade = 1 - 0.16 * Math.max(0, Math.min(1, (uvY - 0.6) / 0.4));

      for (let x = 0; x < MESH_W; x++) {
        const uvX = (x + 0.5) / MESH_W;
        const cx0 = (uvX - 0.5) * aspect;

        let cx = cx0 * cosA - cy0 * sinA;
        let cy = cx0 * sinA + cy0 * cosA;

        // 2-octave liquid warp from ambient.agsl
        const wx1 = 0.06 * Math.sin(cy * 4.5 + t * 2);
        const wy1 = 0.06 * Math.cos(cx * 4.0 - t * 3);
        cx += wx1;
        cy += wy1;
        cx += 0.035 * Math.sin((cx + cy) * 7 - t * 4);
        cy += 0.035 * Math.cos((cx - cy) * 6 + t * 5);

        const gx = (cx + 0.5) * 4 - 0.5;
        const gy = (cy + 0.5) * 4 - 0.5;

        let rSum = 0;
        let gSum = 0;
        let bSum = 0;
        let wSum = 0.0001;

        for (let i = 0; i < 16; i++) {
          const row = i >> 2;
          const col = i & 3;
          const dx = gx - col;
          const dy = gy - row;
          const w = Math.exp(-(dx * dx + dy * dy) * 1.25);
          const cell = currentGrid[i];
          rSum += cell[0] * w;
          gSum += cell[1] * w;
          bSum += cell[2] * w;
          wSum += w;
        }

        const inv = (255 * vShade) / wSum;
        buf[p++] = Math.min(255, Math.max(0, (rSum * inv) | 0));
        buf[p++] = Math.min(255, Math.max(0, (gSum * inv) | 0));
        buf[p++] = Math.min(255, Math.max(0, (bSum * inv) | 0));
        buf[p++] = 255;
      }
    }
    ctx.putImageData(imgData, 0, 0);
  }

  // ========================================================================
  // 2. NAVIGATION, SIDE PANE & FULL-SCREEN PLAYER CONTROLS
  // ========================================================================

  function switchTab(tab, options = {}) {
    if (tab !== "detail" && !options.preserveDetailHistory) {
      detailHistory = [];
      currentDetail = null;
    }
    activeTab = tab;
    pages.forEach((p) => {
      const match = p.dataset.page === tab;
      p.hidden = !match;
      p.classList.toggle("is-active", match);
    });

    const highlightTab = tab === "detail" ? (detailHistory[0]?.returnTab || "home") : tab;
    railTabBtns.forEach((b) => b.classList.toggle("is-active", b.dataset.tab === highlightTab));
    phoneTabBtns.forEach((b) => b.classList.toggle("is-active", b.dataset.tab === highlightTab));
    railSettingsBtn.classList.toggle("is-active", tab === "settings");

    if (tab === "library") renderLibraryPage();
    if (tab === "home") renderHomeQuickAccess();
    if (tab === "settings") refreshAndroidBatteryUI();
    if (tab === "local") {
      refreshPcLibrary().then(() => renderLocalPage());
    }
    if (tab === "search") {
      window.setTimeout(() => searchInput?.focus({ preventScroll: true }), 80);
    }

    window.scrollTo({ top: 0, behavior: "instant" });
  }

  function setRailCollapsed(collapsed) {
    userState.prefs.railCollapsed = Boolean(collapsed);
    document.body.classList.toggle("is-rail-collapsed", userState.prefs.railCollapsed);
    railToggleBtn.setAttribute("aria-expanded", String(!userState.prefs.railCollapsed));
    railIconOpen.toggleAttribute("hidden", userState.prefs.railCollapsed);
    railIconClosed.toggleAttribute("hidden", !userState.prefs.railCollapsed);
    saveState();
  }

  function setSidePane(mode) {
    sidePaneMode = sidePaneMode === mode ? null : mode;
    const isOpen = sidePaneMode !== null;
    desktopSidePane.hidden = !isOpen;
    document.body.classList.toggle("is-pane-open", isOpen);

    pillQueueBtn.classList.toggle("is-active", sidePaneMode === "queue");
    pillQueueBtn.setAttribute("aria-pressed", String(sidePaneMode === "queue"));
    pillLyricsBtn.classList.toggle("is-active", sidePaneMode === "lyrics");
    pillLyricsBtn.setAttribute("aria-pressed", String(sidePaneMode === "lyrics"));

    if (isOpen) {
      paneTabBtns.forEach((b) => {
        const active = b.dataset.paneTab === sidePaneMode;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", String(active));
      });
      paneQueueView.hidden = sidePaneMode !== "queue";
      paneLyricsView.hidden = sidePaneMode !== "lyrics";
      if (sidePaneMode === "queue") renderQueues();
      if (sidePaneMode === "lyrics") ensureLyricsLoaded(engine.currentTrack);
    }
  }

  function openFullPlayer(initialView = "cover") {
    fullPlayerOpen = true;
    fullPlayer.hidden = false;
    document.body.classList.add("is-full-open");
    setFpPhoneView(initialView);
    ensureLyricsLoaded(engine.currentTrack);
    renderQueues();
    syncPlaybackUI();
  }

  function closeFullPlayer() {
    fullPlayerOpen = false;
    fullPlayer.hidden = true;
    fullPlayer.style.transform = "";
    fullPlayer.style.borderRadius = "";
    document.body.classList.remove("is-full-open");
  }

  function setFpDesktopPanel(panel) {
    fpDesktopPanel = panel === "queue" ? "queue" : "lyrics";
    fpPanelTabs.forEach((b) => b.classList.toggle("is-active", b.dataset.fpPanel === fpDesktopPanel));
    fpLyricsStage.hidden = fpDesktopPanel !== "lyrics";
    fpQueueStage.hidden = fpDesktopPanel !== "queue";
    if (fpDesktopPanel === "queue") renderQueues();
  }

  function setFpPhoneView(view) {
    fpPhoneView = view === "lyrics" || view === "queue" ? view : "cover";
    fpLayout.dataset.phoneView = fpPhoneView;
    fpLyricsToggle.classList.toggle("is-active", fpPhoneView === "lyrics");
    fpLyricsToggle.setAttribute("aria-pressed", String(fpPhoneView === "lyrics"));
    fpQueueToggle.classList.toggle("is-active", fpPhoneView === "queue");
    fpQueueToggle.setAttribute("aria-pressed", String(fpPhoneView === "queue"));
    if (fpPhoneView === "lyrics") {
      setFpDesktopPanel("lyrics");
      ensureLyricsLoaded(engine.currentTrack);
    } else if (fpPhoneView === "queue") {
      setFpDesktopPanel("queue");
      renderQueues();
    }
  }

  // Mobile pull-down-to-dismiss gesture on Full Player (exact phone_player.rs CLOSE_PULL!)
  const fpPull = { active: false, startY: 0, dy: 0 };
  [fpTopBar, fpArtworkStage].forEach((zone) => {
    if (!zone) return;
    zone.addEventListener("pointerdown", (e) => {
      if (window.innerWidth > 768 || fpPhoneView !== "cover") return;
      if (e.target.closest("button")) return;
      fpPull.active = true;
      fpPull.startY = e.clientY;
      fpPull.dy = 0;
      fullPlayer.style.transition = "none";
    });
  });

  window.addEventListener("pointermove", (e) => {
    if (!fpPull.active) return;
    fpPull.dy = Math.max(0, e.clientY - fpPull.startY);
    if (fpPull.dy > 4) {
      const r = Math.min(32, fpPull.dy * 0.35);
      fullPlayer.style.transform = `translate3d(0, ${fpPull.dy.toFixed(1)}px, 0)`;
      fullPlayer.style.borderRadius = `${r.toFixed(1)}px`;
    }
  });

  window.addEventListener("pointerup", () => {
    if (!fpPull.active) return;
    fpPull.active = false;
    fullPlayer.style.transition = "transform 280ms cubic-bezier(0.22, 1, 0.36, 1), border-radius 280ms ease";
    if (fpPull.dy > 110) {
      closeFullPlayer();
    } else {
      fullPlayer.style.transform = "";
      fullPlayer.style.borderRadius = "";
    }
  });

  // ========================================================================
  // 3. HOME HERO CAROUSEL + MOCHY SONG GACHA SPIN REEL
  // ========================================================================

  function setHeroSlide(idx) {
    heroIndex = ((idx % heroCards.length) + heroCards.length) % heroCards.length;
    heroCards.forEach((c, i) => c.classList.toggle("is-active", i === heroIndex));
    heroDots.forEach((d, i) => d.classList.toggle("is-active", i === heroIndex));
  }

  function gachaEase(t) {
    return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3.6);
  }

  function getGachaPool() {
    const combined = [...indoTracks, ...globalTracks, ...chillTracks, ...pcTracks, ...uploadedTracks];
    if (combined.length > 0) return combined;
    return engine.savedQueue || [];
  }

  function rollSongGacha() {
    if (gachaRolling) return;
    const pool = getGachaPool();
    if (pool.length === 0) {
      showToast("Loading tracks — try spinning in a second!");
      return;
    }

    gachaRolling = true;
    gachaWinner = null;
    gachaPlayWinnerBtn.hidden = true;
    gachaRollBtn.disabled = true;
    gachaRollBtn.textContent = "Spinning...";
    gachaReelBox.classList.remove("is-landed");
    gachaReelBox.classList.add("is-rolling");

    const winnerIdx = Math.floor(Math.random() * pool.length);
    const totalSteps = Math.max(24, pool.length * 2 + winnerIdx);
    const durationMs = 2800 + Math.random() * 900;
    const startMs = performance.now();
    let lastSlot = -1;

    const stepFrame = (now) => {
      const t = Math.min(1, (now - startMs) / durationMs);
      const slot = Math.floor(gachaEase(t) * totalSteps);
      if (slot !== lastSlot) {
        lastSlot = slot;
        const candidate = pool[slot % pool.length];
        gachaReelImg.src = getTrackArt(candidate);
        gachaTitle.textContent = candidate.title;
        gachaSubtitle.textContent = candidate.artist;
      }

      if (t < 1) {
        window.requestAnimationFrame(stepFrame);
      } else {
        gachaRolling = false;
        gachaWinner = pool[winnerIdx];
        gachaReelImg.src = getTrackArt(gachaWinner);
        gachaTitle.textContent = gachaWinner.title;
        gachaSubtitle.textContent = `${gachaWinner.artist} · Won Gacha!`;
        gachaRollBtn.disabled = false;
        gachaRollBtn.textContent = "Roll Again";
        gachaPlayWinnerBtn.hidden = false;
        gachaReelBox.classList.remove("is-rolling");
        gachaReelBox.classList.add("is-landed");
        engine.playTrackFromList(gachaWinner, pool, true);
        recordHistory(gachaWinner);
        syncPlaybackUI();
        showToast(`Gacha picked "${gachaWinner.title}"`);
      }
    };

    window.requestAnimationFrame(stepFrame);
  }

  // ========================================================================
  // 4. REUSABLE TRACK CARDS & ROWS RENDERERS
  // ========================================================================

  function createMediaCard(track, list) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "media-card";
    if (engine.currentTrack?.id === track.id) btn.classList.add("is-playing-card");

    btn.innerHTML = `
      <span class="media-card-art">
        <img src="${getTrackArt(track)}" alt="${escapeHtml(track.title)}" loading="lazy">
        <span class="media-card-fab" aria-hidden="true">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 4.8a1 1 0 0 1 1.52-.85l11.2 7.2a1 1 0 0 1 0 1.7l-11.2 7.2a1 1 0 0 1-1.52-.85V4.8z"/></svg>
        </span>
      </span>
      <span class="media-card-title">${escapeHtml(track.title)}</span>
      <span class="media-card-sub">${escapeHtml(track.artist)}</span>
    `;

    btn.addEventListener("click", () => {
      engine.playTrackFromList(track, list, true);
      recordHistory(track);
      syncPlaybackUI();
    });
    return btn;
  }

  function createSongRow(track, list, options = {}) {
    const li = document.createElement("li");
    li.className = "song-row";
    if (engine.currentTrack?.id === track.id) li.classList.add("is-active");

    const liked = isLiked(track.id);
    const primaryArtist = String(track.artist || "").split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim();
    const canOpenArtist =
      track.type === "youtube" &&
      primaryArtist &&
      !/youtube music|unknown|local|library|mosa ensemble/i.test(primaryArtist);

    const numHtml = options.trackNumber
      ? `<span class="song-row-num">${options.trackNumber}</span>`
      : "";
    const artHtml = options.hideArt
      ? ""
      : `<span class="song-row-art"><img src="${getTrackArt(track)}" alt="" loading="lazy"></span>`;

    li.innerHTML = `
      <button type="button" class="song-row-main">
        ${numHtml}
        ${artHtml}
        <span class="song-row-meta">
          <span class="song-row-title-line">
            <span class="song-row-title">${escapeHtml(track.title)}</span>
          </span>
          <span class="song-row-sub">${
            canOpenArtist
              ? `<span class="song-row-artist-link" role="link" tabindex="0" data-open-artist="1">${escapeHtml(track.artist)}</span>`
              : escapeHtml(track.artist)
          }${track.views ? ` · ${escapeHtml(track.views)}` : ""}</span>
        </span>
      </button>
      <span class="song-row-dur">${track.duration > 0 ? formatTime(track.duration) : ""}</span>
      <span class="song-row-actions">
        <button type="button" class="row-icon-btn is-like-act ${liked ? "is-liked" : ""}" aria-label="Like ${escapeHtml(track.title)}" title="Like">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="${liked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" aria-hidden="true">
            <path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/>
          </svg>
        </button>
        ${options.queueMode ? `
          <button type="button" class="row-icon-btn is-remove-q" aria-label="Remove from queue" title="Hapus dari antrean">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        ` : options.playlistId ? `
          <button type="button" class="row-icon-btn is-queue-act" aria-label="Add to queue" title="Tambah ke Antrean">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
          </button>
          <button type="button" class="row-icon-btn is-remove-pl" aria-label="Remove from playlist" title="Hapus dari playlist">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M18 6L6 18M6 6l12 12"/></svg>
          </button>
        ` : `
          <button type="button" class="row-icon-btn is-pl-act" aria-label="Save to playlist" title="Simpan ke Playlist">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h12M3 12h10M3 18h8M17 11v8M13 15h8"/></svg>
          </button>
          <button type="button" class="row-icon-btn is-queue-act" aria-label="Add to queue" title="Tambah ke Antrean">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
          </button>
        `}
      </span>
    `;

    const rowImg = li.querySelector(".song-row-art img");
    if (rowImg && track.videoId) {
      rowImg.addEventListener("error", () => {
        const fb = `https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`;
        if (rowImg.src !== fb) rowImg.src = fb;
      }, { once: true });
    }

    const artistLink = li.querySelector("[data-open-artist]");
    if (artistLink) {
      const openArt = (e) => {
        e.stopPropagation();
        e.preventDefault();
        openArtistDetail({ id: track.artistId || "", name: primaryArtist, artwork: track.artwork || "" });
      };
      artistLink.addEventListener("click", openArt);
      artistLink.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") openArt(e);
      });
    }

    li.querySelector(".song-row-main").addEventListener("click", () => {
      engine.playTrackFromList(track, list, true);
      recordHistory(track);
      syncPlaybackUI();
    });

    li.querySelector(".is-like-act").addEventListener("click", (e) => {
      e.stopPropagation();
      toggleLike(track);
    });

    const plAct = li.querySelector(".is-pl-act");
    if (plAct) {
      plAct.addEventListener("click", (e) => {
        e.stopPropagation();
        openAddToPlaylistDialog(track);
      });
    }

    const addQ = li.querySelector(".is-queue-act");
    if (addQ) {
      addQ.addEventListener("click", (e) => {
        e.stopPropagation();
        if (engine.saveToQueue(track)) {
          renderQueues();
          showToast(`Ditambahkan "${track.title}" ke Up Next`);
        } else {
          showToast(`"${track.title}" sudah ada di Up Next`);
        }
      });
    }

    const remPl = li.querySelector(".is-remove-pl");
    if (remPl && options.playlistId) {
      remPl.addEventListener("click", (e) => {
        e.stopPropagation();
        const pl = userState.playlists.find((p) => p.id === options.playlistId);
        if (!pl) return;
        const idx = pl.tracks.findIndex((t) => t.id === track.id);
        if (idx !== -1) {
          pl.tracks.splice(idx, 1);
          saveState();
          renderLibraryPage();
          showToast(`Dihapus "${track.title}" dari "${pl.name}"`);
        }
      });
    }

    const remQ = li.querySelector(".is-remove-q");
    if (remQ) {
      remQ.addEventListener("click", (e) => {
        e.stopPropagation();
        engine.removeFromQueue(track.id);
        renderQueues();
      });
    }

    return li;
  }

  // ========================================================================
  // 5. DATA FETCHING (Nonstop Audius, PC Music Folder, YouTube, LRCLIB Lyrics)
  // ========================================================================

  async function refreshPcLibrary() {
    const desktopLocalOrigin = window.MOSA_DESKTOP?.localOrigin || "";
    const endpoint = desktopLocalOrigin ? `${desktopLocalOrigin}/api/local-library` : "/api/local-library";
    try {
      const res = await fetch(endpoint);
      if (!res.ok) return pcTracks;
      const data = await res.json();
      pcTracks = (data.results || []).map((t) => ({
        ...t,
        url: desktopLocalOrigin && t.url && t.url.startsWith("/") ? `${desktopLocalOrigin}${t.url}` : t.url,
        artwork: t.artwork || makeFallbackCover(t.title, t.mood || "PC"),
      }));
      renderHomePcShelf();
      return pcTracks;
    } catch {
      return pcTracks;
    }
  }

  function renderShelfSkeletons(container, count = 6, isRound = false) {
    if (!container) return;
    container.innerHTML = "";
    for (let i = 0; i < count; i++) {
      const sk = document.createElement("div");
      sk.className = "skeleton-card";
      sk.setAttribute("aria-hidden", "true");
      sk.innerHTML = `
        <div class="skeleton-art ${isRound ? "is-round" : ""}"></div>
        <div class="skeleton-line"></div>
        <div class="skeleton-line is-short"></div>
      `;
      container.appendChild(sk);
    }
  }

  function applyHomeFilter(filter) {
    homeFilter = ["all", "mixes", "artists", "songs"].includes(filter) ? filter : "all";
    homeFilterBtns.forEach((b) => {
      const active = b.dataset.homeFilter === homeFilter;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll("#page-home .shelf-block[data-home-cat]").forEach((sec) => {
      if (sec.id === "home-pc-shelf-wrap" && pcTracks.length === 0) {
        sec.hidden = true;
        return;
      }
      const cat = sec.dataset.homeCat;
      sec.hidden = homeFilter !== "all" && cat !== homeFilter;
    });
  }

  function renderHomeQuickAccess() {
    if (!homeQuickAccess) return;
    homeQuickAccess.innerHTML = "";
    const tiles = [];

    tiles.push({
      title: "Liked Songs",
      sub: `${userState.likedTracks.length} lagu`,
      bg: "linear-gradient(135deg, #ff5c8a, #5c1630)",
      icon: "♥",
      onClick: () => {
        activePlaylistId = null;
        libraryFilter = "liked";
        switchTab("library");
      },
      onPlay: () => {
        if (userState.likedTracks.length > 0) {
          engine.playTrackFromList(userState.likedTracks[0], userState.likedTracks, true);
          recordHistory(userState.likedTracks[0]);
          syncPlaybackUI();
        } else {
          switchTab("library");
        }
      },
    });

    userState.playlists.slice(0, 3).forEach((pl) => {
      tiles.push({
        title: pl.name,
        sub: `${pl.tracks.length} lagu · Playlist`,
        artwork: pl.cover || pl.tracks[0]?.artwork || "",
        bg: pl.color || PLAYLIST_GRADIENTS[0],
        icon: (pl.name[0] || "M").toUpperCase(),
        onClick: () => {
          activePlaylistId = pl.id;
          libraryFilter = "playlists";
          switchTab("library");
        },
        onPlay: () => {
          if (pl.tracks.length > 0) {
            engine.playTrackFromList(pl.tracks[0], pl.tracks, true);
            recordHistory(pl.tracks[0]);
            syncPlaybackUI();
          } else {
            activePlaylistId = pl.id;
            libraryFilter = "playlists";
            switchTab("library");
          }
        },
      });
    });

    (discoverData.topMixes || []).forEach((mix) => {
      if (tiles.length >= 6) return;
      tiles.push({
        title: mix.title,
        sub: mix.tag || "Top Mix",
        artwork: mix.artwork || "",
        bg: mix.bg || PLAYLIST_GRADIENTS[0],
        icon: "✦",
        onClick: () => openMixDetail(mix),
        onPlay: () => playMixImmediately(mix),
      });
    });

    tiles.slice(0, 6).forEach((t) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "quick-tile";
      btn.innerHTML = `
        <span class="quick-tile-art" style="background: ${t.bg};">
          ${t.artwork ? `<img src="${escapeHtml(t.artwork)}" alt="" loading="lazy">` : escapeHtml(t.icon)}
        </span>
        <span class="quick-tile-copy">
          <span class="quick-tile-title">${escapeHtml(t.title)}</span>
          <span class="quick-tile-sub">${escapeHtml(t.sub)}</span>
        </span>
        <span class="quick-tile-play" aria-hidden="true">
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M7.5 4.8a1 1 0 0 1 1.52-.85l11.2 7.2a1 1 0 0 1 0 1.7l-11.2 7.2a1 1 0 0 1-1.52-.85V4.8z"/></svg>
        </span>
      `;
      btn.addEventListener("click", t.onClick);
      const playEl = btn.querySelector(".quick-tile-play");
      if (playEl) {
        playEl.addEventListener("click", (e) => {
          e.stopPropagation();
          t.onPlay();
        });
      }
      homeQuickAccess.appendChild(btn);
    });
  }

  function createMixCard(mix) {
    const card = document.createElement("article");
    card.className = "discover-card mix-card";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `Buka ${mix.title}`);
    const art = mix.artwork || makeFallbackCover(mix.title, mix.tag || "MIX");
    card.innerHTML = `
      <div class="mix-cover" style="--mix-bg: ${escapeHtml(mix.bg || "")}; --mix-accent: ${escapeHtml(mix.accent || "#ff5c8a")};">
        <img src="${escapeHtml(art)}" alt="${escapeHtml(mix.title)}" loading="lazy">
        <div class="mix-cover-scrim" aria-hidden="true"></div>
        <span class="mix-tag-pill">${escapeHtml(mix.tag || "TOP MIX")}</span>
        <span class="mix-cover-label">${escapeHtml(mix.title)}</span>
        <span class="mix-accent-bar" aria-hidden="true"></span>
        <button type="button" class="discover-card-fab" aria-label="Putar ${escapeHtml(mix.title)}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 4.8a1 1 0 0 1 1.52-.85l11.2 7.2a1 1 0 0 1 0 1.7l-11.2 7.2a1 1 0 0 1-1.52-.85V4.8z"/></svg>
        </button>
      </div>
      <span class="discover-card-title">${escapeHtml(mix.title)}</span>
      <span class="discover-card-sub">${escapeHtml(mix.subtitle || "")}</span>
    `;
    const open = () => openMixDetail(mix);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    card.querySelector(".discover-card-fab").addEventListener("click", (e) => {
      e.stopPropagation();
      playMixImmediately(mix);
    });
    return card;
  }

  function createRadioCard(station, badgeText = "RADIO") {
    const card = document.createElement("article");
    card.className = "discover-card radio-card";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `Buka ${station.title}`);
    const art = station.artwork || makeFallbackCover(station.artist || station.title, badgeText);
    card.innerHTML = `
      <div class="radio-poster" style="--radio-bg: ${escapeHtml(station.bg || "linear-gradient(155deg, #fb7185, #881337)")};">
        <div class="radio-poster-top">
          <span class="radio-badge">
            <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9 9 0 0 0 0 13M18.5 5.5a9 9 0 0 1 0 13"/></svg>
            <span>${escapeHtml(badgeText)}</span>
          </span>
        </div>
        <div class="radio-avatar-ring">
          <img src="${escapeHtml(art)}" alt="${escapeHtml(station.artist || station.title)}" loading="lazy">
        </div>
        <span class="radio-poster-name">${escapeHtml(station.artist || station.title)}</span>
        <button type="button" class="discover-card-fab" aria-label="Putar ${escapeHtml(station.title)}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 4.8a1 1 0 0 1 1.52-.85l11.2 7.2a1 1 0 0 1 0 1.7l-11.2 7.2a1 1 0 0 1-1.52-.85V4.8z"/></svg>
        </button>
      </div>
      <span class="discover-card-title">${escapeHtml(station.title)}</span>
      <span class="discover-card-sub">${escapeHtml(station.subtitle || "Endless radio station")}</span>
    `;
    const open = () => openRadioDetail(station);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    card.querySelector(".discover-card-fab").addEventListener("click", (e) => {
      e.stopPropagation();
      playRadioImmediately(station);
    });
    return card;
  }

  function createArtistCard(artist) {
    const card = document.createElement("article");
    card.className = "discover-card artist-card";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `Buka profil artis ${artist.name}`);
    const art = artist.artwork || makeFallbackCover(artist.name, "Artist");
    card.innerHTML = `
      <div class="artist-avatar-wrap">
        <img src="${escapeHtml(art)}" alt="${escapeHtml(artist.name)}" loading="lazy">
        <span class="artist-verified-dot" aria-hidden="true">
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><path d="M9.5 16.6L4.9 12l1.4-1.4 3.2 3.2 8.2-8.2 1.4 1.4-9.6 9.6z"/></svg>
        </span>
        <button type="button" class="discover-card-fab" aria-label="Putar lagu ${escapeHtml(artist.name)}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 4.8a1 1 0 0 1 1.52-.85l11.2 7.2a1 1 0 0 1 0 1.7l-11.2 7.2a1 1 0 0 1-1.52-.85V4.8z"/></svg>
        </button>
      </div>
      <span class="discover-card-title">${escapeHtml(artist.name)}</span>
      <span class="discover-card-sub">${escapeHtml(artist.subtitle || "Artist")}</span>
    `;
    const open = () => openArtistDetail(artist);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    card.querySelector(".discover-card-fab").addEventListener("click", async (e) => {
      e.stopPropagation();
      showToast(`Memuat lagu populer ${artist.name}...`);
      try {
        const res = await fetch(`/api/artist?id=${encodeURIComponent(artist.browseId || artist.id || "")}&name=${encodeURIComponent(artist.name || "")}`);
        const prof = await res.json();
        if (prof?.topSongs?.length > 0) {
          engine.playTrackFromList(prof.topSongs[0], prof.topSongs, true);
          recordHistory(prof.topSongs[0]);
          syncPlaybackUI();
        }
      } catch {
        showToast("Gagal memutar artis saat ini.");
      }
    });
    return card;
  }

  function createAlbumCard(album) {
    const card = document.createElement("article");
    card.className = "discover-card album-card";
    card.tabIndex = 0;
    card.setAttribute("role", "button");
    card.setAttribute("aria-label", `Buka album ${album.title}`);
    const art = album.artwork || makeFallbackCover(album.title, album.albumType || "Album");
    const subParts = [album.year, album.artist].filter(Boolean).join(" · ") || album.subtitle || "Album";
    card.innerHTML = `
      <div class="album-cover-wrap">
        <img src="${escapeHtml(art)}" alt="${escapeHtml(album.title)}" loading="lazy">
        <span class="album-type-chip">${escapeHtml(album.albumType || "Album")}</span>
        <button type="button" class="discover-card-fab" aria-label="Putar album ${escapeHtml(album.title)}">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7.5 4.8a1 1 0 0 1 1.52-.85l11.2 7.2a1 1 0 0 1 0 1.7l-11.2 7.2a1 1 0 0 1-1.52-.85V4.8z"/></svg>
        </button>
      </div>
      <span class="discover-card-title">${escapeHtml(album.title)}</span>
      <span class="discover-card-sub">${escapeHtml(subParts)}</span>
    `;
    const open = () => openAlbumDetail(album);
    card.addEventListener("click", open);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        open();
      }
    });
    card.querySelector(".discover-card-fab").addEventListener("click", async (e) => {
      e.stopPropagation();
      showToast(`Memuat album "${album.title}"...`);
      try {
        const res = await fetch(`/api/album?id=${encodeURIComponent(album.browseId || album.id || "")}`);
        const data = await res.json();
        if (data?.tracks?.length > 0) {
          engine.playTrackFromList(data.tracks[0], data.tracks, true);
          recordHistory(data.tracks[0]);
          syncPlaybackUI();
        }
      } catch {
        showToast("Gagal memutar album saat ini.");
      }
    });
    return card;
  }

  async function playMixImmediately(mix) {
    showToast(`Menyiapkan ${mix.title}...`);
    try {
      const qs = new URLSearchParams({
        id: mix.id || "",
        title: mix.title || "",
        artists: Array.isArray(mix.artists) ? mix.artists.join(",") : "",
      });
      const res = await fetch(`/api/mix?${qs.toString()}`);
      const data = await res.json();
      if (data?.tracks?.length > 0) {
        engine.playTrackFromList(data.tracks[0], data.tracks, true);
        recordHistory(data.tracks[0]);
        syncPlaybackUI();
        showToast(`Memutar ${mix.title} (${data.tracks.length} lagu)`);
      }
    } catch {
      showToast("Gagal menyiapkan mix.");
    }
  }

  async function playRadioImmediately(station) {
    showToast(`Menyiapkan ${station.title}...`);
    try {
      const qs = new URLSearchParams();
      if (station.playlistId) qs.set("playlistId", station.playlistId);
      if (station.videoId) qs.set("videoId", station.videoId);
      if (station.artist) qs.set("artist", station.artist);
      if (station.title) qs.set("title", station.title);
      const res = await fetch(`/api/radio?${qs.toString()}`);
      const data = await res.json();
      if (data?.tracks?.length > 0) {
        engine.playTrackFromList(data.tracks[0], data.tracks, true);
        recordHistory(data.tracks[0]);
        syncPlaybackUI();
        showToast(`Memutar ${station.title} (${data.tracks.length} lagu)`);
      }
    } catch {
      showToast("Gagal menyiapkan radio station.");
    }
  }

  function renderDiscoverShelves() {
    const recentTracks = [...userState.likedTracks, ...userState.history].filter(
      (t) => t && t.type === "youtube" && t.artist && !/youtube music|unknown/i.test(t.artist)
    );
    const favArtists = [...new Set(recentTracks.map((t) => String(t.artist).split(",")[0].trim()).filter(Boolean))];

    const mixesToRender = [...(discoverData.topMixes || [])];
    if (favArtists.length >= 2) {
      mixesToRender.unshift({
        id: "mix-daily-personal",
        title: "Daily Mix 1",
        tag: "FOR YOU",
        accent: "#ff5c8a",
        bg: "linear-gradient(145deg, #ff5c8a, #3b0764)",
        artists: favArtists.slice(0, 4),
        subtitle: `${favArtists.slice(0, 3).join(", ")} and more`,
        artwork: recentTracks[0]?.artwork || "",
      });
    }

    if (shelfTopMixes) {
      shelfTopMixes.innerHTML = "";
      mixesToRender.forEach((m) => shelfTopMixes.appendChild(createMixCard(m)));
    }

    const recStations = [...(discoverData.recommendedStations || [])];
    if (favArtists[0] && !recStations.some((s) => s.artist.toLowerCase() === favArtists[0].toLowerCase())) {
      recStations.unshift({
        id: `station-user-${favArtists[0].toLowerCase()}`,
        artist: favArtists[0],
        title: `${favArtists[0]} Radio`,
        subtitle: `Based on your listening · ${favArtists.slice(0, 3).join(", ")}`,
        accent: "#ff5c8a",
        bg: "linear-gradient(155deg, #ff85a8 0%, #7c1842 100%)",
        artwork: recentTracks[0]?.artwork || "",
        videoId: recentTracks[0]?.videoId || "",
      });
    }

    if (shelfRecStations) {
      shelfRecStations.innerHTML = "";
      recStations.forEach((s) => shelfRecStations.appendChild(createRadioCard(s, "STATION")));
    }

    if (shelfPopularRadio) {
      shelfPopularRadio.innerHTML = "";
      (discoverData.popularRadio || []).forEach((r) => shelfPopularRadio.appendChild(createRadioCard(r, "RADIO")));
    }

    if (shelfPopularArtists) {
      shelfPopularArtists.innerHTML = "";
      (discoverData.popularArtists || []).forEach((a) => shelfPopularArtists.appendChild(createArtistCard(a)));
    }

    if (shelfPopularAlbums) {
      shelfPopularAlbums.innerHTML = "";
      (discoverData.popularAlbums || []).forEach((alb) => shelfPopularAlbums.appendChild(createAlbumCard(alb)));
    }

    renderHomeQuickAccess();
  }

  // ========================================================================
  // 5B. DRILL-DOWN DETAIL PAGE (ARTIST, ALBUM, TOP MIX, RADIO STATION)
  // ========================================================================

  function pushDetailHistory(descriptor) {
    if (activeTab !== "detail") {
      detailHistory = [{ returnTab: activeTab }];
    } else if (currentDetail) {
      detailHistory.push(currentDetail);
    }
    currentDetail = descriptor;
    switchTab("detail", { preserveDetailHistory: true });
  }

  function navigateDetailBack() {
    if (activeTab !== "detail") return false;
    const prev = detailHistory.pop();
    if (!prev) {
      switchTab("home");
      return true;
    }
    if (prev.returnTab) {
      currentDetail = null;
      switchTab(prev.returnTab);
      return true;
    }
    currentDetail = null;
    if (prev.kind === "artist") openArtistDetail(prev.data, true);
    else if (prev.kind === "album") openAlbumDetail(prev.data, true);
    else if (prev.kind === "mix") openMixDetail(prev.data, true);
    else if (prev.kind === "radio") openRadioDetail(prev.data, true);
    else switchTab("home");
    return true;
  }

  function setDetailLoadingState(kind, title, artwork, eyebrow) {
    detailHero.className = `detail-hero is-${kind}`;
    detailKindPill.textContent = eyebrow;
    detailEyebrowText.textContent = eyebrow;
    detailEyebrowText.hidden = kind === "artist";
    detailVerifiedBadge.hidden = kind !== "artist";
    detailTitle.textContent = title || "Memuat...";
    detailSubtitleRow.innerHTML = `<span>Memuat daftar lagu &amp; detail...</span>`;
    detailDesc.hidden = true;
    detailRadioBtn.hidden = true;
    detailSavePlBtn.hidden = true;
    detailAlbumsSection.hidden = true;
    detailSinglesSection.hidden = true;
    detailRelatedSection.hidden = true;
    detailTracksSection.hidden = false;
    detailTracksList.innerHTML = `<li class="empty-state-box">Memuat data dari YouTube Music...</li>`;
    const art = artwork || "assets/icon-512.png";
    detailCoverImg.src = art;
    detailHeroBg.style.backgroundImage = `url("${art}")`;
  }

  function bindDetailActionButtons(tracks, saveMeta = null, radioMeta = null) {
    const safeTracks = Array.isArray(tracks) ? tracks : [];
    detailPlayBtn.disabled = safeTracks.length === 0;
    detailShuffleBtn.disabled = safeTracks.length === 0;

    detailPlayBtn.onclick = () => {
      if (safeTracks.length === 0) return;
      engine.playTrackFromList(safeTracks[0], safeTracks, true);
      recordHistory(safeTracks[0]);
      syncPlaybackUI();
    };

    detailShuffleBtn.onclick = () => {
      if (safeTracks.length === 0) return;
      const shuffled = [...safeTracks].sort(() => Math.random() - 0.5);
      engine.playTrackFromList(shuffled[0], shuffled, true);
      recordHistory(shuffled[0]);
      syncPlaybackUI();
      showToast("Memutar secara acak (Shuffle)");
    };

    if (radioMeta) {
      detailRadioBtn.hidden = false;
      detailRadioBtn.onclick = () => openRadioDetail(radioMeta);
    } else {
      detailRadioBtn.hidden = true;
    }

    if (saveMeta && safeTracks.length > 0) {
      detailSavePlBtn.hidden = false;
      detailSavePlBtn.onclick = () => {
        const pl = {
          id: `pl-${Date.now()}`,
          name: saveMeta.name || "Saved Collection",
          color: saveMeta.color || PLAYLIST_GRADIENTS[userState.playlists.length % PLAYLIST_GRADIENTS.length],
          cover: saveMeta.cover || safeTracks[0]?.artwork || "",
          tracks: safeTracks.map(compactTrackForStorage).filter(Boolean),
        };
        userState.playlists.unshift(pl);
        saveState();
        renderRailPlaylists();
        renderHomeQuickAccess();
        showToast(`Disimpan "${pl.name}" (${pl.tracks.length} lagu) ke Library!`);
      };
    } else {
      detailSavePlBtn.hidden = true;
    }
  }

  async function openArtistDetail(artist, isBackNav = false) {
    const reqId = ++detailRequestSeq;
    const descriptor = { kind: "artist", data: artist };
    if (!isBackNav) pushDetailHistory(descriptor);
    else currentDetail = descriptor;

    setDetailLoadingState("artist", artist.name || "Artist", artist.artwork, "Artist");

    try {
      const qs = new URLSearchParams();
      if (artist.browseId || artist.id) qs.set("id", artist.browseId || artist.id);
      if (artist.name) qs.set("name", artist.name);
      const res = await fetch(`/api/artist?${qs.toString()}`);
      if (reqId !== detailRequestSeq) return;
      if (!res.ok) throw new Error("Not found");
      const prof = await res.json();

      detailTitle.textContent = prof.name;
      detailCoverImg.src = prof.avatar || artist.artwork || "assets/icon-512.png";
      detailHeroBg.style.backgroundImage = `url("${prof.banner || prof.avatar || "assets/icon-512.png"}")`;
      detailSubtitleRow.innerHTML = `<span>${escapeHtml(prof.monthlyListeners || "Verified Artist")}</span>${
        prof.albums?.length ? `<span>·</span><span>${prof.albums.length} Albums</span>` : ""
      }${prof.singles?.length ? `<span>·</span><span>${prof.singles.length} Singles &amp; EPs</span>` : ""}`;
      if (prof.description) {
        detailDesc.textContent = prof.description;
        detailDesc.hidden = false;
      }

      if (prof.topSongs?.[0]) setAmbientPaletteFromTrack(prof.topSongs[0]);

      detailTracksKicker.textContent = "POPULAR";
      detailTracksHeading.textContent = "Popular songs";
      detailTracksList.innerHTML = "";
      if (prof.topSongs?.length > 0) {
        const frag = document.createDocumentFragment();
        prof.topSongs.forEach((t, i) =>
          frag.appendChild(createSongRow(t, prof.topSongs, { trackNumber: i + 1 }))
        );
        detailTracksList.appendChild(frag);
      } else {
        detailTracksList.innerHTML = `<li class="empty-state-box">Belum ada lagu populer tersedia.</li>`;
      }

      if (prof.albums?.length > 0) {
        detailAlbumsSection.hidden = false;
        detailAlbumsShelf.innerHTML = "";
        prof.albums.forEach((alb) => detailAlbumsShelf.appendChild(createAlbumCard(alb)));
      }

      if (prof.singles?.length > 0) {
        detailSinglesSection.hidden = false;
        detailSinglesShelf.innerHTML = "";
        prof.singles.forEach((sg) => detailSinglesShelf.appendChild(createAlbumCard(sg)));
      }

      if (prof.relatedArtists?.length > 0) {
        detailRelatedSection.hidden = false;
        detailRelatedShelf.innerHTML = "";
        prof.relatedArtists.forEach((rel) => detailRelatedShelf.appendChild(createArtistCard(rel)));
      }

      bindDetailActionButtons(
        prof.topSongs || [],
        { name: `This Is ${prof.name}`, cover: prof.avatar },
        {
          title: `${prof.name} Radio`,
          artist: prof.name,
          playlistId: prof.radioId || "",
          videoId: prof.topSongs?.[0]?.videoId || "",
          artwork: prof.avatar || "",
        }
      );
    } catch {
      if (reqId !== detailRequestSeq) return;
      detailTracksList.innerHTML = `<li class="empty-state-box">Gagal memuat halaman artis. Coba lagi sebentar.</li>`;
    }
  }

  async function openAlbumDetail(album, isBackNav = false) {
    const reqId = ++detailRequestSeq;
    const descriptor = { kind: "album", data: album };
    if (!isBackNav) pushDetailHistory(descriptor);
    else currentDetail = descriptor;

    setDetailLoadingState("album", album.title || "Album", album.artwork, album.albumType || "Album");

    try {
      const id = album.browseId || album.id || "";
      const res = await fetch(`/api/album?id=${encodeURIComponent(id)}`);
      if (reqId !== detailRequestSeq) return;
      if (!res.ok) throw new Error("Not found");
      const data = await res.json();

      detailTitle.textContent = data.title;
      detailEyebrowText.textContent = data.subtitle || "ALBUM";
      detailCoverImg.src = data.artwork || album.artwork || "assets/icon-512.png";
      detailHeroBg.style.backgroundImage = `url("${data.artwork || album.artwork || "assets/icon-512.png"}")`;

      detailSubtitleRow.innerHTML = "";
      const artBtn = document.createElement("button");
      artBtn.type = "button";
      artBtn.className = "detail-artist-chip";
      artBtn.textContent = data.artist || album.artist || "Artist";
      artBtn.addEventListener("click", () =>
        openArtistDetail({ id: data.artistId || album.artistId || "", name: data.artist || album.artist, artwork: data.artwork })
      );
      detailSubtitleRow.appendChild(artBtn);
      if (data.meta) {
        const metaSpan = document.createElement("span");
        metaSpan.textContent = `· ${data.meta}`;
        detailSubtitleRow.appendChild(metaSpan);
      }

      if (data.tracks?.[0]) setAmbientPaletteFromTrack(data.tracks[0]);

      detailTracksKicker.textContent = "ALBUM TRACKLIST";
      detailTracksHeading.textContent = `${data.tracks?.length || 0} lagu`;
      detailTracksList.innerHTML = "";
      if (data.tracks?.length > 0) {
        const frag = document.createDocumentFragment();
        data.tracks.forEach((t, i) =>
          frag.appendChild(createSongRow(t, data.tracks, { trackNumber: t.trackNumber || i + 1, hideArt: true }))
        );
        detailTracksList.appendChild(frag);
      } else {
        detailTracksList.innerHTML = `<li class="empty-state-box">Daftar lagu album tidak tersedia.</li>`;
      }

      bindDetailActionButtons(
        data.tracks || [],
        { name: `${data.title} — ${data.artist}`, cover: data.artwork },
        data.tracks?.[0]
          ? { title: `${data.title} Radio`, artist: data.artist, videoId: data.tracks[0].videoId, artwork: data.artwork }
          : null
      );
    } catch {
      if (reqId !== detailRequestSeq) return;
      detailTracksList.innerHTML = `<li class="empty-state-box">Gagal memuat detail album. Coba lagi sebentar.</li>`;
    }
  }

  async function openMixDetail(mix, isBackNav = false) {
    const reqId = ++detailRequestSeq;
    const descriptor = { kind: "mix", data: mix };
    if (!isBackNav) pushDetailHistory(descriptor);
    else currentDetail = descriptor;

    setDetailLoadingState("mix", mix.title || "Top Mix", mix.artwork, mix.tag || "TOP MIX");

    try {
      const qs = new URLSearchParams({
        id: mix.id || "",
        title: mix.title || "",
        artists: Array.isArray(mix.artists) ? mix.artists.join(",") : "",
      });
      const res = await fetch(`/api/mix?${qs.toString()}`);
      if (reqId !== detailRequestSeq) return;
      const data = await res.json();

      detailTitle.textContent = data.title || mix.title;
      const cover = mix.artwork || data.cover || "assets/icon-512.png";
      detailCoverImg.src = cover;
      detailHeroBg.style.backgroundImage = `url("${cover}")`;
      detailSubtitleRow.innerHTML = `<span>${escapeHtml(data.subtitle || mix.subtitle || "")}</span><span>·</span><span>${data.tracks?.length || 0} lagu</span>`;

      if (data.tracks?.[0]) setAmbientPaletteFromTrack(data.tracks[0]);

      detailTracksKicker.textContent = "CURATED FOR YOU";
      detailTracksHeading.textContent = "Mix tracklist";
      detailTracksList.innerHTML = "";
      if (data.tracks?.length > 0) {
        const frag = document.createDocumentFragment();
        data.tracks.forEach((t, i) => frag.appendChild(createSongRow(t, data.tracks, { trackNumber: i + 1 })));
        detailTracksList.appendChild(frag);
      } else {
        detailTracksList.innerHTML = `<li class="empty-state-box">Gagal memuat lagu mix.</li>`;
      }

      bindDetailActionButtons(
        data.tracks || [],
        { name: data.title || mix.title, cover, color: mix.bg }
      );
    } catch {
      if (reqId !== detailRequestSeq) return;
      detailTracksList.innerHTML = `<li class="empty-state-box">Gagal memuat Top Mix. Coba lagi sebentar.</li>`;
    }
  }

  async function openRadioDetail(station, isBackNav = false) {
    const reqId = ++detailRequestSeq;
    const descriptor = { kind: "radio", data: station };
    if (!isBackNav) pushDetailHistory(descriptor);
    else currentDetail = descriptor;

    setDetailLoadingState("radio", station.title || "Radio Station", station.artwork, "RADIO STATION");

    try {
      const qs = new URLSearchParams();
      if (station.playlistId) qs.set("playlistId", station.playlistId);
      if (station.videoId) qs.set("videoId", station.videoId);
      if (station.artist) qs.set("artist", station.artist);
      if (station.title) qs.set("title", station.title);
      const res = await fetch(`/api/radio?${qs.toString()}`);
      if (reqId !== detailRequestSeq) return;
      const data = await res.json();

      detailTitle.textContent = data.title || station.title;
      const cover = station.artwork || data.cover || "assets/icon-512.png";
      detailCoverImg.src = cover;
      detailHeroBg.style.backgroundImage = `url("${cover}")`;
      detailSubtitleRow.innerHTML = `<span>${escapeHtml(data.subtitle || station.subtitle || "")}</span><span>·</span><span>${data.tracks?.length || 0} lagu</span>`;

      if (data.tracks?.[0]) setAmbientPaletteFromTrack(data.tracks[0]);

      detailTracksKicker.textContent = "ENDLESS RADIO";
      detailTracksHeading.textContent = "Station queue";
      detailTracksList.innerHTML = "";
      if (data.tracks?.length > 0) {
        const frag = document.createDocumentFragment();
        data.tracks.forEach((t, i) => frag.appendChild(createSongRow(t, data.tracks, { trackNumber: i + 1 })));
        detailTracksList.appendChild(frag);
      } else {
        detailTracksList.innerHTML = `<li class="empty-state-box">Radio station belum tersedia saat ini.</li>`;
      }

      bindDetailActionButtons(
        data.tracks || [],
        { name: data.title || station.title, cover, color: station.bg }
      );
    } catch {
      if (reqId !== detailRequestSeq) return;
      detailTracksList.innerHTML = `<li class="empty-state-box">Gagal memuat Radio Station. Coba lagi sebentar.</li>`;
    }
  }

  async function loadHomeFeeds() {
    heroGreetingTitle.textContent = getTimeGreeting();
    railProfileInitial.textContent = (userState.profileName[0] || "M").toUpperCase();

    renderShelfSkeletons(shelfTopMixes, 6, false);
    renderShelfSkeletons(shelfRecStations, 6, false);
    renderShelfSkeletons(shelfPopularRadio, 6, false);
    renderShelfSkeletons(shelfPopularArtists, 6, true);
    renderShelfSkeletons(shelfPopularAlbums, 6, false);
    renderHomeQuickAccess();

    const [discoverRes, globalRes, indoRes, chillRes] = await Promise.allSettled([
      fetch("/api/discover").then((r) => r.json()),
      fetch("/api/youtube-search?q=" + encodeURIComponent("The Weeknd Billie Eilish") + "&limit=12").then((r) => r.json()),
      fetch("/api/youtube-search?q=" + encodeURIComponent("Tulus Hindia Bernadya") + "&limit=12").then((r) => r.json()),
      fetch("/api/youtube-search?q=" + encodeURIComponent("Nadin Amizah Frank Ocean") + "&limit=12").then((r) => r.json()),
      refreshPcLibrary(),
    ]);

    if (discoverRes.status === "fulfilled" && discoverRes.value) {
      discoverData = {
        topMixes: Array.isArray(discoverRes.value.topMixes) ? discoverRes.value.topMixes : [],
        recommendedStations: Array.isArray(discoverRes.value.recommendedStations) ? discoverRes.value.recommendedStations : [],
        popularRadio: Array.isArray(discoverRes.value.popularRadio) ? discoverRes.value.popularRadio : [],
        popularArtists: Array.isArray(discoverRes.value.popularArtists) ? discoverRes.value.popularArtists : [],
        popularAlbums: Array.isArray(discoverRes.value.popularAlbums) ? discoverRes.value.popularAlbums : [],
      };
      renderDiscoverShelves();
    }

    if (globalRes.status === "fulfilled" && Array.isArray(globalRes.value?.results)) {
      globalTracks = globalRes.value.results;
    }
    if (indoRes.status === "fulfilled" && Array.isArray(indoRes.value?.results)) {
      indoTracks = indoRes.value.results;
    }
    if (chillRes.status === "fulfilled" && Array.isArray(chillRes.value?.results)) {
      chillTracks = chillRes.value.results;
    }

    renderHomeShelves();

    const featured = indoTracks[0] || globalTracks[0] || pcTracks[0];
    if (featured) {
      heroGreetArt.src = getTrackArt(featured);
      gachaReelImg.src = getTrackArt(globalTracks[1] || featured);
      if (engine.currentTrack?.type === "synth" && !engine.isPlaying) {
        setAmbientPaletteFromTrack(featured);
      }
    }
  }

  function renderHomePcShelf() {
    if (!shelfPcWrap || !shelfPc) return;
    if (pcTracks.length === 0) {
      shelfPcWrap.hidden = true;
      return;
    }
    shelfPcWrap.hidden = false;
    shelfPc.innerHTML = "";
    pcTracks.slice(0, 12).forEach((t) => shelfPc.appendChild(createMediaCard(t, pcTracks)));
  }

  function renderHomeShelves() {
    const quickList = [...pcTracks.slice(0, 2), ...indoTracks.slice(0, 4), ...globalTracks.slice(0, 4)].slice(0, 8);
    quickPicksGrid.innerHTML = "";
    if (quickList.length === 0) {
      engine.savedQueue.forEach((t) => quickPicksGrid.appendChild(createSongRow(t, engine.savedQueue)));
    } else {
      quickList.forEach((t) => quickPicksGrid.appendChild(createSongRow(t, quickList)));
    }

    shelfGlobal.innerHTML = "";
    globalTracks.forEach((t) => shelfGlobal.appendChild(createMediaCard(t, globalTracks)));

    shelfIndo.innerHTML = "";
    indoTracks.forEach((t) => shelfIndo.appendChild(createMediaCard(t, indoTracks)));

    renderHomePcShelf();

    shelfChill.innerHTML = "";
    chillTracks.forEach((t) => shelfChill.appendChild(createMediaCard(t, chillTracks)));
  }

  // ========================================================================
  // 6. SEARCH PAGE & MOODS GRID
  // ========================================================================

  function renderMoodsGrid() {
    moodGrid.innerHTML = "";
    MOODS.forEach((m) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "mood-card";
      btn.style.setProperty("--mood-color", m.color);
      btn.innerHTML = `
        <span class="mood-card-title">${escapeHtml(m.label)}</span>
        <span class="mood-card-sub">${escapeHtml(m.sub)}</span>
      `;
      btn.addEventListener("click", () => {
        if (m.local) {
          switchTab("local");
          return;
        }
        activeMoodLabel = m.label;
        setSearchFilter("all", true);
        searchInput.value = m.query;
        runSearch(m.query, m.label);
      });
      moodGrid.appendChild(btn);
    });
  }

  function setSearchFilter(filter, silent = false) {
    searchFilter = ["all", "songs", "artists", "albums", "local"].includes(filter) ? filter : "all";
    searchFilterBtns.forEach((b) => {
      const active = b.dataset.searchFilter === searchFilter;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-checked", String(active));
    });

    if (searchFilter === "local") {
      searchStatusLine.textContent = "Filtering your PC music/ folder & local phone audio.";
      searchInput.placeholder = "Filter local music...";
    } else if (searchFilter === "artists") {
      searchStatusLine.textContent = "YouTube Music · Cari penyanyi & lihat semua albumnya.";
      searchInput.placeholder = "Cari nama penyanyi (contoh: Hindia, Tulus, NIKI)...";
    } else if (searchFilter === "albums") {
      searchStatusLine.textContent = "YouTube Music · Cari album studio, EP, atau single.";
      searchInput.placeholder = "Cari judul album atau penyanyi...";
    } else {
      searchStatusLine.textContent = "YouTube Music · Cari lagu, penyanyi, atau album.";
      searchInput.placeholder = "Cari lagu, artis, atau album di YouTube Music...";
    }

    if (!silent) {
      const q = searchInput.value.trim();
      if (q || searchFilter === "local") {
        if (searchResults.length > 0 || searchArtistResults.length > 0 || searchAlbumResults.length > 0) {
          if (searchFilter === "local") runSearch(q);
          else renderSearchResults();
        } else {
          runSearch(q);
        }
      }
    }
  }

  async function runSearch(rawQuery, customHeading = "") {
    const q = (rawQuery || "").trim();
    searchClearBtn.hidden = q.length === 0;

    if (!q && searchFilter !== "local") {
      moodBrowseWrap.hidden = false;
      searchResultsWrap.hidden = true;
      searchBackMoodsBtn.hidden = true;
      return;
    }

    if (searchAbort) searchAbort.abort();
    searchAbort = new AbortController();
    searchLoading = true;
    moodBrowseWrap.hidden = true;
    searchResultsWrap.hidden = false;
    searchBackMoodsBtn.hidden = false;
    searchResultsHeading.textContent = customHeading || (q ? `Results for "${q}"` : "Local Music");
    if (searchArtistsSection) searchArtistsSection.hidden = true;
    if (searchAlbumsSection) searchAlbumsSection.hidden = true;
    if (searchSongsSection) searchSongsSection.hidden = false;
    searchResultsList.innerHTML = `<li class="empty-state-box">Mencari lagu, artis &amp; album...</li>`;

    try {
      if (searchFilter === "local") {
        await refreshPcLibrary();
        const combined = [...uploadedTracks, ...pcTracks];
        const ql = q.toLowerCase();
        searchResults = ql
          ? combined.filter((t) => t.title.toLowerCase().includes(ql) || t.artist.toLowerCase().includes(ql))
          : combined;
        searchArtistResults = [];
        searchAlbumResults = [];
      } else {
        const res = await fetch(`/api/search-catalog?q=${encodeURIComponent(q)}&limit=16`, {
          signal: searchAbort.signal,
        });
        const data = await res.json();
        const ql = q.toLowerCase();
        const localHits =
          searchFilter === "all"
            ? [...uploadedTracks, ...pcTracks].filter(
                (t) => t.title.toLowerCase().includes(ql) || t.artist.toLowerCase().includes(ql)
              )
            : [];
        searchResults = [...localHits, ...(data.songs || [])];
        searchArtistResults = Array.isArray(data.artists) ? data.artists : [];
        searchAlbumResults = Array.isArray(data.albums) ? data.albums : [];
      }

      searchLoading = false;
      renderSearchResults();
    } catch (err) {
      if (err.name === "AbortError") return;
      searchLoading = false;
      searchResults = [];
      searchArtistResults = [];
      searchAlbumResults = [];
      renderSearchResults();
    }
  }

  function renderSearchResults() {
    searchResultsList.innerHTML = "";
    if (searchArtistsShelf) searchArtistsShelf.innerHTML = "";
    if (searchAlbumsShelf) searchAlbumsShelf.innerHTML = "";

    if (searchLoading) {
      if (searchArtistsSection) searchArtistsSection.hidden = true;
      if (searchAlbumsSection) searchAlbumsSection.hidden = true;
      if (searchSongsSection) searchSongsSection.hidden = false;
      searchResultsList.innerHTML = `<li class="empty-state-box">Mencari...</li>`;
      return;
    }

    const showArtists = (searchFilter === "all" || searchFilter === "artists") && searchArtistResults.length > 0;
    const showAlbums = (searchFilter === "all" || searchFilter === "albums") && searchAlbumResults.length > 0;
    const showSongs = searchFilter === "all" || searchFilter === "songs" || searchFilter === "local";

    if (searchArtistsSection) {
      searchArtistsSection.hidden = !showArtists;
      if (showArtists && searchArtistsShelf) {
        searchArtistResults.forEach((a) => searchArtistsShelf.appendChild(createArtistCard(a)));
      }
    }

    if (searchAlbumsSection) {
      searchAlbumsSection.hidden = !showAlbums;
      if (showAlbums && searchAlbumsShelf) {
        searchAlbumResults.forEach((alb) => searchAlbumsShelf.appendChild(createAlbumCard(alb)));
      }
    }

    if (searchSongsSection) {
      searchSongsSection.hidden = !showSongs && (showArtists || showAlbums);
    }
    if (searchSongsLabel) {
      searchSongsLabel.hidden = !(showSongs && (showArtists || showAlbums));
    }

    if (showSongs) {
      if (searchResults.length === 0) {
        searchResultsList.innerHTML = `<li class="empty-state-box">Tidak ada lagu ditemukan. Coba judul lagu atau artis lain.</li>`;
      } else {
        const frag = document.createDocumentFragment();
        searchResults.forEach((t) => frag.appendChild(createSongRow(t, searchResults)));
        searchResultsList.appendChild(frag);
      }
    } else if (!showArtists && !showAlbums) {
      if (searchSongsSection) searchSongsSection.hidden = false;
      searchResultsList.innerHTML = `<li class="empty-state-box">Tidak ada hasil untuk filter ini. Coba kata kunci lain.</li>`;
    }
  }

  // ========================================================================
  // 7. LIBRARY & PLAYLISTS PAGE
  // ========================================================================

  function renderRailPlaylists() {
    railCustomPlaylists.innerHTML = "";
    userState.playlists.forEach((pl, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "rail-circle-btn";
      btn.style.background = pl.color || PLAYLIST_GRADIENTS[i % PLAYLIST_GRADIENTS.length];
      if (pl.cover) {
        const img = document.createElement("img");
        img.src = pl.cover;
        img.alt = "";
        img.loading = "lazy";
        img.onerror = () => {
          img.remove();
          btn.textContent = (pl.name[0] || "P").toUpperCase();
        };
        btn.appendChild(img);
      } else {
        btn.textContent = (pl.name[0] || "P").toUpperCase();
      }
      btn.title = pl.name;
      btn.setAttribute("aria-label", `Open playlist ${pl.name}`);
      btn.addEventListener("click", () => {
        if (activePlaylistId !== pl.id) {
          activePlaylistId = pl.id;
          plAddPanelOpen = pl.tracks.length === 0;
          if (plAddSearchInput) plAddSearchInput.value = "";
          if (plAddSearchClear) plAddSearchClear.hidden = true;
          plAddCurrentResults = [];
        }
        libraryFilter = "playlists";
        switchTab("library");
      });
      railCustomPlaylists.appendChild(btn);
    });
  }

  function renderLibraryPage() {
    libFilterBtns.forEach((b) => {
      const active = b.dataset.libFilter === libraryFilter;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });

    // Render playlists grid
    libPlaylistsSection.hidden = libraryFilter === "liked" || libraryFilter === "history" || Boolean(activePlaylistId);
    libPlaylistGrid.innerHTML = "";

    // Built-in Liked Songs card
    const likedCard = document.createElement("button");
    likedCard.type = "button";
    likedCard.className = "playlist-card";
    likedCard.innerHTML = `
      <span class="playlist-art" style="background: linear-gradient(135deg, #ff5c8a, #701a3d);">♥</span>
      <span class="playlist-card-name">Liked Songs</span>
      <span class="playlist-card-meta">${userState.likedTracks.length} songs</span>
    `;
    likedCard.addEventListener("click", () => {
      activePlaylistId = null;
      libraryFilter = "liked";
      renderLibraryPage();
    });
    libPlaylistGrid.appendChild(likedCard);

    userState.playlists.forEach((pl, i) => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "playlist-card";
      const bg = pl.color || PLAYLIST_GRADIENTS[i % PLAYLIST_GRADIENTS.length];
      const initial = escapeHtml((pl.name[0] || "M").toUpperCase());
      const badgeHtml = pl.source === "spotify"
        ? `<span class="playlist-source-badge" title="Imported from Spotify" aria-hidden="true"><svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm4.58 14.42a.75.75 0 0 1-1.03.25c-2.82-1.72-6.37-2.11-10.55-1.16a.75.75 0 1 1-.33-1.46c4.58-1.05 8.5-.6 11.66 1.34.35.22.46.68.25 1.03zm1.22-2.72a.94.94 0 0 1-1.29.31c-3.23-1.98-8.15-2.56-11.97-1.4a.94.94 0 1 1-.55-1.8c4.36-1.32 9.78-.68 13.5 1.6.44.27.58.85.31 1.29zm.11-2.83c-3.87-2.3-10.26-2.51-13.95-1.39a1.12 1.12 0 1 1-.65-2.15c4.24-1.29 11.3-1.04 15.75 1.6a1.12 1.12 0 0 1-1.15 1.94z"/></svg></span>`
        : "";
      const metaText = pl.source === "spotify" && pl.creator
        ? `${pl.tracks.length} songs · ${pl.creator}`
        : `${pl.tracks.length} songs`;
      card.innerHTML = `
        <span class="playlist-art" style="background: ${bg};">${pl.cover ? `<img src="${escapeHtml(pl.cover)}" alt="" loading="lazy">` : initial}${badgeHtml}</span>
        <span class="playlist-card-name">${escapeHtml(pl.name)}</span>
        <span class="playlist-card-meta">${escapeHtml(metaText)}</span>
      `;
      const coverImg = card.querySelector(".playlist-art img");
      if (coverImg) {
        coverImg.addEventListener("error", () => {
          const artEl = coverImg.parentElement;
          coverImg.remove();
          if (artEl) artEl.insertAdjacentText("afterbegin", (pl.name[0] || "M").toUpperCase());
        });
      }
      card.addEventListener("click", () => {
        if (activePlaylistId !== pl.id) {
          activePlaylistId = pl.id;
          plAddPanelOpen = pl.tracks.length === 0;
          if (plAddSearchInput) plAddSearchInput.value = "";
          if (plAddSearchClear) plAddSearchClear.hidden = true;
          plAddCurrentResults = [];
        }
        renderLibraryPage();
      });
      libPlaylistGrid.appendChild(card);
    });

    // Render song list section
    let tracksToShow = [];
    let heading = "Liked Songs";
    let viewingCustomPl = null;
    if (activePlaylistId) {
      const pl = userState.playlists.find((p) => p.id === activePlaylistId);
      if (pl) {
        viewingCustomPl = pl;
        heading = pl.name;
        tracksToShow = pl.tracks;
        libBackAllBtn.hidden = false;
      } else {
        activePlaylistId = null;
      }
    } else if (libraryFilter === "history") {
      heading = "Recently Played";
      tracksToShow = userState.history;
      libBackAllBtn.hidden = true;
    } else {
      heading = "Liked Songs";
      tracksToShow = userState.likedTracks;
      libBackAllBtn.hidden = true;
    }

    if (libPlBanner) {
      if (viewingCustomPl) {
        libPlBanner.hidden = false;
        const plIdx = userState.playlists.indexOf(viewingCustomPl);
        const plBg = viewingCustomPl.color || PLAYLIST_GRADIENTS[Math.max(0, plIdx) % PLAYLIST_GRADIENTS.length];
        const plInit = (viewingCustomPl.name[0] || "M").toUpperCase();
        if (libPlCoverArt) {
          libPlCoverArt.style.background = plBg;
          libPlCoverArt.innerHTML = viewingCustomPl.cover
            ? `<img src="${escapeHtml(viewingCustomPl.cover)}" alt="${escapeHtml(viewingCustomPl.name)}">`
            : escapeHtml(plInit);
        }
        if (libPlBannerTitle) libPlBannerTitle.textContent = viewingCustomPl.name;
        if (libPlBannerSub) {
          libPlBannerSub.textContent = `${viewingCustomPl.tracks.length} lagu${viewingCustomPl.source === "spotify" ? " · Spotify Import" : " · Playlist Kamu"}`;
        }
      } else {
        libPlBanner.hidden = true;
      }
    }

    if (libChangeCoverBtn) {
      libChangeCoverBtn.hidden = !viewingCustomPl;
      libChangeCoverBtn.onclick = () => {
        if (viewingCustomPl && libPlQuickCoverInput) libPlQuickCoverInput.click();
      };
    }

    if (libAddSongsBtn) {
      libAddSongsBtn.hidden = !viewingCustomPl;
      libAddSongsBtn.onclick = () => {
        if (!viewingCustomPl) return;
        plAddPanelOpen = !plAddPanelOpen;
        if (libAddSongsPanel) libAddSongsPanel.hidden = !plAddPanelOpen;
        if (plAddPanelOpen) {
          renderPlaylistQuickAddSuggestions();
          window.setTimeout(() => plAddSearchInput?.focus(), 40);
        }
      };
    }

    if (libRenamePlBtn) {
      libRenamePlBtn.hidden = !viewingCustomPl;
      libRenamePlBtn.onclick = () => {
        if (viewingCustomPl) openRenamePlaylistModal(viewingCustomPl);
      };
    }

    if (libDeletePlBtn) {
      libDeletePlBtn.hidden = !viewingCustomPl;
      libDeletePlBtn.onclick = () => {
        if (!viewingCustomPl) return;
        const idx = userState.playlists.findIndex((p) => p.id === viewingCustomPl.id);
        if (idx !== -1) {
          const removedName = userState.playlists[idx].name;
          userState.playlists.splice(idx, 1);
          activePlaylistId = null;
          plAddPanelOpen = false;
          saveState();
          renderRailPlaylists();
          renderLibraryPage();
          showToast(`Playlist "${removedName}" dihapus`);
        }
      };
    }

    if (libAddSongsPanel) {
      if (!viewingCustomPl) {
        plAddPanelOpen = false;
        libAddSongsPanel.hidden = true;
      } else {
        if (viewingCustomPl.tracks.length === 0) plAddPanelOpen = true;
        libAddSongsPanel.hidden = !plAddPanelOpen;
        if (plAddPanelOpen) renderPlaylistQuickAddSuggestions();
      }
    }

    libSongsSection.hidden = libraryFilter === "playlists" && !activePlaylistId;
    libSongsHeading.textContent = viewingCustomPl ? "Daftar Lagu" : heading;
    libSongsList.innerHTML = "";

    if (tracksToShow.length === 0) {
      libSongsList.innerHTML = viewingCustomPl
        ? `<li class="empty-state-box">Playlist <strong>${escapeHtml(viewingCustomPl.name)}</strong> masih kosong. Cari &amp; klik <strong>+ Tambah</strong> di atas untuk mengisi lagu!</li>`
        : `<li class="empty-state-box">Belum ada lagu di sini. Ketuk <strong>♥</strong> pada lagu apa saja atau klik <strong>New playlist</strong> / <strong>Import Spotify</strong>.</li>`;
    } else {
      const frag = document.createDocumentFragment();
      tracksToShow.forEach((t) =>
        frag.appendChild(createSongRow(t, tracksToShow, viewingCustomPl ? { playlistId: viewingCustomPl.id } : {}))
      );
      libSongsList.appendChild(frag);
    }

    libPlayAllBtn.onclick = () => {
      if (tracksToShow.length > 0) {
        engine.playTrackFromList(tracksToShow[0], tracksToShow, true);
        recordHistory(tracksToShow[0]);
        syncPlaybackUI();
      }
    };
  }

  function openAddToPlaylistDialog(track) {
    if (!track || !addToPlDialog) return;
    pendingAddTrack = track;
    addToPlTrackName.textContent = `${track.title} · ${track.artist}`;
    addToPlList.innerHTML = "";

    if (userState.playlists.length === 0) {
      addToPlList.innerHTML = `<p class="dialog-sub">No playlists yet — create one below!</p>`;
    } else {
      userState.playlists.forEach((pl) => {
        const has = pl.tracks.some((t) => t.id === track.id);
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "dialog-pl-row";
        btn.innerHTML = `<span>${escapeHtml(pl.name)}</span><span>${has ? "✓ Added" : "+ Add"}</span>`;
        btn.addEventListener("click", () => {
          const existingIdx = pl.tracks.findIndex((t) => t.id === track.id);
          if (existingIdx === -1) {
            pl.tracks.unshift(compactTrackForStorage(track));
            saveState();
            renderLibraryPage();
            showToast(`Disimpan ke "${pl.name}"`);
          } else {
            pl.tracks.splice(existingIdx, 1);
            saveState();
            renderLibraryPage();
            showToast(`Dihapus dari "${pl.name}"`);
          }
          pendingAddTrack = null;
          addToPlDialog.close();
        });
        addToPlList.appendChild(btn);
      });
    }
    if (!addToPlDialog.open) addToPlDialog.showModal();
  }

  // ========================================================================
  // 8. LOCAL / PC MUSIC PAGE
  // ========================================================================

  function getFilteredLocalTracks() {
    if (localFilter === "pc") return pcTracks;
    if (localFilter === "uploaded") return uploadedTracks;
    return [...uploadedTracks, ...pcTracks];
  }

  function renderLocalPage() {
    localFilterBtns.forEach((b) => {
      const active = b.dataset.localFilter === localFilter;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
    });

    const list = getFilteredLocalTracks();
    localTracksList.innerHTML = "";

    if (list.length === 0) {
      localTracksList.innerHTML = `
        <li class="empty-state-box">
          Folder <strong>music/</strong> di PC masih kosong.<br>
          Taruh file <strong>.mp3, .m4a, .wav, .flac</strong> kamu ke <code class="inline-code">c:\\Users\\alexr\\Documents\\web\\music\\</code> lalu klik tombol <strong>+</strong> → <strong>Refresh PC music/ folder</strong>, atau pilih lagu langsung dari HP.
        </li>
      `;
      return;
    }

    const frag = document.createDocumentFragment();
    list.forEach((t) => frag.appendChild(createSongRow(t, list)));
    localTracksList.appendChild(frag);
  }

  // ========================================================================
  // 9. QUEUE & LIVE SYNCED LYRICS (LRCLIB)
  // ========================================================================

  function renderQueues() {
    const queue = engine.savedQueue || [];
    paneQueueCount.textContent = `${queue.length} track${queue.length === 1 ? "" : "s"} in queue`;

    [desktopQueueList, fpQueueList].forEach((ul) => {
      if (!ul) return;
      ul.innerHTML = "";
      if (queue.length === 0) {
        ul.innerHTML = `<li class="empty-state-box">Queue is empty. Tap <strong>+</strong> on any song to queue it next.</li>`;
        return;
      }
      const frag = document.createDocumentFragment();
      queue.forEach((t) => frag.appendChild(createSongRow(t, queue, { queueMode: true })));
      ul.appendChild(frag);
    });
  }

  async function ensureLyricsLoaded(track) {
    if (!track || track.id === activeLyricsTrackId) return;
    activeLyricsTrackId = track.id;
    activeLyricIdx = -1;

    if (lyricsCache.has(track.id)) {
      activeLyrics = lyricsCache.get(track.id);
      renderLyricsContainers();
      return;
    }

    activeLyrics = { found: false, isSynced: false, source: "LRCLIB", lines: [], loading: true };
    renderLyricsContainers();

    try {
      const params = new URLSearchParams({
        title: track.title || "",
        artist: track.artist || "",
        duration: String(track.duration || 0),
      });
      const res = await fetch(`/api/lyrics?${params.toString()}`);
      const data = await res.json();
      if (activeLyricsTrackId !== track.id) return;
      activeLyrics = data || { found: false, isSynced: false, source: "LRCLIB", lines: [] };
      lyricsCache.set(track.id, activeLyrics);
      renderLyricsContainers();
    } catch {
      if (activeLyricsTrackId !== track.id) return;
      activeLyrics = { found: false, isSynced: false, source: "LRCLIB", lines: [] };
      renderLyricsContainers();
    }
  }

  function renderLyricsContainers() {
    const srcLabel = activeLyrics.isSynced ? `${activeLyrics.source || "LRCLIB"} · Synced` : (activeLyrics.source || "LRCLIB");
    [paneLyricsSource, fpLyricsSource, fpDesktopLyricsSrc].forEach((el) => {
      if (el) el.textContent = srcLabel;
    });

    [paneLyricsList, fpLyricsList].forEach((box) => {
      if (!box) return;
      box.innerHTML = "";
      if (activeLyrics.loading) {
        box.innerHTML = `<p class="lyrics-empty">Finding synced lyrics...</p>`;
        return;
      }
      if (!activeLyrics.found || !activeLyrics.lines?.length) {
        box.innerHTML = `<p class="lyrics-empty">No synced lyrics found for this track yet.</p>`;
        return;
      }

      const frag = document.createDocumentFragment();
      activeLyrics.lines.forEach((line, idx) => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "lyric-line-btn";
        btn.dataset.lyricIdx = String(idx);
        btn.textContent = line.text;
        if (activeLyrics.isSynced && line.time >= 0) {
          btn.addEventListener("click", () => {
            const info = engine.getTimeInfo();
            if (info.duration > 0) {
              engine.seek(line.time / info.duration);
              if (!engine.isPlaying) engine.play();
              syncPlaybackUI();
            }
          });
        }
        frag.appendChild(btn);
      });
      box.appendChild(frag);
    });

    updateActiveLyricLine(engine.getTimeInfo().current, true);
  }

  function updateActiveLyricLine(currentSec, force = false) {
    if (!activeLyrics.found || !activeLyrics.isSynced || !activeLyrics.lines?.length) {
      if (fpLyricTeaser) fpLyricTeaser.hidden = true;
      return;
    }

    let idx = -1;
    for (let i = 0; i < activeLyrics.lines.length; i++) {
      if (activeLyrics.lines[i].time <= currentSec + 0.15) idx = i;
      else break;
    }

    if (idx === activeLyricIdx && !force) return;
    activeLyricIdx = idx;

    if (fpLyricTeaser && fpLyricTeaserText) {
      const activeText = idx >= 0 ? activeLyrics.lines[idx]?.text : activeLyrics.lines[0]?.text;
      fpLyricTeaser.hidden = !activeText;
      if (activeText) fpLyricTeaserText.textContent = activeText;
    }

    [paneLyricsList, fpLyricsList].forEach((box) => {
      if (!box) return;
      const items = box.querySelectorAll(".lyric-line-btn");
      items.forEach((el, i) => {
        const dist = idx === -1 ? i : Math.abs(i - idx);
        el.classList.toggle("is-active", i === idx);
        el.classList.toggle("is-past", idx !== -1 && i < idx);
        el.classList.toggle("is-near", dist === 1 || dist === 2);
        el.classList.toggle("is-far", dist >= 3);
      });

      if (idx >= 0 && items[idx]) {
        const isVisible =
          (box === paneLyricsList && sidePaneMode === "lyrics") ||
          (box === fpLyricsList && fullPlayerOpen && (window.innerWidth > 768 ? fpDesktopPanel === "lyrics" : fpPhoneView === "lyrics"));
        if (isVisible) {
          items[idx].scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
    });
  }

  // ========================================================================
  // 10. UNIFIED PLAYBACK UI SYNC
  // ========================================================================

  function syncPlaybackUI() {
    const track = engine.currentTrack;
    if (!track) return;
    const playing = engine.isPlaying;
    const buffering = engine.isBuffering;
    const cover = getTrackArt(track);

    setAmbientPaletteFromTrack(track);
    if (sidePaneMode === "lyrics" || fullPlayerOpen) {
      ensureLyricsLoaded(track);
    }

    // Desktop Floating Pill
    pillArtwork.src = cover;
    pillTitle.textContent = track.title;
    pillArtist.textContent = track.artist;
    pillArtWrap.classList.toggle("is-buffering", buffering);
    pillPlayIcon.toggleAttribute("hidden", playing);
    pillPauseIcon.toggleAttribute("hidden", !playing);
    pillShuffleBtn.classList.toggle("is-active", engine.shuffle);
    pillShuffleBtn.setAttribute("aria-pressed", String(engine.shuffle));
    pillRepeatBtn.classList.toggle("is-active", engine.repeatMode !== "off");
    pillRepeatBtn.setAttribute("aria-pressed", String(engine.repeatMode !== "off"));
    pillRepeatOne.toggleAttribute("hidden", engine.repeatMode !== "one");
    pillVolOn.toggleAttribute("hidden", engine.muted);
    pillVolOff.toggleAttribute("hidden", !engine.muted);

    // Mobile Floating Mini-Player
    phoneMiniArt.src = cover;
    phoneMiniTitle.textContent = track.title;
    phoneMiniArtist.textContent = track.artist;
    phoneMiniArtWrap.classList.toggle("is-buffering", buffering);
    phoneMiniPlayIcon.toggleAttribute("hidden", playing);
    phoneMiniPauseIcon.toggleAttribute("hidden", !playing);

    // Full-Screen Player
    fullPlayer.classList.toggle("is-playing", playing);
    fpCoverImg.src = cover;
    fpCompactArt.src = cover;
    fpSongTitle.textContent = track.title;
    fpSongArtist.textContent = track.artist;
    fpCompactTitle.textContent = track.title;
    fpCompactArtist.textContent = track.artist;
    fpPlayIcon.toggleAttribute("hidden", playing);
    fpPauseIcon.toggleAttribute("hidden", !playing);
    fpShuffleBtn.classList.toggle("is-active", engine.shuffle);
    fpShuffleBtn.setAttribute("aria-pressed", String(engine.shuffle));
    fpRepeatBtn.classList.toggle("is-active", engine.repeatMode !== "off");
    fpRepeatBtn.setAttribute("aria-pressed", String(engine.repeatMode !== "off"));
    fpRepeatOne.toggleAttribute("hidden", engine.repeatMode !== "one");

    const liked = isLiked(track.id);
    fpLikeBtn.setAttribute("aria-pressed", String(liked));
    fpLikeBtn.querySelector(".heart-outline")?.toggleAttribute("hidden", liked);
    fpLikeBtn.querySelector(".heart-filled")?.toggleAttribute("hidden", !liked);

    const isYt = track.type === "youtube";
    fpVideoToggle.hidden = !isYt;
    if (!isYt) fpVideoActive = false;
    fpYtVideoWrap.hidden = !(isYt && fpVideoActive);
    fpVideoToggle.classList.toggle("is-active", isYt && fpVideoActive);

    // Home Hero play button label
    if (heroPlayLabel) {
      heroPlayLabel.textContent = playing ? "Pause" : "Play Featured";
    }

    // Highlight active rows across visible pages
    document.querySelectorAll(".song-row, .media-card").forEach((el) => {
      const titleEl = el.querySelector(".song-row-title, .media-card-title");
      const active = titleEl && titleEl.textContent === track.title;
      el.classList.toggle("is-active", Boolean(active));
      el.classList.toggle("is-playing-card", Boolean(active));
    });

    pushDiscordPlayback(false);
    pushAndroidMediaState(false);
    updateDiscordPreviewCard();
  }

  // ========================================================================
  // 11. SLEEP TIMER & PREFERENCES
  // ========================================================================

  function applyPreferences() {
    document.body.classList.toggle("is-ambient-off", !userState.prefs.ambient);
    document.body.classList.toggle("has-lyrics-blur", Boolean(userState.prefs.lyricsBlur));
    document.documentElement.style.setProperty("--lyrics-scale", String((userState.prefs.lyricsScale || 100) / 100));

    settingProfileName.value = userState.profileName;
    settingAmbientToggle.checked = Boolean(userState.prefs.ambient);
    settingLyricsBlur.checked = Boolean(userState.prefs.lyricsBlur);
    settingLyricsSize.value = String(userState.prefs.lyricsScale || 100);
    lyricsSizeVal.textContent = `${userState.prefs.lyricsScale || 100}%`;
    updateSliderProgress(settingLyricsSize);
    setRailCollapsed(Boolean(userState.prefs.railCollapsed));
    heroGreetingTitle.textContent = getTimeGreeting();
    railProfileInitial.textContent = (userState.profileName[0] || "M").toUpperCase();
  }

  function setSleepTimer(minutes) {
    window.clearInterval(sleepInterval);
    sleepInterval = null;
    sleepTimerChips.forEach((b) => b.classList.toggle("is-active", Number(b.dataset.sleep) === minutes));

    if (!minutes || minutes <= 0) {
      sleepEndMs = 0;
      sleepTimerStatus.textContent = "Off";
      return;
    }

    sleepEndMs = Date.now() + minutes * 60 * 1000;
    const tick = () => {
      const leftMs = sleepEndMs - Date.now();
      if (leftMs <= 0) {
        window.clearInterval(sleepInterval);
        sleepInterval = null;
        sleepEndMs = 0;
        engine.pause();
        syncPlaybackUI();
        sleepTimerStatus.textContent = "Off";
        sleepTimerChips.forEach((b) => b.classList.toggle("is-active", Number(b.dataset.sleep) === 0));
        showToast("Sleep timer paused playback");
        return;
      }
      const leftSec = Math.ceil(leftMs / 1000);
      sleepTimerStatus.textContent = `Pauses in ${formatTime(leftSec)}`;
    };
    tick();
    sleepInterval = window.setInterval(tick, 1000);
    showToast(`Sleep timer set for ${minutes} min`);
  }

  // ========================================================================
  // 12. PWA SERVICE WORKER & INSTALL HANDLER
  // ========================================================================

  function initPwaSupport() {
    const isStandalone =
      window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true;

    if (isStandalone) {
      installStatusBadge.textContent = "Installed";
      pwaInstallBtn.hidden = true;
      heroInstallBtn.hidden = true;
    }

    if ("serviceWorker" in navigator) {
      window.addEventListener("load", () => {
        navigator.serviceWorker
          .register("/sw.js", { updateViaCache: "none" })
          .then((reg) => {
            reg.update().catch(() => {});
            document.addEventListener("visibilitychange", () => {
              if (document.visibilityState === "visible") reg.update().catch(() => {});
            });
          })
          .catch(() => {});
      });
    }

    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (!isStandalone) {
        pwaInstallBtn.hidden = false;
        heroInstallBtn.hidden = false;
        installStatusBadge.textContent = "1-Tap Install Ready";
      }
    });

    window.addEventListener("appinstalled", () => {
      deferredInstallPrompt = null;
      pwaInstallBtn.hidden = true;
      heroInstallBtn.hidden = true;
      installStatusBadge.textContent = "Installed";
      showToast("Mosa Music installed on your home screen!");
    });

    const triggerInstall = async () => {
      if (!deferredInstallPrompt) {
        switchTab("settings");
        showToast("Use Share → Add to Home Screen (iOS) or ⋮ → Install App (Android)");
        return;
      }
      deferredInstallPrompt.prompt();
      try {
        await deferredInstallPrompt.userChoice;
      } catch {}
      deferredInstallPrompt = null;
      pwaInstallBtn.hidden = true;
      heroInstallBtn.hidden = true;
    };

    pwaInstallBtn.addEventListener("click", triggerInstall);
    heroInstallBtn.addEventListener("click", triggerInstall);
  }

  // ========================================================================
  // 13. EVENT LISTENERS
  // ========================================================================

  cornerLogoBtn.addEventListener("click", () => switchTab("home"));
  railToggleBtn.addEventListener("click", () => setRailCollapsed(!userState.prefs.railCollapsed));
  railTabBtns.forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  phoneTabBtns.forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  railSettingsBtn.addEventListener("click", () => switchTab("settings"));
  railProfileBtn.addEventListener("click", () => switchTab("settings"));
  railLikedBtn.addEventListener("click", () => {
    activePlaylistId = null;
    libraryFilter = "liked";
    switchTab("library");
  });

  // Top Pill Controls
  pillOpenFullBtn.addEventListener("click", () => openFullPlayer("cover"));
  pillPlayBtn.addEventListener("click", () => {
    const starterList = indoTracks.length > 0 ? indoTracks : globalTracks;
    if (!engine.isPlaying && engine.currentTrack?.type === "synth" && starterList.length > 0) {
      engine.playTrackFromList(starterList[0], starterList, true);
      recordHistory(starterList[0]);
    } else {
      engine.togglePlay();
    }
    syncPlaybackUI();
  });
  pillPrevBtn.addEventListener("click", () => {
    engine.stepTrack(-1);
    recordHistory(engine.currentTrack);
    syncPlaybackUI();
  });
  pillNextBtn.addEventListener("click", () => {
    engine.stepTrack(1);
    recordHistory(engine.currentTrack);
    syncPlaybackUI();
  });
  pillShuffleBtn.addEventListener("click", () => {
    engine.toggleShuffle();
    syncPlaybackUI();
  });
  pillRepeatBtn.addEventListener("click", () => {
    engine.cycleRepeatMode();
    syncPlaybackUI();
  });
  pillQueueBtn.addEventListener("click", () => setSidePane("queue"));
  pillLyricsBtn.addEventListener("click", () => setSidePane("lyrics"));

  pillVolBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    pillVolPopover.hidden = !pillVolPopover.hidden;
  });
  desktopVolSlider.addEventListener("input", () => {
    engine.setVolume(Number(desktopVolSlider.value) / 100);
    updateSliderProgress(desktopVolSlider);
    syncPlaybackUI();
  });
  document.addEventListener("click", (e) => {
    if (!pillVolPopover.hidden && !e.target.closest(".pill-vol-anchor")) {
      pillVolPopover.hidden = true;
    }
    if (!localActionMenu.hidden && !e.target.closest(".local-plus-anchor")) {
      localActionMenu.hidden = true;
      localPlusBtn.setAttribute("aria-expanded", "false");
    }
  });

  // Pill bottom-edge progress bar click-to-seek
  pillSeekHit.addEventListener("click", (e) => {
    const rect = pillSeekHit.getBoundingClientRect();
    const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
    engine.seek(ratio);
    window.setTimeout(() => {
      pushDiscordPlayback(true);
      pushAndroidMediaState(true);
    }, 200);
  });

  // Desktop Side Pane
  paneCloseBtn.addEventListener("click", () => setSidePane(sidePaneMode));
  paneTabBtns.forEach((b) =>
    b.addEventListener("click", () => {
      sidePaneMode = null;
      setSidePane(b.dataset.paneTab);
    })
  );
  paneQueueClear.addEventListener("click", () => {
    engine.savedQueue.length = 0;
    renderQueues();
    showToast("Cleared Up Next queue");
  });

  // Mobile Mini-Player
  phoneMiniOpenBtn.addEventListener("click", () => openFullPlayer("cover"));
  phoneMiniPlayBtn.addEventListener("click", () => {
    const starterList = indoTracks.length > 0 ? indoTracks : globalTracks;
    if (!engine.isPlaying && engine.currentTrack?.type === "synth" && starterList.length > 0) {
      engine.playTrackFromList(starterList[0], starterList, true);
      recordHistory(starterList[0]);
    } else {
      engine.togglePlay();
    }
    syncPlaybackUI();
  });
  phoneMiniNextBtn.addEventListener("click", () => {
    engine.stepTrack(1);
    recordHistory(engine.currentTrack);
    syncPlaybackUI();
  });

  // Full-Screen Player Controls
  fpCloseBtn.addEventListener("click", closeFullPlayer);
  fpLikeBtn.addEventListener("click", () => toggleLike(engine.currentTrack));
  fpLyricTeaser.addEventListener("click", () => setFpPhoneView("lyrics"));
  fpPlayBtn.addEventListener("click", () => {
    engine.togglePlay();
    syncPlaybackUI();
  });
  fpPrevBtn.addEventListener("click", () => {
    engine.stepTrack(-1);
    recordHistory(engine.currentTrack);
    syncPlaybackUI();
  });
  fpNextBtn.addEventListener("click", () => {
    engine.stepTrack(1);
    recordHistory(engine.currentTrack);
    syncPlaybackUI();
  });
  fpShuffleBtn.addEventListener("click", () => {
    engine.toggleShuffle();
    syncPlaybackUI();
  });
  fpRepeatBtn.addEventListener("click", () => {
    engine.cycleRepeatMode();
    syncPlaybackUI();
  });
  fpLyricsToggle.addEventListener("click", () => {
    if (window.innerWidth <= 768) {
      setFpPhoneView(fpPhoneView === "lyrics" ? "cover" : "lyrics");
    } else {
      setFpDesktopPanel("lyrics");
    }
  });
  fpQueueToggle.addEventListener("click", () => {
    if (window.innerWidth <= 768) {
      setFpPhoneView(fpPhoneView === "queue" ? "cover" : "queue");
    } else {
      setFpDesktopPanel("queue");
    }
  });
  fpAddPlBtn.addEventListener("click", () => openAddToPlaylistDialog(engine.currentTrack));
  fpVideoToggle.addEventListener("click", () => {
    fpVideoActive = !fpVideoActive;
    engine.setAndroidVideoMode?.(fpVideoActive);
    syncPlaybackUI();
  });

  [fpSongArtist, fpCompactArtist].filter(Boolean).forEach((el) => {
    el.style.cursor = "pointer";
    el.title = "Buka halaman artis & album";
    el.addEventListener("click", () => {
      const tr = engine.currentTrack;
      if (!tr || tr.type !== "youtube" || !tr.artist) return;
      const primary = String(tr.artist).split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0].trim();
      if (!primary || /youtube music|mosa ensemble/i.test(primary)) return;
      closeFullPlayer();
      openArtistDetail({ id: tr.artistId || "", name: primary, artwork: tr.artwork || "" });
    });
  });

  homeFilterBtns.forEach((b) =>
    b.addEventListener("click", () => applyHomeFilter(b.dataset.homeFilter))
  );

  document.querySelectorAll(".shelf-nav-btn[data-shelf-scroll]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = document.getElementById(btn.dataset.shelfScroll);
      if (!target) return;
      const dir = Number(btn.dataset.dir) || 1;
      const step = Math.max(360, Math.round(target.clientWidth * 0.78));
      target.scrollBy({ left: dir * step });
    });
  });

  if (detailBackBtn) {
    detailBackBtn.addEventListener("click", () => navigateDetailBack());
  }
  fpPanelTabs.forEach((b) => b.addEventListener("click", () => setFpDesktopPanel(b.dataset.fpPanel)));

  fpSeekSlider.addEventListener("pointerdown", () => {
    isSeekingFp = true;
  });
  fpSeekSlider.addEventListener("input", () => {
    updateSliderProgress(fpSeekSlider);
    const info = engine.getTimeInfo();
    const t = (Number(fpSeekSlider.value) / 1000) * info.duration;
    fpTimeCur.textContent = formatTime(t);
    fpTimeRem.textContent = `-${formatTime(Math.max(0, info.duration - t))}`;
  });
  fpSeekSlider.addEventListener("change", () => {
    engine.seek(Number(fpSeekSlider.value) / 1000);
    isSeekingFp = false;
    window.setTimeout(() => {
      pushDiscordPlayback(true);
      pushAndroidMediaState(true);
    }, 200);
  });

  // Home Hero & Shelves
  heroPrevBtn.addEventListener("click", () => setHeroSlide(heroIndex - 1));
  heroNextBtn.addEventListener("click", () => setHeroSlide(heroIndex + 1));
  heroDots.forEach((d) => d.addEventListener("click", () => setHeroSlide(Number(d.dataset.heroDot))));
  heroGachaJumpBtn.addEventListener("click", () => setHeroSlide(1));
  heroOpenLocalBtn.addEventListener("click", () => switchTab("local"));
  heroOpenSearchBtn.addEventListener("click", () => switchTab("search"));

  heroPlayBtn.addEventListener("click", () => {
    if (engine.isPlaying) {
      engine.pause();
    } else {
      const list = indoTracks.length > 0 ? indoTracks : globalTracks.length > 0 ? globalTracks : engine.savedQueue;
      if (list.length > 0 && engine.currentTrack?.type === "synth") {
        engine.playTrackFromList(list[0], list, true);
        recordHistory(list[0]);
      } else {
        engine.play();
      }
    }
    syncPlaybackUI();
  });

  gachaRollBtn.addEventListener("click", rollSongGacha);
  gachaPlayWinnerBtn.addEventListener("click", () => {
    if (gachaWinner) {
      engine.playTrackFromList(gachaWinner, getGachaPool(), true);
      syncPlaybackUI();
    }
  });

  quickPlayAllBtn.addEventListener("click", () => {
    const quickList = [...pcTracks.slice(0, 2), ...indoTracks.slice(0, 4), ...globalTracks.slice(0, 4)].slice(0, 8);
    const list = quickList.length > 0 ? quickList : engine.savedQueue;
    if (list.length > 0) {
      engine.playTrackFromList(list[0], list, true);
      recordHistory(list[0]);
      syncPlaybackUI();
    }
  });

  document.querySelectorAll("[data-explore-query]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const query = btn.dataset.exploreQuery;
      const title = btn.closest(".shelf-block")?.querySelector(".shelf-title")?.textContent || "Explore";
      switchTab("search");
      setSearchFilter("all", true);
      searchInput.value = query;
      runSearch(query, title);
    });
  });

  document.querySelectorAll("[data-jump-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.jumpTab));
  });

  // Search Page
  searchFilterBtns.forEach((b) => b.addEventListener("click", () => setSearchFilter(b.dataset.searchFilter)));
  searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    runSearch(searchInput.value);
  });
  searchInput.addEventListener("input", () => {
    searchClearBtn.hidden = searchInput.value.trim().length === 0;
    window.clearTimeout(searchDebounce);
    searchDebounce = window.setTimeout(() => runSearch(searchInput.value), 320);
  });
  searchClearBtn.addEventListener("click", () => {
    searchInput.value = "";
    searchClearBtn.hidden = true;
    runSearch("");
    searchInput.focus();
  });
  searchBackMoodsBtn.addEventListener("click", () => {
    searchInput.value = "";
    searchClearBtn.hidden = true;
    moodBrowseWrap.hidden = false;
    searchResultsWrap.hidden = true;
    searchBackMoodsBtn.hidden = true;
  });

  // Library & Playlist Dialogs
  libFilterBtns.forEach((b) =>
    b.addEventListener("click", () => {
      activePlaylistId = null;
      libraryFilter = b.dataset.libFilter;
      renderLibraryPage();
    })
  );
  libBackAllBtn.addEventListener("click", () => {
    activePlaylistId = null;
    renderLibraryPage();
  });

  function compactTrackForStorage(t) {
    if (!t) return null;
    return {
      id: t.id,
      videoId: t.videoId || "",
      title: t.title || "Unknown",
      artist: t.artist || "Music",
      album: t.album || "",
      mood: t.mood || "Song",
      artwork: t.artwork || "",
      duration: Number(t.duration) || 0,
      durationText: t.durationText || "",
      url: t.url || "",
      type: t.type || "youtube",
      source: t.source || "youtube",
      catalog: t.catalog || "",
    };
  }

  function resizeImageFileToCoverDataUrl(file, size = 360) {
    return new Promise((resolve, reject) => {
      if (!file || !String(file.type || "").startsWith("image/")) {
        reject(new Error("Pilih file gambar (JPG, PNG, atau WebP)."));
        return;
      }
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Gagal membaca file gambar."));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Format gambar tidak didukung."));
        img.onload = () => {
          try {
            const canvas = document.createElement("canvas");
            canvas.width = size;
            canvas.height = size;
            const ctx = canvas.getContext("2d");
            const minSide = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
            const sx = Math.max(0, ((img.naturalWidth || img.width) - minSide) / 2);
            const sy = Math.max(0, ((img.naturalHeight || img.height) - minSide) / 2);
            ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
            let dataUrl = canvas.toDataURL("image/jpeg", 0.82);
            if (dataUrl.length > 90000) {
              dataUrl = canvas.toDataURL("image/jpeg", 0.68);
            }
            resolve(dataUrl);
          } catch {
            reject(new Error("Gagal memproses gambar sampul."));
          }
        };
        img.src = String(reader.result || "");
      };
      reader.readAsDataURL(file);
    });
  }

  function renderPlaylistCoverPreview() {
    if (!playlistCoverPreview) return;
    playlistCoverPreview.style.background = selectedPlaylistColor || PLAYLIST_GRADIENTS[0];
    if (selectedPlaylistCover) {
      playlistCoverPreview.innerHTML = `<img src="${escapeHtml(selectedPlaylistCover)}" alt="Preview sampul">`;
      if (playlistCoverClearBtn) playlistCoverClearBtn.hidden = false;
    } else {
      const initial = (playlistNameInput?.value.trim()[0] || "M").toUpperCase();
      playlistCoverPreview.textContent = initial;
      if (playlistCoverClearBtn) playlistCoverClearBtn.hidden = true;
    }
  }

  function renderPlaylistColorPicker() {
    if (!playlistColorPicker) return;
    playlistColorPicker.innerHTML = "";
    PLAYLIST_GRADIENTS.forEach((grad, idx) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "pl-color-swatch";
      if (grad === selectedPlaylistColor) btn.classList.add("is-selected");
      btn.style.background = grad;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", String(grad === selectedPlaylistColor));
      btn.setAttribute("aria-label", `Warna cover ${idx + 1}`);
      btn.addEventListener("click", () => {
        selectedPlaylistColor = grad;
        renderPlaylistColorPicker();
        renderPlaylistCoverPreview();
      });
      playlistColorPicker.appendChild(btn);
    });
  }

  function openNewPlaylistModal(trackToAdd = null) {
    editingPlaylistId = null;
    pendingAddTrack = trackToAdd || null;
    selectedPlaylistColor = PLAYLIST_GRADIENTS[userState.playlists.length % PLAYLIST_GRADIENTS.length];
    selectedPlaylistCover = "";
    if (playlistDialogTitle) playlistDialogTitle.textContent = "Buat Playlist Baru";
    if (playlistDialogSub) {
      playlistDialogSub.textContent = pendingAddTrack
        ? `Playlist baru akan langsung berisi "${pendingAddTrack.title}".`
        : "Beri nama playlist dan pilih foto sampul atau warna cover-nya.";
    }
    if (playlistDialogSubmit) playlistDialogSubmit.textContent = "Buat Playlist";
    if (playlistDialogError) {
      playlistDialogError.hidden = true;
      playlistDialogError.textContent = "";
    }
    playlistNameInput.value = "";
    if (playlistCoverFileInput) playlistCoverFileInput.value = "";
    renderPlaylistColorPicker();
    renderPlaylistCoverPreview();
    if (!playlistDialog.open) playlistDialog.showModal();
    window.setTimeout(() => playlistNameInput.focus(), 40);
  }

  function openRenamePlaylistModal(pl) {
    if (!pl) return;
    editingPlaylistId = pl.id;
    selectedPlaylistColor = pl.color || PLAYLIST_GRADIENTS[0];
    selectedPlaylistCover = pl.cover || "";
    if (playlistDialogTitle) playlistDialogTitle.textContent = "Edit Playlist & Sampul";
    if (playlistDialogSub) playlistDialogSub.textContent = "Ganti nama, foto sampul, atau warna cover playlist kamu.";
    if (playlistDialogSubmit) playlistDialogSubmit.textContent = "Simpan";
    if (playlistDialogError) {
      playlistDialogError.hidden = true;
      playlistDialogError.textContent = "";
    }
    playlistNameInput.value = pl.name || "";
    if (playlistCoverFileInput) playlistCoverFileInput.value = "";
    renderPlaylistColorPicker();
    renderPlaylistCoverPreview();
    if (!playlistDialog.open) playlistDialog.showModal();
    window.setTimeout(() => {
      playlistNameInput.focus();
      playlistNameInput.select();
    }, 40);
  }

  function renderPlaylistQuickAddRows(tracks, emptyMsg) {
    if (!plAddResultsList) return;
    plAddResultsList.innerHTML = "";
    const pl = userState.playlists.find((p) => p.id === activePlaylistId);
    if (!pl) return;
    if (!tracks || tracks.length === 0) {
      plAddResultsList.innerHTML = `<li class="empty-state-box">${escapeHtml(emptyMsg || "Tidak ada lagu ditemukan.")}</li>`;
      return;
    }
    const frag = document.createDocumentFragment();
    tracks.slice(0, 10).forEach((track) => {
      const exists = pl.tracks.some((t) => t.id === track.id);
      const li = document.createElement("li");
      li.className = "song-row";
      li.innerHTML = `
        <button type="button" class="song-row-main">
          <span class="song-row-art"><img src="${getTrackArt(track)}" alt="" loading="lazy"></span>
          <span class="song-row-meta">
            <span class="song-row-title-line"><span class="song-row-title">${escapeHtml(track.title)}</span></span>
            <span class="song-row-sub">${escapeHtml(track.artist)}</span>
          </span>
        </button>
        <button type="button" class="pl-add-toggle-btn ${exists ? "is-added" : ""}">${exists ? "✓ Ada" : "+ Tambah"}</button>
      `;
      li.querySelector(".song-row-main").addEventListener("click", () => {
        engine.playTrackFromList(track, tracks, true);
        recordHistory(track);
        syncPlaybackUI();
      });
      li.querySelector(".pl-add-toggle-btn").addEventListener("click", (e) => {
        e.stopPropagation();
        const targetPl = userState.playlists.find((p) => p.id === activePlaylistId);
        if (!targetPl) return;
        const idx = targetPl.tracks.findIndex((t) => t.id === track.id);
        if (idx === -1) {
          targetPl.tracks.unshift(compactTrackForStorage(track));
          saveState();
          renderLibraryPage();
          renderPlaylistQuickAddRows(plAddCurrentResults.length ? plAddCurrentResults : tracks);
          showToast(`Ditambahkan "${track.title}" ke "${targetPl.name}"`);
        } else {
          targetPl.tracks.splice(idx, 1);
          saveState();
          renderLibraryPage();
          renderPlaylistQuickAddRows(plAddCurrentResults.length ? plAddCurrentResults : tracks);
          showToast(`Dihapus "${track.title}" dari "${targetPl.name}"`);
        }
      });
      frag.appendChild(li);
    });
    plAddResultsList.appendChild(frag);
  }

  function renderPlaylistQuickAddSuggestions() {
    if (!plAddSearchInput) return;
    const q = plAddSearchInput.value.trim();
    if (q) {
      renderPlaylistQuickAddRows(plAddCurrentResults, `Tidak ada hasil untuk "${q}".`);
      return;
    }
    const pool = [...userState.likedTracks, ...indoTracks, ...globalTracks, ...pcTracks];
    const seen = new Set();
    const unique = [];
    for (const t of pool) {
      if (t && t.id && !seen.has(t.id)) {
        seen.add(t.id);
        unique.push(t);
      }
      if (unique.length >= 8) break;
    }
    plAddCurrentResults = unique;
    if (plAddStatusHint) {
      plAddStatusHint.textContent = "Ketik judul lagu/artis di YouTube Music, atau ketuk + Tambah dari rekomendasi:";
    }
    renderPlaylistQuickAddRows(unique, "Ketik judul lagu di kotak pencarian di atas untuk menambahkan ke playlist.");
  }

  async function runPlaylistQuickAddSearch(rawQ) {
    const q = String(rawQ || "").trim();
    if (plAddSearchClear) plAddSearchClear.hidden = q.length === 0;
    if (!q) {
      plAddCurrentResults = [];
      renderPlaylistQuickAddSuggestions();
      return;
    }
    if (plAddSearchAbort) plAddSearchAbort.abort();
    plAddSearchAbort = new AbortController();
    if (plAddStatusHint) plAddStatusHint.textContent = `Mencari "${q}" di YouTube Music...`;
    try {
      const res = await fetch(`/api/youtube-search?q=${encodeURIComponent(q)}&limit=10`, {
        signal: plAddSearchAbort.signal,
      });
      const data = await res.json();
      plAddCurrentResults = Array.isArray(data.results) ? data.results : [];
      if (plAddStatusHint) {
        plAddStatusHint.textContent = `Hasil YouTube Music untuk "${q}" (${plAddCurrentResults.length} lagu):`;
      }
      renderPlaylistQuickAddRows(plAddCurrentResults, `Tidak ada lagu ditemukan untuk "${q}".`);
    } catch (err) {
      if (err && err.name === "AbortError") return;
      if (plAddStatusHint) plAddStatusHint.textContent = "Gagal mencari lagu. Coba lagi sebentar.";
    }
  }

  if (plAddSearchInput) {
    plAddSearchInput.addEventListener("input", () => {
      if (plAddSearchClear) plAddSearchClear.hidden = plAddSearchInput.value.trim().length === 0;
      window.clearTimeout(plAddSearchDebounce);
      plAddSearchDebounce = window.setTimeout(() => runPlaylistQuickAddSearch(plAddSearchInput.value), 300);
    });
    plAddSearchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        window.clearTimeout(plAddSearchDebounce);
        runPlaylistQuickAddSearch(plAddSearchInput.value);
      }
    });
  }
  if (plAddSearchClear) {
    plAddSearchClear.addEventListener("click", () => {
      plAddSearchInput.value = "";
      plAddSearchClear.hidden = true;
      plAddCurrentResults = [];
      renderPlaylistQuickAddSuggestions();
      plAddSearchInput.focus();
    });
  }
  if (plAddPanelClose) {
    plAddPanelClose.addEventListener("click", () => {
      plAddPanelOpen = false;
      if (libAddSongsPanel) libAddSongsPanel.hidden = true;
    });
  }

  if (libPlCoverBtn && libPlQuickCoverInput) {
    libPlCoverBtn.addEventListener("click", () => libPlQuickCoverInput.click());
  }
  if (libPlQuickCoverInput) {
    libPlQuickCoverInput.addEventListener("change", async () => {
      const file = libPlQuickCoverInput.files?.[0];
      libPlQuickCoverInput.value = "";
      if (!file || !activePlaylistId) return;
      const pl = userState.playlists.find((p) => p.id === activePlaylistId);
      if (!pl) return;
      try {
        const dataUrl = await resizeImageFileToCoverDataUrl(file, 360);
        pl.cover = dataUrl;
        if (saveState()) {
          renderRailPlaylists();
          renderLibraryPage();
          renderHomeQuickAccess();
          showToast(`Sampul playlist "${pl.name}" diperbarui!`);
        } else {
          showToast("Penyimpanan penuh — hapus beberapa playlist lama dulu.");
        }
      } catch (err) {
        showToast(err?.message || "Gagal mengganti sampul playlist.");
      }
    });
  }

  if (playlistNameInput) {
    playlistNameInput.addEventListener("input", () => {
      if (!selectedPlaylistCover) renderPlaylistCoverPreview();
    });
  }
  [playlistCoverPreviewBtn, playlistCoverUploadBtn].filter(Boolean).forEach((btn) => {
    btn.addEventListener("click", () => playlistCoverFileInput?.click());
  });
  if (playlistCoverClearBtn) {
    playlistCoverClearBtn.addEventListener("click", () => {
      selectedPlaylistCover = "";
      if (playlistCoverFileInput) playlistCoverFileInput.value = "";
      renderPlaylistCoverPreview();
    });
  }
  if (playlistCoverFileInput) {
    playlistCoverFileInput.addEventListener("change", async () => {
      const file = playlistCoverFileInput.files?.[0];
      playlistCoverFileInput.value = "";
      if (!file) return;
      try {
        selectedPlaylistCover = await resizeImageFileToCoverDataUrl(file, 360);
        if (playlistDialogError) playlistDialogError.hidden = true;
        renderPlaylistCoverPreview();
      } catch (err) {
        if (playlistDialogError) {
          playlistDialogError.textContent = err?.message || "Gagal memuat foto sampul.";
          playlistDialogError.hidden = false;
        }
      }
    });
  }

  libNewPlaylistBtn.addEventListener("click", () => openNewPlaylistModal(null));
  railNewPlaylistBtn.addEventListener("click", () => openNewPlaylistModal(null));
  playlistDialogCancel.addEventListener("click", () => {
    editingPlaylistId = null;
    pendingAddTrack = null;
    playlistDialog.close();
  });
  playlistDialog.addEventListener("close", () => {
    playlistDialog.returnValue = "";
  });
  playlistDialogForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const name = playlistNameInput.value.trim();
    if (!name) {
      if (playlistDialogError) {
        playlistDialogError.textContent = "Nama playlist tidak boleh kosong.";
        playlistDialogError.hidden = false;
      }
      playlistNameInput.focus();
      return;
    }

    if (editingPlaylistId) {
      const existing = userState.playlists.find((p) => p.id === editingPlaylistId);
      if (existing) {
        existing.name = name;
        existing.color = selectedPlaylistColor;
        existing.cover = selectedPlaylistCover || "";
        saveState();
        renderRailPlaylists();
        renderLibraryPage();
        renderHomeQuickAccess();
        showToast(`Playlist "${name}" diperbarui!`);
      }
      editingPlaylistId = null;
      playlistDialog.close();
      return;
    }

    const pl = {
      id: `pl-${Date.now()}`,
      name,
      color: selectedPlaylistColor || PLAYLIST_GRADIENTS[userState.playlists.length % PLAYLIST_GRADIENTS.length],
      cover: selectedPlaylistCover || "",
      tracks: pendingAddTrack ? [compactTrackForStorage(pendingAddTrack)] : [],
    };
    userState.playlists.unshift(pl);
    saveState();

    // Immediately open the newly created playlist in Library so user can add songs right away!
    activePlaylistId = pl.id;
    libraryFilter = "playlists";
    plAddPanelOpen = pl.tracks.length === 0;
    if (plAddSearchInput) plAddSearchInput.value = "";
    plAddCurrentResults = [];

    renderRailPlaylists();
    switchTab("library");
    playlistDialog.close();
    showToast(pendingAddTrack ? `Playlist "${name}" dibuat dengan 1 lagu` : `Playlist "${name}" dibuat — silakan tambah lagu!`);
    pendingAddTrack = null;
  });

  addToPlNew.addEventListener("click", () => {
    const trackToAdd = pendingAddTrack;
    pendingAddTrack = null;
    addToPlDialog.close();
    openNewPlaylistModal(trackToAdd);
  });
  addToPlClose.addEventListener("click", () => {
    pendingAddTrack = null;
    addToPlDialog.close();
  });
  addToPlDialog.addEventListener("close", () => {
    if (!playlistDialog.open) pendingAddTrack = null;
  });

  // Spotify Playlist Import Modal & Flow
  let spotifyImportAbort = null;
  let spotifyImporting = false;
  let spotifyStopAndSave = false;

  function setSpotifyProgress(percent, text) {
    const clamped = Math.max(0, Math.min(100, Math.round(percent)));
    if (spotifyProgressFill) spotifyProgressFill.style.width = `${clamped}%`;
    if (spotifyProgressBar) spotifyProgressBar.setAttribute("aria-valuenow", String(clamped));
    if (spotifyProgressStatus && text) spotifyProgressStatus.textContent = text;
  }

  function resetSpotifyDialog() {
    spotifyImporting = false;
    spotifyStopAndSave = false;
    if (spotifyImportAbort) {
      spotifyImportAbort.abort();
      spotifyImportAbort = null;
    }
    if (spotifyImportDialog) spotifyImportDialog.setAttribute("closedby", "any");
    if (spotifyErrorMsg) {
      spotifyErrorMsg.hidden = true;
      spotifyErrorMsg.textContent = "";
    }
    if (spotifyProgressBox) spotifyProgressBox.hidden = true;
    if (spotifyDialogSaveNow) {
      spotifyDialogSaveNow.hidden = true;
      spotifyDialogSaveNow.textContent = "Simpan sekarang";
    }
    if (spotifyUrlInput) spotifyUrlInput.disabled = false;
    if (spotifyDialogSubmit) {
      spotifyDialogSubmit.disabled = false;
      spotifyDialogSubmit.textContent = "Import Playlist";
    }
    setSpotifyProgress(0, "Membaca daftar lagu Spotify...");
  }

  function openSpotifyImportModal() {
    if (!spotifyImportDialog) return;
    resetSpotifyDialog();
    spotifyUrlInput.value = "";
    spotifyImportDialog.showModal();
    window.setTimeout(() => spotifyUrlInput.focus(), 40);
  }

  if (libImportSpotifyBtn) {
    libImportSpotifyBtn.addEventListener("click", openSpotifyImportModal);
  }

  if (spotifyDialogCancel) {
    spotifyDialogCancel.addEventListener("click", () => {
      if (spotifyImportAbort) spotifyImportAbort.abort();
      resetSpotifyDialog();
      spotifyImportDialog.close();
    });
  }

  if (spotifyDialogSaveNow) {
    spotifyDialogSaveNow.addEventListener("click", () => {
      if (!spotifyImporting) return;
      spotifyStopAndSave = true;
      if (spotifyImportAbort) spotifyImportAbort.abort();
    });
  }

  if (spotifyImportDialog) {
    spotifyImportDialog.addEventListener("cancel", (e) => {
      if (spotifyImporting) {
        e.preventDefault();
        showToast("Sedang import Spotify — klik Cancel atau Simpan sekarang.");
      }
    });
    spotifyImportDialog.addEventListener("close", () => {
      spotifyImportDialog.returnValue = "";
      if (spotifyImporting) {
        if (spotifyImportAbort) spotifyImportAbort.abort();
        resetSpotifyDialog();
      }
    });
  }

  // Light-dismiss fallback for browsers without native <dialog closedby="any"> (e.g. Safari)
  if (!("closedBy" in HTMLDialogElement.prototype)) {
    const isOutsideDialog = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll("dialog.mochy-dialog").forEach((dlg) => {
      let pressedOutside = false;
      dlg.addEventListener("pointerdown", (e) => {
        pressedOutside = dlg.getAttribute("closedby") === "any" && isOutsideDialog(e, dlg);
      });
      dlg.addEventListener("pointerup", (e) => {
        if (pressedOutside && dlg.getAttribute("closedby") === "any" && isOutsideDialog(e, dlg)) {
          dlg.close();
        }
        pressedOutside = false;
      });
    });
  }

  if (spotifyImportForm) {
    spotifyImportForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (spotifyImporting) return;

      const rawUrl = (spotifyUrlInput.value || "").trim();
      if (!rawUrl) {
        spotifyErrorMsg.textContent = "Tempel link playlist, album, atau lagu Spotify terlebih dahulu.";
        spotifyErrorMsg.hidden = false;
        spotifyUrlInput.focus();
        return;
      }

      spotifyImporting = true;
      spotifyStopAndSave = false;
      spotifyImportAbort = new AbortController();
      const { signal } = spotifyImportAbort;

      spotifyImportDialog.setAttribute("closedby", "none");
      spotifyErrorMsg.hidden = true;
      spotifyErrorMsg.textContent = "";
      spotifyUrlInput.disabled = true;
      spotifyDialogSubmit.disabled = true;
      spotifyDialogSubmit.textContent = "Mengambil Spotify...";
      spotifyProgressBox.hidden = false;
      spotifyPreviewCover.src = "assets/icon-192.png";
      spotifyPreviewName.textContent = "Menghubungi Spotify...";
      spotifyPreviewMeta.textContent = "Mengambil metadata playlist";
      setSpotifyProgress(6, "Membaca daftar lagu dari Spotify...");

      try {
        const res = await fetch(`/api/spotify-playlist?url=${encodeURIComponent(rawUrl)}`, { signal });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || "Gagal membaca link Spotify.");
        }

        const sourceTracks = Array.isArray(data.tracks) ? data.tracks : [];
        if (sourceTracks.length === 0) {
          throw new Error("Playlist Spotify tidak memiliki lagu yang bisa diimpor.");
        }

        if (data.cover) spotifyPreviewCover.src = data.cover;
        spotifyPreviewName.textContent = data.name || "Spotify Playlist";
        spotifyPreviewMeta.textContent = `${data.creator || "Spotify"} · ${sourceTracks.length} lagu`;
        spotifyDialogSubmit.textContent = "Importing...";
        setSpotifyProgress(10, `Mencocokkan 0 / ${sourceTracks.length} lagu...`);

        const matchedByIndex = new Array(sourceTracks.length).fill(null);
        let processed = 0;
        let matchedCount = 0;
        let cursor = 0;
        const concurrency = 4;

        async function worker() {
          while (cursor < sourceTracks.length) {
            if (signal.aborted) break;
            const idx = cursor++;
            const spTrack = sourceTracks[idx];
            try {
              const params = new URLSearchParams({
                title: spTrack.title || "",
                artist: spTrack.artist || "",
                duration: String(spTrack.duration || 0),
              });
              const mRes = await fetch(`/api/match-track?${params.toString()}`, { signal });
              if (mRes.ok) {
                const mData = await mRes.json();
                if (mData && mData.found && mData.track) {
                  matchedByIndex[idx] = {
                    id: mData.track.id,
                    videoId: mData.track.videoId,
                    title: mData.track.title,
                    artist: mData.track.artist,
                    album: data.name || "Imported from Spotify",
                    mood: "Spotify",
                    artwork: mData.track.artwork,
                    duration: mData.track.duration,
                    durationText: mData.track.durationText || "",
                    type: "youtube",
                    source: "youtube",
                    importedFrom: "spotify",
                  };
                  matchedCount += 1;
                }
              }
            } catch (err) {
              if (err && err.name === "AbortError") break;
            }
            processed += 1;
            const pct = 10 + (processed / sourceTracks.length) * 90;
            setSpotifyProgress(
              pct,
              `Mencocokkan ${processed} / ${sourceTracks.length} · ${spTrack.title}`
            );
            if (matchedCount >= 1 && processed < sourceTracks.length && spotifyDialogSaveNow) {
              spotifyDialogSaveNow.hidden = false;
              spotifyDialogSaveNow.textContent = `Simpan (${matchedCount})`;
            }
          }
        }

        await Promise.all(
          Array.from({ length: Math.min(concurrency, sourceTracks.length) }, () => worker())
        );

        if (signal.aborted && !spotifyStopAndSave) {
          return;
        }

        const seenIds = new Set();
        const finalTracks = [];
        for (const t of matchedByIndex) {
          if (t && t.id && !seenIds.has(t.id)) {
            seenIds.add(t.id);
            finalTracks.push(t);
          }
        }

        if (finalTracks.length === 0) {
          throw new Error("Belum ada lagu yang berhasil dicocokkan. Coba link playlist Spotify lain.");
        }

        const pl = {
          id: `pl-sp-${Date.now()}`,
          name: (data.name || "Spotify Playlist").slice(0, 60),
          creator: data.creator || "Spotify",
          cover: data.cover || "",
          source: "spotify",
          sourceUrl: data.url || rawUrl,
          color: "linear-gradient(135deg, #1db954, #0f3d21)",
          tracks: finalTracks,
        };

        userState.playlists.unshift(pl);
        saveState();
        activePlaylistId = pl.id;
        libraryFilter = "playlists";
        renderRailPlaylists();
        renderLibraryPage();
        resetSpotifyDialog();
        spotifyImportDialog.close();
        showToast(`Imported "${pl.name}" (${finalTracks.length} lagu dari Spotify)`);
      } catch (err) {
        if (err && err.name === "AbortError" && !spotifyStopAndSave) {
          return;
        }
        const msg = err?.message || "Gagal mengimpor playlist Spotify.";
        resetSpotifyDialog();
        spotifyErrorMsg.textContent = msg;
        spotifyErrorMsg.hidden = false;
      }
    });
  }

  // Local / PC Music
  localPlusBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const nextOpen = localActionMenu.hidden;
    localActionMenu.hidden = !nextOpen;
    localPlusBtn.setAttribute("aria-expanded", String(nextOpen));
  });
  localActUpload.addEventListener("click", () => {
    localActionMenu.hidden = true;
    localPlusBtn.setAttribute("aria-expanded", "false");
    fileInput.click();
  });
  localActRescan.addEventListener("click", async () => {
    localActionMenu.hidden = true;
    localPlusBtn.setAttribute("aria-expanded", "false");
    await refreshPcLibrary();
    renderLocalPage();
    showToast(`Found ${pcTracks.length} track(s) in PC music/ folder`);
  });
  localFilterBtns.forEach((b) =>
    b.addEventListener("click", () => {
      localFilter = b.dataset.localFilter;
      renderLocalPage();
    })
  );
  localPlayAllBtn.addEventListener("click", () => {
    const list = getFilteredLocalTracks();
    if (list.length > 0) {
      engine.playTrackFromList(list[0], list, true);
      recordHistory(list[0]);
      syncPlaybackUI();
    } else {
      fileInput.click();
    }
  });
  localShuffleBtn.addEventListener("click", () => {
    const list = getFilteredLocalTracks();
    if (list.length > 0) {
      engine.shuffle = true;
      const pick = list[Math.floor(Math.random() * list.length)];
      engine.playTrackFromList(pick, list, true);
      recordHistory(pick);
      syncPlaybackUI();
    }
  });

  fileInput.addEventListener("change", (e) => {
    const added = engine.addLocalFiles(e.target.files || []);
    fileInput.value = "";
    if (added.length > 0) {
      uploadedTracks = [...added, ...uploadedTracks];
      engine.playTrackFromList(added[0], uploadedTracks, true);
      recordHistory(added[0]);
      renderLocalPage();
      renderQueues();
      syncPlaybackUI();
      showToast(`Added ${added.length} local audio file(s)`);
    }
  });

  // Settings
  settingProfileName.addEventListener("input", () => {
    userState.profileName = settingProfileName.value.trim() || "Mosa";
    heroGreetingTitle.textContent = getTimeGreeting();
    railProfileInitial.textContent = (userState.profileName[0] || "M").toUpperCase();
    saveState();
  });
  settingAmbientToggle.addEventListener("change", () => {
    userState.prefs.ambient = settingAmbientToggle.checked;
    document.body.classList.toggle("is-ambient-off", !userState.prefs.ambient);
    saveState();
  });
  settingLyricsBlur.addEventListener("change", () => {
    userState.prefs.lyricsBlur = settingLyricsBlur.checked;
    document.body.classList.toggle("has-lyrics-blur", userState.prefs.lyricsBlur);
    saveState();
  });
  settingLyricsSize.addEventListener("input", () => {
    const val = Number(settingLyricsSize.value) || 100;
    userState.prefs.lyricsScale = val;
    lyricsSizeVal.textContent = `${val}%`;
    document.documentElement.style.setProperty("--lyrics-scale", String(val / 100));
    updateSliderProgress(settingLyricsSize);
    saveState();
  });
  sleepTimerChips.forEach((b) => b.addEventListener("click", () => setSleepTimer(Number(b.dataset.sleep))));

  // Audio Engine Callbacks
  engine.onTrackEnded = () => {
    engine.stepTrack(1, true);
    recordHistory(engine.currentTrack);
    syncPlaybackUI();
  };
  engine.onTracksUpdated = () => {
    renderQueues();
    renderLocalPage();
  };
  engine.onStateChange = () => syncPlaybackUI();
  engine.onAudioError = (msg) => {
    showToast(msg);
    syncPlaybackUI();
  };

  // Global Keyboard Shortcuts
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && fullPlayerOpen) {
      closeFullPlayer();
      return;
    }
    const tag = document.activeElement?.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "BUTTON" || tag === "A") return;
    if (e.code === "Space") {
      e.preventDefault();
      engine.togglePlay();
      syncPlaybackUI();
    } else if (e.key === "/") {
      e.preventDefault();
      switchTab("search");
    }
  });

  // ========================================================================
  // 14. MAIN ANIMATION LOOP (Ambient Shader + Live Progress + Synced Lyrics)
  // ========================================================================

  let lastMeshFrameMs = 0;
  function tickLoop(nowMs) {
    // Smoothly interpolate the 16 ambient color-grid cells toward active artwork palette
    for (let i = 0; i < 16; i++) {
      const c = currentGrid[i];
      const tgt = targetGrid[i];
      c[0] += (tgt[0] - c[0]) * 0.035;
      c[1] += (tgt[1] - c[1]) * 0.035;
      c[2] += (tgt[2] - c[2]) * 0.035;
    }

    // Throttle ambient canvas redraw to ~24fps (buttery smooth with blur(22px) + ultra-low phone battery!)
    if (userState.prefs.ambient && nowMs - lastMeshFrameMs >= 42) {
      lastMeshFrameMs = nowMs;
      const tSec = nowMs / 1000;
      if (fullPlayerOpen) {
        renderAmbientCanvas(fpAmbientCanvas, tSec);
      } else {
        renderAmbientCanvas(ambientCanvas, tSec);
      }
    }

    // Update progress bars & synced lyrics
    const info = engine.getTimeInfo();
    const pct = `${(info.ratio * 100).toFixed(2)}%`;
    pillSeekFill.style.width = pct;
    pillSeekHit.setAttribute("aria-valuenow", String(Math.round(info.ratio * 100)));
    phoneMiniProgressFill.style.width = pct;

    if (!isSeekingFp) {
      fpSeekSlider.value = String(Math.round(info.ratio * 1000));
      updateSliderProgress(fpSeekSlider);
      fpTimeCur.textContent = formatTime(info.current);
      fpTimeRem.textContent = `-${formatTime(Math.max(0, info.duration - info.current))}`;
    }

    if (engine.isPlaying) {
      updateActiveLyricLine(info.current, false);
    }

    if (activeTab === "settings") {
      updateDiscordPreviewProgress(info);
    }

    window.requestAnimationFrame(tickLoop);
  }

  // ========================================================================
  // 12B. LIVE UPDATE NOTIFIER (Zero-downtime deploy detection via /api/version)
  // ========================================================================

  let initialBuildId = null;
  let pendingUpdateInfo = null;
  let dismissedBuildId = null;
  const supportsPopoverApi = Object.hasOwn(HTMLElement.prototype, "popover");

  function announceUpdate(text) {
    try {
      if (typeof document.ariaNotify === "function") {
        document.ariaNotify(text);
        return;
      }
    } catch {}
    if (liveStatusEl) liveStatusEl.textContent = text;
  }

  function showUpdateBanner(info) {
    if (!updateToast || !info) return;
    if (document.querySelector("dialog[open]")) return; // Avoid popping behind an active modal dialog

    const titleText = info.version ? `Update baru tersedia (v${info.version})` : "Update baru tersedia";
    const notesText = info.notes || "Perbaikan selesai — klik Update untuk memuat versi terbaru.";
    if (updateToastTitle) updateToastTitle.textContent = titleText;
    if (updateToastNotes) updateToastNotes.textContent = notesText;

    updateToast.hidden = false;
    if (supportsPopoverApi && typeof updateToast.showPopover === "function") {
      try {
        if (!updateToast.matches(":popover-open")) updateToast.showPopover();
      } catch {
        updateToast.classList.add("is-open");
      }
    } else {
      updateToast.classList.add("is-open");
    }
    announceUpdate(`${titleText}. ${notesText} Actions available.`);
  }

  function hideUpdateBanner() {
    if (!updateToast) return;
    if (supportsPopoverApi && typeof updateToast.hidePopover === "function") {
      try {
        if (updateToast.matches(":popover-open")) updateToast.hidePopover();
      } catch {}
    }
    updateToast.classList.remove("is-open");
    updateToast.hidden = true;
  }

  async function applyLiveUpdate() {
    if (updateApplyBtn) {
      updateApplyBtn.disabled = true;
      updateApplyBtn.textContent = "Updating...";
    }
    try {
      if ("caches" in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
      }
    } catch {}
    window.location.reload();
  }

  async function checkServerVersion(manual = false) {
    try {
      const res = await fetch(`/api/version?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || !data.buildId) return;

      if (!initialBuildId) {
        initialBuildId = data.buildId;
        if (settingsVersionLabel) {
          const apkVer = window.MosaAndroid?.getAppVersion?.() || "";
          const envTag = window.MOSA_DESKTOP?.isDesktop
            ? " · Desktop App"
            : window.MosaAndroid
              ? ` · Android APK${apkVer ? ` v${apkVer}` : " (Lama)"}`
              : /Android/i.test(navigator.userAgent || "")
                ? " · Android Browser/PWA"
                : "";
          settingsVersionLabel.textContent = `v${data.version || "1.0.11"}${envTag} (Terbaru)`;
        }
        if (manual) showToast("Mosa Music sudah di versi terbaru!");
        return;
      }

      if (data.buildId !== initialBuildId) {
        pendingUpdateInfo = data;
        if (settingsVersionLabel) {
          settingsVersionLabel.textContent = `Update v${data.version || ""} siap dipasang!`;
        }
        if (settingsCheckUpdateBtn) {
          settingsCheckUpdateBtn.textContent = "Update sekarang";
        }
        if (manual || dismissedBuildId !== data.buildId) {
          showUpdateBanner(data);
        }
      } else if (manual) {
        showToast("Mosa Music sudah di versi terbaru!");
      }
    } catch {
      if (manual) showToast("Tidak bisa memeriksa update saat ini.");
    }
  }

  function initLiveUpdateWatcher() {
    checkServerVersion(false);
    window.setInterval(() => {
      if (document.visibilityState === "visible") {
        checkServerVersion(false);
      }
    }, 45000);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        checkServerVersion(false);
      }
    });
    // If an update arrived while a dialog was open, surface it once the dialog closes
    document.querySelectorAll("dialog.mochy-dialog").forEach((dlg) => {
      dlg.addEventListener("close", () => {
        if (pendingUpdateInfo && dismissedBuildId !== pendingUpdateInfo.buildId) {
          window.setTimeout(() => showUpdateBanner(pendingUpdateInfo), 250);
        }
      });
    });

    if (updateApplyBtn) {
      updateApplyBtn.addEventListener("click", applyLiveUpdate);
    }
    if (updateDismissBtn) {
      updateDismissBtn.addEventListener("click", () => {
        if (pendingUpdateInfo?.buildId) dismissedBuildId = pendingUpdateInfo.buildId;
        hideUpdateBanner();
      });
    }
    if (settingsCheckUpdateBtn) {
      settingsCheckUpdateBtn.addEventListener("click", () => {
        if (pendingUpdateInfo && pendingUpdateInfo.buildId !== initialBuildId) {
          applyLiveUpdate();
        } else {
          checkServerVersion(true);
        }
      });
    }
  }

  // ========================================================================
  // 15. DISCORD RICH PRESENCE (SPOTIFY-STYLE LISTENING CARD) & DEEP LINKS
  // ========================================================================

  function formatMmSsPadded(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "00:00";
    const s = Math.floor(sec);
    const m = Math.floor(s / 60);
    return `${String(m).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  }

  function updateDiscordPreviewProgress(info) {
    if (!discordPvCur || !discordPvDur || !discordPvFill) return;
    discordPvCur.textContent = formatMmSsPadded(info.current);
    discordPvDur.textContent = formatMmSsPadded(info.duration);
    discordPvFill.style.width = `${Math.max(0, Math.min(100, info.ratio * 100)).toFixed(1)}%`;
  }

  function updateDiscordPreviewCard() {
    const track = engine.currentTrack;
    if (!track || !discordPvTitle) return;
    discordPvTitle.textContent = track.title || "Mosa Music";
    discordPvArtist.textContent = track.artist || "Mosa Music";
    if (discordPvArt) discordPvArt.src = getTrackArt(track);
    updateDiscordPreviewProgress(engine.getTimeInfo());
  }

  function pushDiscordPlayback(force = false) {
    const bridge = window.MOSA_DESKTOP?.discord;
    if (!bridge || typeof bridge.updatePlayback !== "function") return;
    const track = engine.currentTrack;
    if (!track) return;
    const info = engine.getTimeInfo();
    bridge.updatePlayback({
      id: track.id,
      videoId: track.videoId || "",
      title: track.title || "Mosa Music",
      artist: track.artist || "Mosa Music",
      album: track.album || "Mosa Music",
      artwork: track.artwork || "",
      isPlaying: Boolean(engine.isPlaying),
      current: info.current,
      duration: info.duration || track.duration || 0,
      force: Boolean(force),
    });
  }

  function renderDiscordStatus(st) {
    if (!discordStatusBadge || !st) return;
    discordStatusBadge.classList.remove("is-connected", "is-warn");
    if (st.state === "connected") {
      discordStatusBadge.classList.add("is-connected");
      const name = st.user?.global_name || st.user?.username || "Connected";
      discordStatusBadge.textContent = `Connected · ${name}`;
    } else if (st.state === "needs_client_id") {
      discordStatusBadge.classList.add("is-warn");
      discordStatusBadge.textContent = "Perlu App ID";
    } else if (st.state === "disabled") {
      discordStatusBadge.textContent = "Off";
    } else {
      discordStatusBadge.classList.add("is-warn");
      discordStatusBadge.textContent = "Waiting Discord";
    }
    if (discordStatusDesc && st.message) {
      discordStatusDesc.textContent = st.message;
    }
    if (settingDiscordEnabled) settingDiscordEnabled.checked = Boolean(st.enabled);
    if (settingDiscordPaused) settingDiscordPaused.checked = Boolean(st.showWhenPaused);
    if (settingDiscordClientId && document.activeElement !== settingDiscordClientId) {
      settingDiscordClientId.value = st.clientId || "";
    }
    discordDisplayChips.forEach((b) => {
      b.classList.toggle("is-active", Number(b.dataset.discordDisplay) === Number(st.displayType || 0));
    });
  }

  function initDiscordPresence() {
    updateDiscordPreviewCard();
    const bridge = window.MOSA_DESKTOP?.discord;
    if (!bridge) {
      const isOldDesktop = Boolean(window.MOSA_DESKTOP?.isDesktop);
      if (discordStatusBadge) {
        discordStatusBadge.classList.add("is-warn");
        discordStatusBadge.textContent = isOldDesktop
          ? `Perlu EXE v1.0.5 (sekarang v${window.MOSA_DESKTOP?.appVersion || "1.0.3"})`
          : "Khusus Desktop EXE v1.0.5";
      }
      if (discordStatusDesc) {
        discordStatusDesc.textContent = isOldDesktop
          ? `Aplikasi Windows kamu masih v${window.MOSA_DESKTOP?.appVersion || "1.0.3"} (belum punya modul Discord RPC). Tutup aplikasi lalu install Mosa Music Desktop v1.0.5 di bawah ini — semua playlist tetap aman.`
          : "Discord Rich Presence berjalan melalui aplikasi Desktop Windows (v1.0.5+). Install Mosa Music Desktop untuk menampilkan Listening Card di Discord.";
      }
      if (discordUpgradeRow) discordUpgradeRow.hidden = false;
      if (settingDiscordEnabled) settingDiscordEnabled.disabled = true;
      if (settingDiscordPaused) settingDiscordPaused.disabled = true;
      if (settingDiscordClientId) {
        settingDiscordClientId.disabled = true;
        settingDiscordClientId.placeholder = "Install Mosa Music Desktop v1.0.5 dulu untuk mengisi ID...";
      }
      if (settingDiscordPaste) settingDiscordPaste.disabled = true;
      if (settingDiscordSave) settingDiscordSave.disabled = true;
      discordDisplayChips.forEach((b) => { b.disabled = true; });
      return;
    }

    if (discordUpgradeRow) discordUpgradeRow.hidden = true;
    bridge.getStatus().then(renderDiscordStatus).catch(() => {});
    bridge.onStatus(renderDiscordStatus);

    if (settingDiscordPaste && settingDiscordClientId) {
      settingDiscordPaste.addEventListener("click", async () => {
        try {
          const text = await navigator.clipboard.readText();
          const digits = String(text || "").replace(/\D/g, "").slice(0, 22);
          if (!digits) {
            showToast("Clipboard tidak berisi angka Application ID Discord.");
            return;
          }
          settingDiscordClientId.value = digits;
          settingDiscordClientId.focus();
          showToast("Application ID ditempel — klik Simpan untuk menyambungkan.");
        } catch {
          settingDiscordClientId.focus();
          showToast("Tekan Ctrl+V untuk menempel Application ID.");
        }
      });
    }

    if (settingDiscordEnabled) {
      settingDiscordEnabled.addEventListener("change", () => {
        bridge.setConfig({ enabled: settingDiscordEnabled.checked }).then(renderDiscordStatus).catch(() => {});
      });
    }
    if (settingDiscordPaused) {
      settingDiscordPaused.addEventListener("change", () => {
        bridge.setConfig({ showWhenPaused: settingDiscordPaused.checked }).then(renderDiscordStatus).catch(() => {});
      });
    }
    discordDisplayChips.forEach((b) => {
      b.addEventListener("click", () => {
        const displayType = Number(b.dataset.discordDisplay) || 0;
        bridge.setConfig({ displayType }).then(renderDiscordStatus).catch(() => {});
      });
    });
    if (settingDiscordSave && settingDiscordClientId) {
      const saveId = () => {
        const cleanId = settingDiscordClientId.value.replace(/\D/g, "").trim();
        if (cleanId && !/^\d{17,22}$/.test(cleanId)) {
          showToast("Application ID Discord harus berupa 17–22 digit angka.");
          return;
        }
        bridge.setConfig({ clientId: cleanId, enabled: true }).then((st) => {
          renderDiscordStatus(st);
          showToast(cleanId ? "Discord Application ID disimpan — menyambungkan ke Discord..." : "Discord Application ID dikosongkan");
        }).catch(() => {});
      };
      settingDiscordSave.addEventListener("click", saveId);
      settingDiscordClientId.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          saveId();
        }
      });
    }

    window.setInterval(() => {
      if (engine.isPlaying) pushDiscordPlayback(false);
    }, 12000);
  }

  async function handleIncomingDeepLink() {
    try {
      const params = new URLSearchParams(window.location.search);
      const vid = (params.get("play") || "").trim();
      if (!/^[A-Za-z0-9_-]{8,15}$/.test(vid)) return;
      const res = await fetch(`/api/track-info?v=${encodeURIComponent(vid)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data && data.found && data.track) {
        engine.saveToQueue(data.track);
        engine.playTrackFromList(data.track, engine.savedQueue, true);
        recordHistory(data.track);
        syncPlaybackUI();
        showToast(`Memutar "${data.track.title}" dari link Discord`);
      }
      if (window.history && window.history.replaceState) {
        window.history.replaceState({}, document.title, window.location.pathname);
      }
    } catch {}
  }

  // ========================================================================
  // 15B. ANDROID NATIVE FOREGROUND MEDIA BRIDGE & DESKTOP DRAG DETECTION
  // ========================================================================

  let lastAndroidSig = "";

  function pushAndroidMediaState(force = false) {
    const bridge = window.MosaAndroid;
    if (!bridge || typeof bridge.updatePlayback !== "function") return;
    if (engine.androidNativeActive) return;
    const track = engine.currentTrack;
    if (!track) return;
    const info = engine.getTimeInfo();
    const durSec = Math.max(0, Math.round(info.duration || track.duration || 0));
    const curSec = Math.max(0, Math.round(info.current || 0));
    const playing = Boolean(engine.isPlaying);
    const sig = `${track.id || track.title}|${playing ? 1 : 0}|${durSec}`;
    if (!force && sig === lastAndroidSig) return;
    lastAndroidSig = sig;
    try {
      const artUrl = track.artwork && /^https:\/\//i.test(track.artwork) ? track.artwork : "";
      bridge.updatePlayback(
        String(track.title || "Mosa Music"),
        String(track.artist || "Mosa Music"),
        String(track.album || "Mosa Music"),
        artUrl,
        playing,
        durSec,
        curSec
      );
    } catch {}
  }

  function refreshAndroidBatteryUI() {
    if (!androidBgCard) return;
    const isAndroidUA = /Android/i.test(navigator.userAgent || "");
    const bridge = window.MosaAndroid;
    if (!bridge && !isAndroidUA) {
      androidBgCard.hidden = true;
      return;
    }

    androidBgCard.hidden = false;

    if (!bridge) {
      if (androidBgBadge) {
        androidBgBadge.classList.remove("is-installed");
        androidBgBadge.textContent = "Browser / APK Lama";
      }
      if (androidBgDesc) {
        androidBgDesc.innerHTML =
          "Kamu sedang membuka Mosa Music lewat <strong>Browser/PWA</strong> atau <strong>APK lama</strong> (tanpa mesin background ExoPlayer), sehingga Android otomatis mematikan lagu saat keluar app atau layar mati.";
      }
      if (androidBatteryRow) androidBatteryRow.hidden = true;
      if (androidApkUpgradeRow) androidApkUpgradeRow.hidden = false;
      return;
    }

    const hasNative = engine.hasNativeAndroidEngine();
    const apkVer = typeof bridge.getAppVersion === "function" ? bridge.getAppVersion() : "1.0.6";
    if (!hasNative) {
      if (androidBgBadge) {
        androidBgBadge.classList.remove("is-installed");
        androidBgBadge.textContent = `APK Lama (v${apkVer})`;
      }
      if (androidBgDesc) {
        androidBgDesc.innerHTML =
          "APK Android kamu masih versi lama (belum memakai mesin native ExoPlayer). <strong>Uninstall APK lama dulu</strong> lalu install <strong>APK v1.0.10</strong> di bawah.";
      }
      if (androidBatteryRow) androidBatteryRow.hidden = true;
      if (androidApkUpgradeRow) androidApkUpgradeRow.hidden = false;
      return;
    }

    let engineInfo = null;
    try {
      if (typeof bridge.getEngineStatus === "function") {
        engineInfo = JSON.parse(bridge.getEngineStatus() || "{}");
      }
    } catch {}

    if (androidBatteryRow) androidBatteryRow.hidden = false;
    if (androidApkUpgradeRow) androidApkUpgradeRow.hidden = true;

    if (androidBgBadge) {
      androidBgBadge.classList.add("is-installed");
      if (engineInfo?.nativeMode && (engineInfo?.isPlaying || engineInfo?.isBuffering)) {
        androidBgBadge.textContent = `APK v${apkVer} · ExoPlayer Aktif`;
      } else {
        androidBgBadge.textContent = `APK v${apkVer} · ExoPlayer Siap`;
      }
    }
    if (androidBgDesc) {
      if (engineInfo?.lastError) {
        androidBgDesc.textContent = `APK v${apkVer} · Info mesin: ${engineInfo.lastError}`;
      } else {
        androidBgDesc.textContent = `APK v${apkVer} aktif dengan mesin Native ExoPlayer (${engineInfo?.client || "visionOS"}). Musik tetap berjalan otomatis saat buka WhatsApp, keluar app, atau kunci layar.`;
      }
    }
    try {
      const exempt = typeof bridge.isIgnoringBatteryOptimizations === "function"
        ? Boolean(bridge.isIgnoringBatteryOptimizations())
        : false;
      if (androidBatteryStatus) {
        androidBatteryStatus.textContent = exempt
          ? "Sudah diizinkan — latar belakang tidak dibatasi baterai."
          : "Opsional: ketuk Izinkan bila HP kamu masih memutus musik saat layar mati.";
      }
      if (androidBatteryBtn) {
        androidBatteryBtn.textContent = exempt ? "Aktif ✓" : "Izinkan";
        androidBatteryBtn.disabled = exempt;
      }
    } catch {}
  }

  function initAndroidMediaBridge() {
    window.__mosaAndroidMediaAction = (action) => {
      if (action === "play") {
        engine.play();
      } else if (action === "pause") {
        engine.pause();
      } else if (action === "toggle") {
        engine.togglePlay();
      } else if (action === "next") {
        engine.stepTrack(1);
        recordHistory(engine.currentTrack);
      } else if (action === "prev") {
        engine.stepTrack(-1);
        recordHistory(engine.currentTrack);
      }
      syncPlaybackUI();
      pushAndroidMediaState(true);
    };

    window.__mosaAndroidState = (stateJson) => {
      const prevId = engine.currentTrack?.id;
      engine.syncFromAndroidNative(stateJson);
      if (engine.currentTrack && engine.currentTrack.id !== prevId) {
        recordHistory(engine.currentTrack);
      }
      syncPlaybackUI();
    };

    window.__mosaAndroidNativeFallback = (videoId) => {
      engine.handleAndroidNativeFallback(videoId);
      syncPlaybackUI();
    };

    window.__mosaAndroidHandleBack = () => {
      if (fullPlayerOpen) {
        closeFullPlayer();
        return true;
      }
      if (activeTab === "detail") {
        return navigateDetailBack();
      }
      return false;
    };

    if (androidBatteryBtn && window.MosaAndroid?.requestBatteryExemption) {
      androidBatteryBtn.addEventListener("click", () => {
        try {
          window.MosaAndroid.requestBatteryExemption();
          window.setTimeout(refreshAndroidBatteryUI, 1500);
        } catch {}
      });
    }

    refreshAndroidBatteryUI();
    try { window.MosaAndroid?.syncStateNow?.(); } catch {}
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") {
        refreshAndroidBatteryUI();
        try { window.MosaAndroid?.syncStateNow?.(); } catch {}
      }
    });
  }

  // ========================================================================
  // BOOT
  // ========================================================================

  if (window.MOSA_DESKTOP?.isDesktop || /Electron/i.test(navigator.userAgent || "")) {
    document.body.classList.add("is-desktop-app");
  }

  engine.initYouTubeApi("yt-player-mount");
  updateSliderProgress(desktopVolSlider);
  applyPreferences();
  renderMoodsGrid();
  renderRailPlaylists();
  renderLibraryPage();
  renderQueues();
  syncPlaybackUI();
  initPwaSupport();
  initLiveUpdateWatcher();
  initDiscordPresence();
  initAndroidMediaBridge();
  loadHomeFeeds();
  handleIncomingDeepLink();

  // Gentle Hero auto-turn every 11s when on Home & Gacha not spinning
  heroAutoTimer = window.setInterval(() => {
    if (activeTab === "home" && !fullPlayerOpen && !gachaRolling && window.scrollY < 80) {
      setHeroSlide(heroIndex + 1);
    }
  }, 11000);

  window.requestAnimationFrame(tickLoop);
})();
