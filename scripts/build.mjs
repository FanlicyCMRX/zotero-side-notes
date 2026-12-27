import { build, transform } from "esbuild";
import { mkdir, copyFile, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { deflateRawSync, inflateRawSync } from "node:zlib";

// Validate required Zotero 7–10 manifest keys (Zotero's Extension.sys.mjs hard-requires update_url).
const manifest = JSON.parse(await readFile("manifest.json", "utf8"));
const zoteroApp = manifest?.applications?.zotero;
for (const key of ["id", "update_url", "strict_min_version", "strict_max_version"]) {
  if (!zoteroApp?.[key]) throw Error(`manifest.json missing required applications.zotero.${key}`);
}

const hooks = ["install", "startup", "shutdown", "uninstall", "onMainWindowLoad", "onMainWindowUnload"];
const runtime = "chrome/content/scripts/sideNotes.js";
const cssAssets = ["chrome/content/styles/sideNotes.css", "chrome/content/styles/preferences.css"];
const staticAssets = ["manifest.json", "chrome.manifest", "chrome/content/icons/icon.svg",
  "chrome/content/preferences.xhtml"];
const options = { bundle: true, format: "iife", target: "firefox115", platform: "browser", minify: true };
await build({ ...options, entryPoints: ["src/bootstrap.ts"], outfile: "dist/bootstrap.js",
  globalName: "SideNotesBootstrap",
  footer: { js: hooks.map(name =>
    `function ${name}(...args) { return SideNotesBootstrap.${name}(...args); }`).join("\n") } });
await build({ ...options, entryPoints: ["src/index.ts"], outfile: "dist/" + runtime });
for (const path of staticAssets) {
  await mkdir(dirname("dist/" + path), { recursive: true });
  await copyFile(path, "dist/" + path);
}
for (const cssAsset of cssAssets) {
  await mkdir(dirname("dist/" + cssAsset), { recursive: true });
  const minifiedCss = await transform(await readFile(cssAsset, "utf8"), {
    loader: "css",
    minify: true,
    target: "firefox115",
  });
  await writeFile("dist/" + cssAsset, minifiedCss.code);
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

// ZIP32, fixed DOS epoch and explicit POSIX paths for reproducible archives.
const entries = [...staticAssets, ...cssAssets, "bootstrap.js", runtime];
const local = [], directory = [];
let offset = 0;
for (const path of entries) {
  const name = Buffer.from(path);
  const data = await readFile("dist/" + path);
  const packed = deflateRawSync(data);
  const header = Buffer.alloc(30);
  header.writeUInt32LE(0x04034b50);
  header.writeUInt16LE(20, 4);
  header.writeUInt16LE(0x0800, 6);
  header.writeUInt16LE(8, 8);
  header.writeUInt16LE(33, 12);
  header.writeUInt32LE(crc32(data), 14);
  header.writeUInt32LE(packed.length, 18);
  header.writeUInt32LE(data.length, 22);
  header.writeUInt16LE(name.length, 26);
  const record = Buffer.alloc(46);
  record.writeUInt32LE(0x02014b50);
  record.writeUInt16LE(20, 4);
  header.copy(record, 6, 4);
  record.writeUInt32LE(offset, 42);
  directory.push(record, name);
  local.push(header, name, packed);
  offset += header.length + name.length + packed.length;
}
const central = Buffer.concat(directory);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50);
end.writeUInt16LE(entries.length, 8);
end.writeUInt16LE(entries.length, 10);
end.writeUInt32LE(central.length, 12);
end.writeUInt32LE(offset, 16);
const zip = Buffer.concat([...local, central, end]);
let cursor = zip.readUInt32LE(zip.length - 6);
for (const path of entries) {
  const size = zip.readUInt16LE(cursor + 28);
  const name = zip.toString("utf8", cursor + 46, cursor + 46 + size);
  const start = zip.readUInt32LE(cursor + 42) + 30 + size;
  const data = inflateRawSync(zip.subarray(start, start + zip.readUInt32LE(cursor + 20)));
  if (name !== path || name.includes("\\") || crc32(data) !== zip.readUInt32LE(cursor + 16)
      || !data.equals(await readFile("dist/" + path))) throw Error("Invalid XPI entry " + path);
  cursor += 46 + size;
}
await mkdir("release", { recursive: true });
const output = "release/zotero-side-notes.xpi";
await writeFile(output, zip);
console.log("Verified", output, entries);
