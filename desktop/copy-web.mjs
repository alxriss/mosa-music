import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..");
const outDir = path.join(here, "web-bundle");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(path.join(outDir, "assets"), { recursive: true });

const rootFiles = [
  "index.html",
  "styles.css",
  "app.js",
  "audio-engine.js",
  "manifest.json",
  "sw.js",
  "version.json",
];

for (const file of rootFiles) {
  const src = path.join(repoRoot, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(outDir, file));
  }
}

const assetFiles = [
  "icon-192.png",
  "icon-512.png",
  "apple-touch-icon.png",
  "icon.ico",
];

for (const asset of assetFiles) {
  const src = path.join(repoRoot, "assets", asset);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(outDir, "assets", asset));
  }
}

console.log("Prepared desktop/web-bundle successfully.");
