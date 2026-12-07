const { contextBridge } = require("electron");

const localOriginArg = process.argv.find((a) => a.startsWith("--mosa-local-origin="));
const appVersionArg = process.argv.find((a) => a.startsWith("--mosa-app-version="));

contextBridge.exposeInMainWorld("MOSA_DESKTOP", {
  isDesktop: true,
  localOrigin: localOriginArg ? localOriginArg.slice("--mosa-local-origin=".length) : "",
  appVersion: appVersionArg ? appVersionArg.slice("--mosa-app-version=".length) : "1.0.3",
});
