// Builds the standalone CHESSZ site into ./dist (run with Bun):
//   bun install && bun run build
import { basename, dirname, join, relative } from "node:path";
import { cp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import tailwindPlugin from "bun-plugin-tailwind";

// Bun resolves <link href> in index.html relative to client/, so mirror the
// PWA files there first (canonical copies live in client/public/); the
// emitted hrefs are rewritten back to stable paths after the build.
await cp("./client/public/manifest.webmanifest", "./client/manifest.webmanifest");
await cp("./client/public/icons", "./client/icons", { recursive: true });

const result = await Bun.build({
  entrypoints: ["./client/index.html"],
  outdir: "./dist",
  minify: true,
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  naming: {
    asset: "assets/[name]-[hash].[ext]",
    chunk: "assets/[name]-[hash].[ext]",
    entry: "[name].[ext]",
  },
  plugins: [tailwindPlugin],
});
if (!result.success) {
  for (const log of result.logs) console.error(log);
  throw new Error("build failed");
}
// Bun emits imported-asset URLs without the assets/ prefix; re-add it.
const assetFiles = result.outputs
  .filter((o) => o.kind === "asset")
  .map((o) => basename(o.path));
for (const output of result.outputs) {
  if (!/\.(js|css|html)$/.test(output.path)) continue;
  let text = await output.text();
  let changed = false;
  for (const name of assetFiles) {
    const bare = `./${name}`;
    if (text.includes(bare)) {
      text = text.split(bare).join(`./assets/${name}`);
      changed = true;
    }
  }
  if (changed) await Bun.write(output.path, text);
}
// Point manifest/icon links at the stable public copies, not hashed assets.
{
  const indexPath = "./dist/index.html";
  let html = await readFile(indexPath, "utf8");
  html = html
    .replace(/href="[^"]*manifest[^"]*\.webmanifest"/g, 'href="./manifest.webmanifest"')
    .replace(/href="[^"]*icon-192[^"]*\.png"/g, 'href="./icons/icon-192.png"');
  await writeFile(indexPath, html);
}
// Drop Bun's hashed duplicates of the PWA files (stable copies come next).
for (const name of await readdir("./dist/assets")) {
  if (/^(manifest-.*\.webmanifest|icon-192-.*\.png)$/.test(name)) {
    await rm(join("./dist/assets", name));
  }
}
// Copy PWA/static files (manifest, service worker, icons) into dist and
// stamp the service worker with this build's precache list + cache version,
// so installed apps update cleanly instead of serving a stale build.
const publicDir = "./client/public";
await cp(publicDir, "./dist", { recursive: true });
const builtFiles = [];
async function walk(dir) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) await walk(full);
    else builtFiles.push("./" + relative("./dist", full).split("\\").join("/"));
  }
}
await walk("./dist");
const precache = builtFiles
  .filter((f) => f !== "./sw.js")
  .sort();
if (!precache.includes("./index.html")) precache.unshift("./index.html");
precache.unshift("./");
let hash = 0;
for (const ch of precache.join("|")) hash = ((hash << 5) - hash + ch.charCodeAt(0)) | 0;
const version = "v" + Math.abs(hash).toString(36);
const swPath = "./dist/sw.js";
let sw = await readFile(swPath, "utf8");
sw = sw
  .replaceAll("__CACHE_VERSION__", version)
  .replaceAll("__PRECACHE_ASSETS__", JSON.stringify(precache, null, 2));
await writeFile(swPath, sw);
console.log(`PWA: manifest + icons + sw.js (cache ${version}, ${precache.length} precached files)`);
console.log("Built ./dist — upload its contents to any static host.");
