/**
 * cog_tile_reader.ts - Pure-TypeScript Cloud-Optimized GeoTIFF (COG) Range Decoder & XYZ PNG Server
 *
 * Reads EPSG:3857 internally-tiled RGBA Cloud-Optimized GeoTIFFs stored in Cloudflare R2
 * using O(1) HTTP Range requests for IFD headers and individual 256x256 DEFLATE tiles,
 * then streams standard PNGs via Web Standard CompressionStream/DecompressionStream.
 */

import { WorkerEnv } from "../types";

const MERCATOR_HALF_WORLD = 20037508.342789244;
const COG_CACHE_TTL_MS = 60_000;
const INITIAL_HEADER_READ_BYTES = 131_072; // 128 KiB covers IFD chain + tile tables for 40km corridors

const LOCAL_COG_SCOPE = {};
const cogCaches = new WeakMap<object, Map<string, { value: ParsedCog; expiresAt: number }>>();

export interface CogIfd {
  width: number;
  height: number;
  tileWidth: number;
  tileHeight: number;
  bitsPerSample: number[];
  samplesPerPixel: number;
  compression: number;
  predictor: number;
  tileOffsets: number[];
  tileByteCounts: number[];
  originX: number;
  originY: number;
  scaleX: number;
  scaleY: number;
}

export interface ParsedCog {
  key: string;
  littleEndian: boolean;
  ifds: CogIfd[];
  etag?: string;
}

function getCogCache(env?: WorkerEnv): Map<string, { value: ParsedCog; expiresAt: number }> {
  const scopeKey: object = (env?.CUBES_BUCKET as unknown as object) || LOCAL_COG_SCOPE;
  let m = cogCaches.get(scopeKey);
  if (!m) {
    m = new Map();
    cogCaches.set(scopeKey, m);
  }
  return m;
}

const TIFF_TYPE_SIZES: Record<number, number> = {
  1: 1, // BYTE
  2: 1, // ASCII
  3: 2, // SHORT
  4: 4, // LONG
  5: 8, // RATIONAL
  6: 1, // SBYTE
  7: 1, // UNDEFINED
  8: 2, // SSHORT
  9: 4, // SLONG
  10: 8, // SRATIONAL
  11: 4, // FLOAT
  12: 8, // DOUBLE
};

async function readR2RangeBytes(
  bucket: R2Bucket,
  key: string,
  offset: number,
  length: number
): Promise<{ bytes: Uint8Array; etag?: string } | null> {
  const obj = await bucket.get(key, { range: { offset, length } });
  if (!obj) return null;
  const buf = await obj.arrayBuffer();
  return {
    bytes: new Uint8Array(buf),
    etag: (obj as any).httpEtag || (obj as any).etag,
  };
}

class RangeBufferReader {
  private bucket: R2Bucket;
  private key: string;
  private headBytes: Uint8Array;
  public etag?: string;

  constructor(bucket: R2Bucket, key: string, headBytes: Uint8Array, etag?: string) {
    this.bucket = bucket;
    this.key = key;
    this.headBytes = headBytes;
    this.etag = etag;
  }

  async ensureSlice(offset: number, length: number): Promise<DataView> {
    if (offset + length <= this.headBytes.byteLength) {
      return new DataView(this.headBytes.buffer, this.headBytes.byteOffset + offset, length);
    }
    const res = await readR2RangeBytes(this.bucket, this.key, offset, length);
    if (!res || res.bytes.byteLength < length) {
      throw new Error(`Truncated COG range read at ${offset}+${length} for ${this.key}`);
    }
    return new DataView(res.bytes.buffer, res.bytes.byteOffset, res.bytes.byteLength);
  }
}

async function readTagNumericValues(
  reader: RangeBufferReader,
  littleEndian: boolean,
  type: number,
  count: number,
  valueOrOffsetView: DataView,
  valueOrOffsetByteOffset: number
): Promise<number[]> {
  const elemSize = TIFF_TYPE_SIZES[type] || 1;
  const totalBytes = elemSize * count;

  let view: DataView;
  let base: number;
  if (totalBytes <= 4) {
    view = valueOrOffsetView;
    base = valueOrOffsetByteOffset;
  } else {
    const ptr = valueOrOffsetView.getUint32(valueOrOffsetByteOffset, littleEndian);
    view = await reader.ensureSlice(ptr, totalBytes);
    base = 0;
  }

  const out = new Array<number>(count);
  for (let i = 0; i < count; i++) {
    const pos = base + i * elemSize;
    switch (type) {
      case 1:
      case 7:
        out[i] = view.getUint8(pos);
        break;
      case 3:
        out[i] = view.getUint16(pos, littleEndian);
        break;
      case 4:
        out[i] = view.getUint32(pos, littleEndian);
        break;
      case 8:
        out[i] = view.getInt16(pos, littleEndian);
        break;
      case 9:
        out[i] = view.getInt32(pos, littleEndian);
        break;
      case 11:
        out[i] = view.getFloat32(pos, littleEndian);
        break;
      case 12:
        out[i] = view.getFloat64(pos, littleEndian);
        break;
      case 5: {
        const num = view.getUint32(pos, littleEndian);
        const den = view.getUint32(pos + 4, littleEndian);
        out[i] = den !== 0 ? num / den : 0;
        break;
      }
      default:
        out[i] = view.getUint32(pos, littleEndian);
    }
  }
  return out;
}

export async function getParsedCog(cogKey: string, env?: WorkerEnv): Promise<ParsedCog | null> {
  if (!env?.CUBES_BUCKET) return null;

  const cache = getCogCache(env);
  const hit = cache.get(cogKey);
  if (hit && Date.now() < hit.expiresAt) {
    return hit.value;
  }

  const head = await readR2RangeBytes(env.CUBES_BUCKET, cogKey, 0, INITIAL_HEADER_READ_BYTES);
  if (!head) return null;

  const bytes = head.bytes;
  if (bytes.byteLength < 8) {
    throw new Error(`Invalid TIFF header for ${cogKey}`);
  }

  const b0 = bytes[0];
  const b1 = bytes[1];
  const littleEndian = b0 === 0x49 && b1 === 0x49;
  const bigEndian = b0 === 0x4d && b1 === 0x4d;
  if (!littleEndian && !bigEndian) {
    throw new Error(`Unsupported TIFF byte order in ${cogKey}`);
  }

  const reader = new RangeBufferReader(env.CUBES_BUCKET, cogKey, bytes, head.etag);
  const hdrView = await reader.ensureSlice(0, 8);
  const magic = hdrView.getUint16(2, littleEndian);
  if (magic !== 42) {
    throw new Error(`Unsupported TIFF magic ${magic} in ${cogKey}`);
  }

  let ifdOffset = hdrView.getUint32(4, littleEndian);
  const ifds: CogIfd[] = [];
  let baseOriginX = 0;
  let baseOriginY = 0;
  let baseScaleX = 0;
  let baseScaleY = 0;
  let baseWidth = 0;
  let baseHeight = 0;

  let guard = 0;
  while (ifdOffset > 0 && guard < 32) {
    guard++;
    const countView = await reader.ensureSlice(ifdOffset, 2);
    const numEntries = countView.getUint16(0, littleEndian);
    const entriesBytes = numEntries * 12 + 4;
    const ifdView = await reader.ensureSlice(ifdOffset + 2, entriesBytes);

    let width = 0;
    let height = 0;
    let tileWidth = 256;
    let tileHeight = 256;
    let bitsPerSample = [8, 8, 8, 8];
    let samplesPerPixel = 4;
    let compression = 1;
    let predictor = 1;
    let tileOffsets: number[] = [];
    let tileByteCounts: number[] = [];
    let pixelScale: number[] | null = null;
    let tiepoint: number[] | null = null;

    for (let e = 0; e < numEntries; e++) {
      const entryOff = e * 12;
      const tag = ifdView.getUint16(entryOff, littleEndian);
      const type = ifdView.getUint16(entryOff + 2, littleEndian);
      const count = ifdView.getUint32(entryOff + 4, littleEndian);

      if (
        tag === 256 ||
        tag === 257 ||
        tag === 258 ||
        tag === 259 ||
        tag === 277 ||
        tag === 317 ||
        tag === 322 ||
        tag === 323 ||
        tag === 324 ||
        tag === 325 ||
        tag === 33550 ||
        tag === 33922
      ) {
        const vals = await readTagNumericValues(reader, littleEndian, type, count, ifdView, entryOff + 8);
        if (tag === 256) width = vals[0] || 0;
        else if (tag === 257) height = vals[0] || 0;
        else if (tag === 258) bitsPerSample = vals;
        else if (tag === 259) compression = vals[0] || 1;
        else if (tag === 277) samplesPerPixel = vals[0] || 4;
        else if (tag === 317) predictor = vals[0] || 1;
        else if (tag === 322) tileWidth = vals[0] || 256;
        else if (tag === 323) tileHeight = vals[0] || 256;
        else if (tag === 324) tileOffsets = vals;
        else if (tag === 325) tileByteCounts = vals;
        else if (tag === 33550) pixelScale = vals;
        else if (tag === 33922) tiepoint = vals;
      }
    }

    if (ifds.length === 0) {
      baseWidth = width;
      baseHeight = height;
      if (pixelScale && pixelScale.length >= 2) {
        baseScaleX = pixelScale[0];
        baseScaleY = pixelScale[1];
      }
      if (tiepoint && tiepoint.length >= 6) {
        baseOriginX = tiepoint[3] - tiepoint[0] * baseScaleX;
        baseOriginY = tiepoint[4] + tiepoint[1] * baseScaleY;
      }
    }

    const scaleX = pixelScale && pixelScale.length >= 2 ? pixelScale[0] : baseScaleX * (baseWidth / Math.max(1, width));
    const scaleY = pixelScale && pixelScale.length >= 2 ? pixelScale[1] : baseScaleY * (baseHeight / Math.max(1, height));
    const originX = tiepoint && tiepoint.length >= 6 ? tiepoint[3] - tiepoint[0] * scaleX : baseOriginX;
    const originY = tiepoint && tiepoint.length >= 6 ? tiepoint[4] + tiepoint[1] * scaleY : baseOriginY;

    if (width > 0 && height > 0 && tileOffsets.length > 0) {
      ifds.push({
        width,
        height,
        tileWidth,
        tileHeight,
        bitsPerSample,
        samplesPerPixel,
        compression,
        predictor,
        tileOffsets,
        tileByteCounts,
        originX,
        originY,
        scaleX,
        scaleY,
      });
    }

    ifdOffset = ifdView.getUint32(numEntries * 12, littleEndian);
  }

  if (ifds.length === 0) {
    throw new Error(`No tiled IFDs found in COG ${cogKey}`);
  }

  const parsed: ParsedCog = {
    key: cogKey,
    littleEndian,
    ifds,
    etag: head.etag,
  };
  cache.set(cogKey, { value: parsed, expiresAt: Date.now() + COG_CACHE_TTL_MS });
  return parsed;
}

async function runDeflateTransform(
  transform: CompressionStream | DecompressionStream,
  input: Uint8Array
): Promise<Uint8Array> {
  const outPromise = new Response(transform.readable).arrayBuffer();
  const writer = transform.writable.getWriter();
  const writePromise = (async () => {
    await writer.write(input as unknown as BufferSource);
    await writer.close();
  })();
  const [buf] = await Promise.all([outPromise, writePromise]);
  return new Uint8Array(buf);
}

async function decompressTiffTile(
  rawCompressed: Uint8Array,
  compression: number,
  expectedBytes: number,
  tileWidth: number,
  tileHeight: number,
  samplesPerPixel: number,
  predictor: number
): Promise<Uint8Array> {
  let raw: Uint8Array;
  if (compression === 1) {
    raw = rawCompressed;
  } else if (compression === 8 || compression === 32946) {
    raw = await runDeflateTransform(new DecompressionStream("deflate"), rawCompressed);
  } else {
    throw new Error(`Unsupported TIFF compression code: ${compression}`);
  }

  if (raw.byteLength < expectedBytes) {
    const padded = new Uint8Array(expectedBytes);
    padded.set(raw);
    raw = padded;
  }

  if (predictor === 2) {
    const rowStride = tileWidth * samplesPerPixel;
    for (let r = 0; r < tileHeight; r++) {
      const rowBase = r * rowStride;
      for (let c = samplesPerPixel; c < rowStride; c++) {
        raw[rowBase + c] = (raw[rowBase + c] + raw[rowBase + c - samplesPerPixel]) & 0xff;
      }
    }
  }

  if (samplesPerPixel === 4) {
    return raw.subarray(0, tileWidth * tileHeight * 4);
  }
  const rgba = new Uint8Array(tileWidth * tileHeight * 4);
  if (samplesPerPixel === 3) {
    for (let i = 0, p = 0; i < tileWidth * tileHeight; i++, p += 3) {
      rgba[i * 4] = raw[p];
      rgba[i * 4 + 1] = raw[p + 1];
      rgba[i * 4 + 2] = raw[p + 2];
      rgba[i * 4 + 3] = 255;
    }
  } else {
    for (let i = 0; i < tileWidth * tileHeight; i++) {
      const v = raw[i * samplesPerPixel] || 0;
      rgba[i * 4] = v;
      rgba[i * 4 + 1] = v;
      rgba[i * 4 + 2] = v;
      rgba[i * 4 + 3] = v > 0 ? 255 : 0;
    }
  }
  return rgba;
}

// IEEE 802.3 CRC-32 table for PNG chunks
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, initial = 0xffffffff): number {
  let c = initial >>> 0;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(typeStr: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length, false);
  for (let i = 0; i < 4; i++) {
    chunk[4 + i] = typeStr.charCodeAt(i);
  }
  chunk.set(data, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  view.setUint32(8 + data.length, crc, false);
  return chunk;
}

export async function encodeRgbaPng(rgba: Uint8Array, width: number, height: number): Promise<Uint8Array> {
  const rowBytes = width * 4;
  const scanlines = new Uint8Array(height * (1 + rowBytes));
  for (let y = 0; y < height; y++) {
    const dst = y * (1 + rowBytes);
    scanlines[dst] = 0; // PNG filter type 0 (None)
    scanlines.set(rgba.subarray(y * rowBytes, (y + 1) * rowBytes), dst + 1);
  }

  const idatPayload = await runDeflateTransform(new CompressionStream("deflate"), scanlines);

  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width, false);
  ihdrView.setUint32(4, height, false);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const ihdrChunk = makePngChunk("IHDR", ihdr);
  const idatChunk = makePngChunk("IDAT", idatPayload);
  const iendChunk = makePngChunk("IEND", new Uint8Array(0));

  const out = new Uint8Array(sig.length + ihdrChunk.length + idatChunk.length + iendChunk.length);
  let pos = 0;
  out.set(sig, pos);
  pos += sig.length;
  out.set(ihdrChunk, pos);
  pos += ihdrChunk.length;
  out.set(idatChunk, pos);
  pos += idatChunk.length;
  out.set(iendChunk, pos);
  return out;
}

let cachedEmptyTilePng: Uint8Array | null = null;
export async function getEmptyTilePng(): Promise<Uint8Array> {
  if (!cachedEmptyTilePng) {
    cachedEmptyTilePng = await encodeRgbaPng(new Uint8Array(256 * 256 * 4), 256, 256);
  }
  return cachedEmptyTilePng;
}

function selectOverviewIfd(ifds: CogIfd[], targetScale: number): CogIfd {
  // Choose the coarsest IFD whose scaleX <= targetScale * 1.05; fallback to finest (min scaleX)
  const sorted = [...ifds].sort((a, b) => a.scaleX - b.scaleX);
  let chosen = sorted[0];
  for (const ifd of sorted) {
    if (ifd.scaleX <= targetScale * 1.05) {
      chosen = ifd;
    }
  }
  return chosen;
}

/**
 * Decodes and renders a 256x256 PNG XYZ tile from an EPSG:3857 COG in R2.
 * Returns null if the COG object itself does not exist in R2.
 */
export async function renderCogXyzTilePng(
  cogKey: string,
  z: number,
  x: number,
  y: number,
  env?: WorkerEnv
): Promise<{ png: Uint8Array; etag?: string; isEmpty: boolean } | null> {
  if (!env?.CUBES_BUCKET) return null;

  const cog = await getParsedCog(cogKey, env);
  if (!cog) return null;

  const numTiles = Math.pow(2, z);
  const tileSpan = (2 * MERCATOR_HALF_WORLD) / numTiles;
  const tileMinX = -MERCATOR_HALF_WORLD + x * tileSpan;
  const tileMaxX = tileMinX + tileSpan;
  const tileMaxY = MERCATOR_HALF_WORLD - y * tileSpan;
  const tileMinY = tileMaxY - tileSpan;
  const targetScale = tileSpan / 256;

  const ifd = selectOverviewIfd(cog.ifds, targetScale);
  const cogMinX = ifd.originX;
  const cogMaxX = ifd.originX + ifd.width * ifd.scaleX;
  const cogMaxY = ifd.originY;
  const cogMinY = ifd.originY - ifd.height * ifd.scaleY;

  if (tileMaxX <= cogMinX || tileMinX >= cogMaxX || tileMaxY <= cogMinY || tileMinY >= cogMaxY) {
    return { png: await getEmptyTilePng(), etag: cog.etag, isEmpty: true };
  }

  const tilesAcross = Math.ceil(ifd.width / ifd.tileWidth);
  const tilesDown = Math.ceil(ifd.height / ifd.tileHeight);

  const pxLeft = Math.floor((tileMinX - ifd.originX) / ifd.scaleX);
  const pxRight = Math.ceil((tileMaxX - ifd.originX) / ifd.scaleX) - 1;
  const pxTop = Math.floor((ifd.originY - tileMaxY) / ifd.scaleY);
  const pxBottom = Math.ceil((ifd.originY - tileMinY) / ifd.scaleY) - 1;

  const tx0 = Math.max(0, Math.floor(pxLeft / ifd.tileWidth));
  const tx1 = Math.min(tilesAcross - 1, Math.floor(pxRight / ifd.tileWidth));
  const ty0 = Math.max(0, Math.floor(pxTop / ifd.tileHeight));
  const ty1 = Math.min(tilesDown - 1, Math.floor(pxBottom / ifd.tileHeight));

  if (tx1 < tx0 || ty1 < ty0) {
    return { png: await getEmptyTilePng(), etag: cog.etag, isEmpty: true };
  }

  // Fast 1:1 aligned single-tile path (exact match for XYZ-aligned Web Mercator COGs)
  const isAlignedSingleTile =
    tx0 === tx1 &&
    ty0 === ty1 &&
    ifd.tileWidth === 256 &&
    ifd.tileHeight === 256 &&
    Math.abs(ifd.scaleX - targetScale) / Math.max(1e-9, targetScale) < 1e-3 &&
    Math.abs(ifd.originX + tx0 * 256 * ifd.scaleX - tileMinX) < Math.max(1e-2, targetScale * 0.1) &&
    Math.abs(ifd.originY - ty0 * 256 * ifd.scaleY - tileMaxY) < Math.max(1e-2, targetScale * 0.1);

  const fetchDecodedCogTile = async (tx: number, ty: number): Promise<Uint8Array | null> => {
    const idx = ty * tilesAcross + tx;
    if (idx < 0 || idx >= ifd.tileOffsets.length) return null;
    const offset = ifd.tileOffsets[idx];
    const byteCount = ifd.tileByteCounts[idx];
    if (!offset || !byteCount) return null;

    const slice = await readR2RangeBytes(env.CUBES_BUCKET!, cogKey, offset, byteCount);
    if (!slice) return null;
    const expected = ifd.tileWidth * ifd.tileHeight * ifd.samplesPerPixel;
    return await decompressTiffTile(
      slice.bytes,
      ifd.compression,
      expected,
      ifd.tileWidth,
      ifd.tileHeight,
      ifd.samplesPerPixel,
      ifd.predictor
    );
  };

  if (isAlignedSingleTile) {
    const rgba = await fetchDecodedCogTile(tx0, ty0);
    if (!rgba) {
      return { png: await getEmptyTilePng(), etag: cog.etag, isEmpty: true };
    }
    let hasOpaque = false;
    for (let i = 3; i < rgba.length; i += 4) {
      if (rgba[i] > 0) {
        hasOpaque = true;
        break;
      }
    }
    if (!hasOpaque) {
      return { png: await getEmptyTilePng(), etag: cog.etag, isEmpty: true };
    }
    const png = await encodeRgbaPng(rgba, 256, 256);
    return { png, etag: cog.etag, isEmpty: false };
  }

  // General nearest-neighbor composite path across up to overlapping tiles
  const decodedTiles = new Map<string, Uint8Array>();
  const jobs: Array<Promise<void>> = [];
  for (let ty = ty0; ty <= ty1; ty++) {
    for (let tx = tx0; tx <= tx1; tx++) {
      const idx = ty * tilesAcross + tx;
      if (ifd.tileByteCounts[idx] > 0 && ifd.tileOffsets[idx] > 0) {
        jobs.push(
          fetchDecodedCogTile(tx, ty).then((buf) => {
            if (buf) decodedTiles.set(`${tx}:${ty}`, buf);
          })
        );
      }
    }
  }
  await Promise.all(jobs);

  if (decodedTiles.size === 0) {
    return { png: await getEmptyTilePng(), etag: cog.etag, isEmpty: true };
  }

  const outRgba = new Uint8Array(256 * 256 * 4);
  let hasAnyOpaque = false;
  for (let oy = 0; oy < 256; oy++) {
    const wy = tileMaxY - (oy + 0.5) * targetScale;
    const sy = Math.floor((ifd.originY - wy) / ifd.scaleY);
    if (sy < 0 || sy >= ifd.height) continue;
    const ty = Math.floor(sy / ifd.tileHeight);
    const iy = sy - ty * ifd.tileHeight;

    for (let ox = 0; ox < 256; ox++) {
      const wx = tileMinX + (ox + 0.5) * targetScale;
      const sx = Math.floor((wx - ifd.originX) / ifd.scaleX);
      if (sx < 0 || sx >= ifd.width) continue;
      const tx = Math.floor(sx / ifd.tileWidth);
      const tileBuf = decodedTiles.get(`${tx}:${ty}`);
      if (!tileBuf) continue;
      const ix = sx - tx * ifd.tileWidth;
      const srcOff = (iy * ifd.tileWidth + ix) * 4;
      const a = tileBuf[srcOff + 3];
      if (a === 0) continue;
      hasAnyOpaque = true;
      const dstOff = (oy * 256 + ox) * 4;
      outRgba[dstOff] = tileBuf[srcOff];
      outRgba[dstOff + 1] = tileBuf[srcOff + 1];
      outRgba[dstOff + 2] = tileBuf[srcOff + 2];
      outRgba[dstOff + 3] = a;
    }
  }

  if (!hasAnyOpaque) {
    return { png: await getEmptyTilePng(), etag: cog.etag, isEmpty: true };
  }

  const png = await encodeRgbaPng(outRgba, 256, 256);
  return { png, etag: cog.etag, isEmpty: false };
}
