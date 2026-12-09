const { contextBridge, ipcRenderer } = require("electron");

const localOriginArg = process.argv.find((a) => a.startsWith("--mosa-local-origin="));
const appVersionArg = process.argv.find((a) => a.startsWith("--mosa-app-version="));

contextBridge.exposeInMainWorld("MOSA_DESKTOP", {
  isDesktop: true,
  localOrigin: localOriginArg ? localOriginArg.slice("--mosa-local-origin=".length) : "",
  appVersion: appVersionArg ? appVersionArg.slice("--mosa-app-version=".length) : "1.0.5",
  discord: {
    getStatus: () => ipcRenderer.invoke("discord:get-status"),
    setConfig: (cfg) => ipcRenderer.invoke("discord:set-config", cfg),
    updatePlayback: (payload) => ipcRenderer.send("discord:update-playback", payload),
    onStatus: (callback) => {
      if (typeof callback !== "function") return () => {};
      const listener = (_event, status) => callback(status);
      ipcRenderer.on("discord:status", listener);
      return () => ipcRenderer.removeListener("discord:status", listener);
    },
  },
});
