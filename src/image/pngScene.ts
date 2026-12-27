import type { ImageScene } from "../types";

export interface EmbeddedPngScene {
  scene: ImageScene;
  originalBytes: Uint8Array;
}

const signature = [137, 80, 78, 71, 13, 10, 26, 10];
// Zotero can load the bundle in a subscript scope without DOM constructors.
function codecs(): typeof globalThis {
  return globalThis.TextEncoder && globalThis.TextDecoder ? globalThis : (globalThis as any).Zotero.getMainWindow();
}
const isPng = (bytes: Uint8Array) => signature.every((v, i) => bytes[i] === v);
const crcTable = Uint32Array.from({ length: 256 }, (_, i) => {
  for (let j = 0; j < 8; j++) i = (i >>> 1) ^ ((i & 1) ? 0xedb88320 : 0);
  return i;
});

function crc32(bytes: Uint8Array, start: number, end: number) {
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

function* chunks(bytes: Uint8Array) {
  if (!isPng(bytes)) throw Error("Invalid PNG signature");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  let offset = 8;
  let hasData = false;
  while (offset + 12 <= bytes.length) {
    const size = view.getUint32(offset);
    const end = offset + size + 12;
    if (size > 0x7fffffff || end > bytes.length) throw Error("Invalid PNG chunk size");
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (!/^[a-zA-Z]{2}[A-Z][a-zA-Z]$/.test(type) ||
        view.getUint32(end - 4) !== crc32(bytes, offset + 4, end - 4)) {
      throw Error("Invalid PNG chunk or CRC");
    }
    if ((offset === 8) !== (type === "IHDR") || (type === "IHDR" && size !== 13)) {
      throw Error("Invalid PNG header");
    }
    if (type === "IDAT" && size) hasData = true;
    yield { type, raw: bytes.subarray(offset, end) };
    if (type === "IEND") {
      if (!hasData || size || end !== bytes.length) throw Error("Invalid PNG end");
      return;
    }
    offset = end;
  }
  throw Error("Truncated PNG");
}

function chunk(type: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) bytes[i + 4] = type.charCodeAt(i);
  bytes.set(data, 8);
  view.setUint32(bytes.length - 4, crc32(bytes, 4, bytes.length - 4));
  return bytes;
}

function rewrite(bytes: Uint8Array, insert: Uint8Array[]) {
  const parts = [bytes.subarray(0, 8)];
  for (const { type, raw } of chunks(bytes)) {
    if (type === "zSNs" || type === "zSNb") continue;
    if (type === "IEND") parts.push(...insert);
    parts.push(raw);
  }
  const output = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

export function stripPrivatePngChunks(pngBytes: Uint8Array): Uint8Array {
  return rewrite(pngBytes, []);
}

export function writePngScene(renderedPng: Uint8Array, originalBytes: Uint8Array, scene: ImageScene): Uint8Array {
  if (!originalBytes.length) throw Error("Missing original image");
  const original = isPng(originalBytes) ? stripPrivatePngChunks(originalBytes) : originalBytes;
  const { TextEncoder } = codecs();
  return rewrite(renderedPng, [
    chunk("zSNs", new TextEncoder().encode(JSON.stringify(scene))),
    chunk("zSNb", original),
  ]);
}

export function readPngScene(pngBytes: Uint8Array): EmbeddedPngScene | null {
  try {
    let scene: ImageScene | undefined;
    let originalBytes: Uint8Array | undefined;
    for (const { type, raw } of chunks(pngBytes)) {
      if (type === "zSNs") {
        if (scene) return null;
        const { TextDecoder } = codecs();
        scene = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw.subarray(8, -4)));
      }
      if (type === "zSNb") {
        if (originalBytes) return null;
        originalBytes = new Uint8Array(raw.subarray(8, -4));
      }
    }
    if (scene?.version !== 1 || !Number.isFinite(scene.width) || !Number.isFinite(scene.height) ||
        scene.width <= 0 || scene.height <= 0 || !Array.isArray(scene.objects) || !originalBytes?.length) return null;
    if (isPng(originalBytes)) originalBytes = stripPrivatePngChunks(originalBytes);
    return { scene, originalBytes };
  } catch {
    return null;
  }
}
