/**
 * Чистый TypeScript-парсер контейнера .7z + LZMA1-декодер (для kEncodedHeader)
 * + экстрактор сырых блоков ZSTD (04f71101) и синхронизация FLAC/MP3-фреймов.
 *
 * Ноль внешних зависимостей, ноль нативных бинарников — работает в Vercel Node
 * без скачивания всего архива (только заголовок ~6 КБ через HTTP Range).
 */

const SEVENZ_SIG = [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c];
const MAX_HEADER_PACK_BYTES = 2 * 1024 * 1024;
const MAX_HEADER_UNPACK_BYTES = 8 * 1024 * 1024;
const ZSTD_MAX_BLOCK = 131_072; // 128 КБ — стандартный размер RAW-блока 7-Zip-zstd
const ZSTD_RAW_HEADER = [0x00, 0x00, 0x10]; // bh = (131072 << 3) | (0 << 1) | 0 = 0x100000 LE

export type SevenZipCodec = "copy" | "zstd" | "lzma2" | "lzma" | "encrypted" | "other";

export interface SevenZipFolderInfo {
  index: number;
  packOffset: number; // абсолютное смещение в файле .7z
  packSize: number;
  unpackSize: number;
  ratio: number;
  codec: SevenZipCodec;
}

export interface SevenZipFileInfo {
  name: string;
  size: number;
  folderIndex: number;
  offsetInFolder: number;
  packStart: number;
  packEnd: number;
  codec: SevenZipCodec;
  streamable: boolean;
}

export interface SevenZipIndex {
  archiveSize: number;
  codec: SevenZipCodec;
  streamable: boolean;
  folders: SevenZipFolderInfo[];
  files: SevenZipFileInfo[];
}

export type RangeReader = (start: number, end: number) => Promise<Uint8Array>;

const AUDIO_EXT_RE = /\.(?:flac|mp3|mp2|ogg|oga|opus|m4a|mp4|aac|wav)$/i;

/* ----------------------------- LZMA1 range decoder ----------------------------- */

const kNumPosStatesMax = 16;
const kNumStates = 12;
const kNumLenToPosStates = 4;
const kNumPosSlotBits = 6;
const kStartPosModelIndex = 4;
const kEndPosModelIndex = 14;
const kNumFullDistances = 1 << (kEndPosModelIndex >> 1);
const kNumAlignBits = 4;
const kAlignTableSize = 1 << kNumAlignBits;
const kMatchMinLen = 2;
const kLenNumLowBits = 3;
const kLenNumMidBits = 3;
const kLenNumHighBits = 8;
const kLenNumLowSymbols = 1 << kLenNumLowBits;
const kLenNumMidSymbols = 1 << kLenNumMidBits;
const kBitModelTotal = 1 << 11;
const kNumMoveBits = 5;
const kTopValue = 1 << 24;

function initProbs(n: number): Uint16Array {
  const a = new Uint16Array(n);
  a.fill(kBitModelTotal >>> 1);
  return a;
}

class RangeDecoder {
  private buf: Uint8Array;
  private pos = 0;
  private range = 0xffffffff;
  private code = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
    for (let i = 0; i < 5; i++) {
      this.code = ((this.code << 8) | this.readByte()) >>> 0;
    }
  }

  private readByte(): number {
    return this.pos < this.buf.length ? this.buf[this.pos++] : 0;
  }

  private normalize() {
    if (this.range < kTopValue) {
      this.range = (this.range << 8) >>> 0;
      this.code = ((this.code << 8) | this.readByte()) >>> 0;
    }
  }

  decodeBit(probs: Uint16Array, idx: number): number {
    const prob = probs[idx];
    const bound = ((this.range >>> 11) * prob) >>> 0;
    let bit = 0;
    if (this.code < bound) {
      this.range = bound;
      probs[idx] = prob + ((kBitModelTotal - prob) >>> kNumMoveBits);
    } else {
      this.range = (this.range - bound) >>> 0;
      this.code = (this.code - bound) >>> 0;
      probs[idx] = prob - (prob >>> kNumMoveBits);
      bit = 1;
    }
    this.normalize();
    return bit;
  }

  decodeBitTree(probs: Uint16Array, offset: number, numBits: number): number {
    let m = 1;
    for (let i = 0; i < numBits; i++) {
      m = (m << 1) | this.decodeBit(probs, offset + m);
    }
    return m - (1 << numBits);
  }

  decodeReverseBitTree(probs: Uint16Array, offset: number, numBits: number): number {
    let m = 1;
    let symbol = 0;
    for (let i = 0; i < numBits; i++) {
      const bit = this.decodeBit(probs, offset + m);
      m = (m << 1) | bit;
      symbol |= bit << i;
    }
    return symbol;
  }

  decodeDirectBits(numBits: number): number {
    let res = 0;
    for (let i = 0; i < numBits; i++) {
      this.range = this.range >>> 1;
      const t = ((this.code - this.range) >>> 31) === 0 ? 1 : 0;
      if (t) this.code = (this.code - this.range) >>> 0;
      res = (res << 1) | t;
      this.normalize();
    }
    return res;
  }
}

class LenDecoder {
  private choice = initProbs(2);
  private low = initProbs(kNumPosStatesMax * (1 << kLenNumLowBits));
  private mid = initProbs(kNumPosStatesMax * (1 << kLenNumMidBits));
  private high = initProbs(1 << kLenNumHighBits);

  decode(rc: RangeDecoder, posState: number): number {
    if (rc.decodeBit(this.choice, 0) === 0) {
      return rc.decodeBitTree(this.low, posState << kLenNumLowBits, kLenNumLowBits);
    }
    if (rc.decodeBit(this.choice, 1) === 0) {
      return kLenNumLowSymbols + rc.decodeBitTree(this.mid, posState << kLenNumMidBits, kLenNumMidBits);
    }
    return kLenNumLowSymbols + kLenNumMidSymbols + rc.decodeBitTree(this.high, 0, kLenNumHighBits);
  }
}

/** Декодирует сырой LZMA1-поток с известными props (5 байт) и unpackSize. */
export function decodeLzma1(props: Uint8Array, input: Uint8Array, unpackSize: number): Uint8Array {
  if (props.length < 5) throw new Error("Некорректные свойства LZMA1");
  if (unpackSize < 0 || unpackSize > MAX_HEADER_UNPACK_BYTES) {
    throw new Error("Заголовок .7z слишком большой");
  }
  const prop0 = props[0];
  if (prop0 >= 9 * 5 * 5) throw new Error("Некорректный байт lc/lp/pb LZMA1");
  const lc = prop0 % 9;
  const rem = Math.floor(prop0 / 9);
  const lp = rem % 5;
  const pb = Math.floor(rem / 5);
  const posMask = (1 << pb) - 1;
  const lpMask = (1 << lp) - 1;

  const isMatch = initProbs(kNumStates << 4);
  const isRep = initProbs(kNumStates);
  const isRepG0 = initProbs(kNumStates);
  const isRepG1 = initProbs(kNumStates);
  const isRepG2 = initProbs(kNumStates);
  const isRep0Long = initProbs(kNumStates << 4);
  const posSlot = initProbs(kNumLenToPosStates << kNumPosSlotBits);
  const posDecoders = initProbs(kNumFullDistances - kEndPosModelIndex + 16);
  const align = initProbs(kAlignTableSize);
  const litProbs = initProbs(0x300 << (lc + lp));
  const lenDec = new LenDecoder();
  const repLenDec = new LenDecoder();

  const rc = new RangeDecoder(input);
  const out = new Uint8Array(unpackSize);
  let outPos = 0;
  let state = 0;
  let rep0 = 0;
  let rep1 = 0;
  let rep2 = 0;
  let rep3 = 0;

  while (outPos < unpackSize) {
    const posState = outPos & posMask;
    if (rc.decodeBit(isMatch, (state << 4) + posState) === 0) {
      const prevByte = outPos > 0 ? out[outPos - 1] : 0;
      const litBase = (((outPos & lpMask) << lc) + (prevByte >>> (8 - lc))) * 0x300;
      let symbol = 1;
      if (state >= 7) {
        const matchBytePos = outPos - rep0 - 1;
        let matchByte = matchBytePos >= 0 ? out[matchBytePos] : 0;
        do {
          const matchBit = (matchByte >>> 7) & 1;
          matchByte = (matchByte << 1) & 0xff;
          const bit = rc.decodeBit(litProbs, litBase + ((1 + matchBit) << 8) + symbol);
          symbol = (symbol << 1) | bit;
          if (matchBit !== bit) break;
        } while (symbol < 0x100);
      }
      while (symbol < 0x100) {
        symbol = (symbol << 1) | rc.decodeBit(litProbs, litBase + symbol);
      }
      out[outPos++] = symbol & 0xff;
      state = state < 4 ? 0 : state < 10 ? state - 3 : state - 6;
    } else {
      let len = 0;
      if (rc.decodeBit(isRep, state) === 1) {
        if (rc.decodeBit(isRepG0, state) === 0) {
          if (rc.decodeBit(isRep0Long, (state << 4) + posState) === 0) {
            state = state < 7 ? 9 : 11;
            const src = outPos - rep0 - 1;
            if (src < 0) throw new Error("Некорректная позиция LZMA1");
            out[outPos++] = out[src];
            continue;
          }
        } else {
          let dist: number;
          if (rc.decodeBit(isRepG1, state) === 0) {
            dist = rep1;
          } else {
            if (rc.decodeBit(isRepG2, state) === 0) {
              dist = rep2;
            } else {
              dist = rep3;
              rep3 = rep2;
            }
            rep2 = rep1;
          }
          rep1 = rep0;
          rep0 = dist;
        }
        len = repLenDec.decode(rc, posState) + kMatchMinLen;
        state = state < 7 ? 8 : 11;
      } else {
        rep3 = rep2;
        rep2 = rep1;
        rep1 = rep0;
        len = lenDec.decode(rc, posState) + kMatchMinLen;
        state = state < 7 ? 7 : 10;
        const lenToPos = Math.min(len - kMatchMinLen, kNumLenToPosStates - 1);
        const slot = rc.decodeBitTree(posSlot, lenToPos << kNumPosSlotBits, kNumPosSlotBits);
        if (slot >= kStartPosModelIndex) {
          const footerBits = (slot >> 1) - 1;
          rep0 = (2 | (slot & 1)) << footerBits;
          if (slot < kEndPosModelIndex) {
            rep0 += rc.decodeReverseBitTree(posDecoders, rep0 - slot, footerBits);
          } else {
            rep0 += rc.decodeDirectBits(footerBits - kNumAlignBits) << kNumAlignBits;
            rep0 += rc.decodeReverseBitTree(align, 0, kNumAlignBits);
          }
        } else {
          rep0 = slot;
        }
        if (rep0 === 0xffffffff) break;
      }
      if (rep0 < 0 || outPos - rep0 - 1 < 0) throw new Error("Ошибка дистанции LZMA1");
      for (let i = 0; i < len && outPos < unpackSize; i++) {
        out[outPos] = out[outPos - rep0 - 1];
        outPos++;
      }
    }
  }
  return out;
}

/* ----------------------------- 7z binary parser ----------------------------- */

class ByteCursor {
  buf: Uint8Array;
  pos = 0;

  constructor(buf: Uint8Array) {
    this.buf = buf;
  }

  u8(): number {
    if (this.pos >= this.buf.length) throw new Error("Неожиданный конец заголовка .7z");
    return this.buf[this.pos++];
  }

  u32le(): number {
    if (this.pos + 4 > this.buf.length) throw new Error("Неожиданный конец заголовка .7z");
    const v = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 4).getUint32(0, true);
    this.pos += 4;
    return v;
  }

  u64le(): bigint {
    if (this.pos + 8 > this.buf.length) throw new Error("Неожиданный конец заголовка .7z");
    const v = new DataView(this.buf.buffer, this.buf.byteOffset + this.pos, 8).getBigUint64(0, true);
    this.pos += 8;
    return v;
  }

  bytes(n: number): Uint8Array {
    if (this.pos + n > this.buf.length) throw new Error("Неожиданный конец заголовка .7z");
    const slice = this.buf.subarray(this.pos, this.pos + n);
    this.pos += n;
    return slice;
  }

  skip(n: number) {
    if (this.pos + n > this.buf.length) throw new Error("Неожиданный конец заголовка .7z");
    this.pos += n;
  }

  num(): number {
    const first = this.u8();
    let mask = 0x80;
    let value = 0;
    let shift = 1;
    for (let i = 0; i < 8; i++) {
      if ((first & mask) === 0) {
        return value + (first & (mask - 1)) * shift;
      }
      value += this.u8() * shift;
      shift *= 256;
      mask >>= 1;
    }
    return value;
  }

  allOrBits(count: number): boolean[] {
    if (this.u8() !== 0) return new Array<boolean>(count).fill(true);
    const out: boolean[] = [];
    let b = 0;
    let mask = 0;
    for (let i = 0; i < count; i++) {
      if (mask === 0) {
        b = this.u8();
        mask = 0x80;
      }
      out.push((b & mask) !== 0);
      mask >>= 1;
    }
    return out;
  }

  skipDigests(count: number) {
    const defined = this.allOrBits(count);
    for (let i = 0; i < count; i++) {
      if (defined[i]) this.skip(4);
    }
  }
}

function classifyCodec(codecHex: string, allCodecHexes: string[]): SevenZipCodec {
  if (allCodecHexes.some((c) => c === "06f10701")) return "encrypted";
  if (codecHex === "00") return "copy";
  if (codecHex === "04f71101") return "zstd";
  if (codecHex === "21") return "lzma2";
  if (codecHex === "030101") return "lzma";
  return "other";
}

function hexOf(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("hex");
}

function readPackInfo(c: ByteCursor): { packPos: number; packSizes: number[] } {
  const packPos = c.num();
  const numPack = c.num();
  const packSizes: number[] = [];
  for (;;) {
    const id = c.u8();
    if (id === 0x00) break;
    if (id === 0x09) {
      for (let i = 0; i < numPack; i++) packSizes.push(c.num());
    } else if (id === 0x0a) {
      c.skipDigests(numPack);
    } else {
      throw new Error(`Неизвестный тег PackInfo: 0x${id.toString(16)}`);
    }
  }
  return { packPos, packSizes };
}

interface RawFolder {
  coders: { codecHex: string; props: Uint8Array }[];
  numInStreams: number;
  numOutStreams: number;
  unpackSizes: number[];
}

function readUnpackInfo(c: ByteCursor): RawFolder[] {
  const folders: RawFolder[] = [];
  for (;;) {
    const id = c.u8();
    if (id === 0x00) break;
    if (id === 0x0b) {
      const numFolders = c.num();
      const external = c.u8();
      if (external !== 0) throw new Error("Внешние потоки .7z не поддерживаются");
      for (let fi = 0; fi < numFolders; fi++) {
        const numCoders = c.num();
        const coders: { codecHex: string; props: Uint8Array }[] = [];
        let numIn = 0;
        let numOut = 0;
        for (let ci = 0; ci < numCoders; ci++) {
          const flags = c.u8();
          const idSize = flags & 0x0f;
          const codecHex = hexOf(c.bytes(idSize));
          let inS = 1;
          let outS = 1;
          if ((flags & 0x10) !== 0) {
            inS = c.num();
            outS = c.num();
          }
          numIn += inS;
          numOut += outS;
          let props: Uint8Array = new Uint8Array(0);
          if ((flags & 0x20) !== 0) {
            const pLen = c.num();
            props = c.bytes(pLen);
          }
          coders.push({ codecHex, props });
        }
        const bindPairs = numOut - 1;
        for (let bi = 0; bi < bindPairs; bi++) {
          c.num();
          c.num();
        }
        const numPacked = numIn - bindPairs;
        if (numPacked > 1) {
          for (let pi = 0; pi < numPacked; pi++) c.num();
        }
        folders.push({ coders, numInStreams: numIn, numOutStreams: numOut, unpackSizes: [] });
      }
    } else if (id === 0x0c) {
      for (const f of folders) {
        for (let i = 0; i < f.numOutStreams; i++) {
          f.unpackSizes.push(c.num());
        }
      }
    } else if (id === 0x0a) {
      c.skipDigests(folders.length);
    } else {
      throw new Error(`Неизвестный тег UnpackInfo: 0x${id.toString(16)}`);
    }
  }
  return folders;
}

function readSubStreamsInfo(c: ByteCursor, folders: RawFolder[]): number[][] {
  const numUnpackStreams = folders.map(() => 1);
  let sizesPerFolder: number[][] | null = null;
  for (;;) {
    const id = c.u8();
    if (id === 0x00) break;
    if (id === 0x0d) {
      for (let i = 0; i < folders.length; i++) numUnpackStreams[i] = c.num();
    } else if (id === 0x09) {
      sizesPerFolder = [];
      for (let i = 0; i < folders.length; i++) {
        const cnt = numUnpackStreams[i];
        const total = folders[i].unpackSizes[folders[i].unpackSizes.length - 1] ?? 0;
        const arr: number[] = [];
        let used = 0;
        for (let j = 0; j < cnt - 1; j++) {
          const s = c.num();
          arr.push(s);
          used += s;
        }
        arr.push(Math.max(0, total - used));
        sizesPerFolder.push(arr);
      }
    } else if (id === 0x0a) {
      let unknown = 0;
      for (let i = 0; i < folders.length; i++) {
        if (numUnpackStreams[i] !== 1) unknown += numUnpackStreams[i];
      }
      c.skipDigests(unknown);
    } else {
      throw new Error(`Неизвестный тег SubStreamsInfo: 0x${id.toString(16)}`);
    }
  }
  if (!sizesPerFolder) {
    sizesPerFolder = folders.map((f) => [f.unpackSizes[f.unpackSizes.length - 1] ?? 0]);
  }
  return sizesPerFolder;
}

function readStreamsInfo(c: ByteCursor) {
  let packPos = 0;
  let packSizes: number[] = [];
  let folders: RawFolder[] = [];
  let streamSizes: number[][] = [];
  for (;;) {
    const id = c.u8();
    if (id === 0x00) break;
    if (id === 0x06) {
      const pi = readPackInfo(c);
      packPos = pi.packPos;
      packSizes = pi.packSizes;
    } else if (id === 0x07) {
      folders = readUnpackInfo(c);
    } else if (id === 0x08) {
      streamSizes = readSubStreamsInfo(c, folders);
    } else {
      throw new Error(`Неизвестный тег StreamsInfo: 0x${id.toString(16)}`);
    }
  }
  if (!streamSizes.length && folders.length) {
    streamSizes = folders.map((f) => [f.unpackSizes[f.unpackSizes.length - 1] ?? 0]);
  }
  return { packPos, packSizes, folders, streamSizes };
}

function readFilesInfo(c: ByteCursor): { names: string[]; isEmpty: boolean[] } {
  const numFiles = c.num();
  const names: string[] = new Array<string>(numFiles).fill("");
  let isEmpty: boolean[] = new Array<boolean>(numFiles).fill(false);
  for (;;) {
    const id = c.u8();
    if (id === 0x00) break;
    const size = c.num();
    const start = c.pos;
    if (id === 0x0e) {
      // kEmptyStream
      isEmpty = [];
      let b = 0;
      let mask = 0;
      for (let i = 0; i < numFiles; i++) {
        if (mask === 0) {
          b = c.u8();
          mask = 0x80;
        }
        isEmpty.push((b & mask) !== 0);
        mask >>= 1;
      }
    } else if (id === 0x11) {
      // kName (UTF-16LE NUL-terminated)
      const external = c.u8();
      if (external === 0) {
        const raw = c.bytes(size - 1);
        const decoder = new TextDecoder("utf-16le");
        const decoded = decoder.decode(raw);
        const split = decoded.split("\0");
        for (let i = 0; i < numFiles && i < split.length; i++) {
          names[i] = split[i].replace(/\\/g, "/");
        }
      }
    }
    c.pos = start + size;
  }
  return { names, isEmpty };
}

/** Читает индекс .7z (32 байта начала + заголовок в хвосте) через HTTP Range. */
export async function parse7zArchiveHeader(readRange: RangeReader, archiveSize: number): Promise<SevenZipIndex> {
  if (archiveSize < 32) throw new Error("Файл слишком мал для .7z");
  const head = await readRange(0, 31);
  if (head.length < 32) throw new Error("Не удалось прочитать сигнатуру .7z");
  for (let i = 0; i < 6; i++) {
    if (head[i] !== SEVENZ_SIG[i]) throw new Error("Неверная сигнатура .7z");
  }
  const dv = new DataView(head.buffer, head.byteOffset, head.byteLength);
  const nextOff = Number(dv.getBigUint64(12, true));
  const nextSize = Number(dv.getBigUint64(20, true));
  if (!Number.isSafeInteger(nextOff) || !Number.isSafeInteger(nextSize) || nextSize <= 0 || nextSize > MAX_HEADER_PACK_BYTES) {
    throw new Error("Некорректный заголовок .7z");
  }
  const hdrStart = 32 + nextOff;
  const hdrEnd = hdrStart + nextSize - 1;
  if (hdrEnd >= archiveSize) throw new Error("Заголовок .7z выходит за границу файла");

  let hdrBytes = await readRange(hdrStart, hdrEnd);
  let cursor = new ByteCursor(hdrBytes);
  let tag = cursor.u8();

  if (tag === 0x17) {
    // kEncodedHeader — обычно сжат LZMA1
    const enc = readStreamsInfo(cursor);
    if (!enc.folders.length || !enc.packSizes.length) throw new Error("Пустой EncodedHeader .7z");
    const f = enc.folders[0];
    const pSize = enc.packSizes[0];
    if (pSize <= 0 || pSize > MAX_HEADER_PACK_BYTES) throw new Error("Сжатый заголовок .7z слишком велик");
    const compStart = 32 + enc.packPos;
    const compBytes = await readRange(compStart, compStart + pSize - 1);
    const coder = f.coders[0];
    const unpackSize = f.unpackSizes[0] ?? 0;
    if (coder.codecHex === "030101") {
      hdrBytes = decodeLzma1(coder.props, compBytes, unpackSize);
    } else if (coder.codecHex === "00") {
      hdrBytes = compBytes;
    } else {
      throw new Error(`Сжатие заголовка .7z (0x${coder.codecHex}) не поддерживается`);
    }
    cursor = new ByteCursor(hdrBytes);
    tag = cursor.u8();
  }

  if (tag !== 0x01) throw new Error(`Ожидался kHeader (0x01), получено 0x${tag.toString(16)}`);

  let mainStreams: ReturnType<typeof readStreamsInfo> | null = null;
  let filesInfo: { names: string[]; isEmpty: boolean[] } = { names: [], isEmpty: [] };
  for (;;) {
    const id = cursor.u8();
    if (id === 0x00) break;
    if (id === 0x04) mainStreams = readStreamsInfo(cursor);
    else if (id === 0x05) filesInfo = readFilesInfo(cursor);
    else throw new Error(`Неизвестная секция .7z: 0x${id.toString(16)}`);
  }

  if (!mainStreams) {
    return { archiveSize, codec: "other", streamable: false, folders: [], files: [] };
  }

  const folders: SevenZipFolderInfo[] = [];
  let absPackPos = 32 + mainStreams.packPos;
  for (let i = 0; i < mainStreams.folders.length; i++) {
    const rf = mainStreams.folders[i];
    const pSize = mainStreams.packSizes[i] ?? 0;
    const uSize = rf.unpackSizes[rf.unpackSizes.length - 1] ?? 0;
    const hexes = rf.coders.map((c) => c.codecHex);
    const codec = classifyCodec(hexes[0] ?? "", hexes);
    const ratio = uSize > 0 ? pSize / uSize : 0;
    folders.push({ index: i, packOffset: absPackPos, packSize: pSize, unpackSize: uSize, ratio, codec });
    absPackPos += pSize;
  }

  // Сопоставляем непустые имена файлов со streamSizes внутри каждого folder
  const nonEmptyNames: string[] = [];
  for (let i = 0; i < filesInfo.names.length; i++) {
    if (!filesInfo.isEmpty[i]) nonEmptyNames.push(filesInfo.names[i]);
  }

  const files: SevenZipFileInfo[] = [];
  let nameIdx = 0;
  for (let fi = 0; fi < folders.length; fi++) {
    const folder = folders[fi];
    const sizes = mainStreams.streamSizes[fi] ?? [];
    let offInFolder = 0;
    for (let si = 0; si < sizes.length; si++) {
      const fSize = sizes[si];
      const name = nonEmptyNames[nameIdx++] ?? `file_${nameIdx}`;
      const isCopy = folder.codec === "copy";
      const isRawZstd = folder.codec === "zstd" && folder.ratio >= 0.9;
      const packStart = isCopy
        ? folder.packOffset + offInFolder
        : folder.packOffset + Math.floor(offInFolder * Math.min(1, folder.ratio));
      const packEnd = isCopy
        ? Math.min(folder.packOffset + folder.packSize, packStart + fSize)
        : Math.min(folder.packOffset + folder.packSize, folder.packOffset + Math.ceil((offInFolder + fSize) * Math.max(0.95, folder.ratio)) + 512 * 1024);
      const streamable = (isCopy || isRawZstd) && AUDIO_EXT_RE.test(name) && fSize > 0;
      files.push({
        name,
        size: fSize,
        folderIndex: fi,
        offsetInFolder: offInFolder,
        packStart,
        packEnd,
        codec: folder.codec,
        streamable,
      });
      offInFolder += fSize;
    }
  }

  const primaryCodec: SevenZipCodec = folders[0]?.codec ?? "other";
  const streamable = files.some((f) => f.streamable);
  return { archiveSize, codec: primaryCodec, streamable, folders, files };
}

/* --------------------- ZSTD RAW_BLOCK stripper + FLAC/MP3 sync --------------------- */

/** Ищет цепочку из двух подряд RAW-блоков ZSTD по 131 072 байта (маркер 00 00 10). */
export function findZstdRawSync(buf: Buffer, from = 0): number {
  const sig = Buffer.from(ZSTD_RAW_HEADER);
  let pos = from;
  while (pos + ZSTD_MAX_BLOCK + 6 <= buf.length) {
    const idx = buf.indexOf(sig, pos);
    if (idx === -1) return -1;
    const next = idx + 3 + ZSTD_MAX_BLOCK;
    if (next + 3 <= buf.length && buf[next] === 0x00 && buf[next + 1] === 0x00 && buf[next + 2] === 0x10) {
      return idx;
    }
    pos = idx + 1;
  }
  return -1;
}

export interface ZstdStripResult {
  raw: Buffer;
  /** Сколько байт исходного буфера потреблено (следующее смещение = baseOffset + consumed). */
  consumed: number;
  /** Наткнулись на сжатый (COMP) блок — следующий запрос должен пересинхронизироваться. */
  hitComp: boolean;
  /** Итоговое смещение первого целого блока в buf (если sync=true). */
  syncedAt: number;
}

/**
 * Срезает 3-байтовые заголовки RAW/RLE блоков ZSTD, отдавая чистый несжатый аудиопоток.
 * Никогда не возвращает обрезанный блок, чтобы nextPackOffset всегда попадал точно на границу блока!
 */
export function stripZstdRawBlocks(buf: Buffer, sync: boolean): ZstdStripResult {
  let p = sync ? findZstdRawSync(buf, 0) : 0;
  if (p < 0) return { raw: Buffer.alloc(0), consumed: buf.length, hitComp: true, syncedAt: -1 };
  const syncedAt = p;
  const chunks: Buffer[] = [];
  let hitComp = false;

  while (p + 3 <= buf.length) {
    const bh = buf[p] | (buf[p + 1] << 8) | (buf[p + 2] << 16);
    const last = bh & 1;
    const btype = (bh >> 1) & 3;
    const bsize = bh >> 3;
    if (btype === 0) {
      // RAW block
      if (bsize === 0 || bsize > ZSTD_MAX_BLOCK) {
        hitComp = true;
        break;
      }
      if (p + 3 + bsize > buf.length) break; // ждём следующий чанк с началом этого же блока
      chunks.push(buf.subarray(p + 3, p + 3 + bsize));
      p += 3 + bsize;
    } else if (btype === 1) {
      // RLE block
      if (bsize === 0 || bsize > ZSTD_MAX_BLOCK || p + 4 > buf.length) break;
      chunks.push(Buffer.alloc(bsize, buf[p + 3]));
      p += 4;
    } else if (btype === 2) {
      // COMP block — пропускаем и сигнализируем о пересинхронизации
      hitComp = true;
      p += 3 + bsize;
      break;
    } else {
      hitComp = true;
      break;
    }
    if (last) {
      hitComp = true;
      break;
    }
  }

  return {
    raw: chunks.length ? Buffer.concat(chunks) : Buffer.alloc(0),
    consumed: p,
    hitComp,
    syncedAt,
  };
}

/* ----------------------------- FLAC frame sync & header ----------------------------- */

function flacCrc8(data: Uint8Array, start: number, end: number): number {
  let crc = 0;
  for (let i = start; i < end; i++) {
    crc ^= data[i];
    for (let b = 0; b < 8; b++) {
      crc = (crc & 0x80) !== 0 ? ((crc << 1) ^ 0x07) & 0xff : (crc << 1) & 0xff;
    }
  }
  return crc;
}

function readUtf8IntEnd(buf: Uint8Array, i: number): number {
  if (i >= buf.length) return -1;
  const b0 = buf[i];
  let n = 0;
  if (b0 < 0x80) n = 0;
  else if ((b0 & 0xe0) === 0xc0) n = 1;
  else if ((b0 & 0xf0) === 0xe0) n = 2;
  else if ((b0 & 0xf8) === 0xf0) n = 3;
  else if ((b0 & 0xfc) === 0xf8) n = 4;
  else if ((b0 & 0xfe) === 0xfc) n = 5;
  else if (b0 === 0xfe) n = 6;
  else return -1;
  const end = i + 1 + n;
  if (end >= buf.length) return -1;
  for (let k = i + 1; k < end; k++) {
    if ((buf[k] & 0xc0) !== 0x80) return -1;
  }
  return end;
}

const FLAC_SR_MAP: Record<number, number> = {
  1: 88200, 2: 176400, 3: 192000, 4: 8000, 5: 16000, 6: 22050,
  7: 24000, 8: 32000, 9: 44100, 10: 48000, 11: 96000,
};
const FLAC_BPS_MAP: Record<number, number> = { 1: 8, 2: 12, 4: 16, 5: 20, 6: 24 };
const FLAC_BS_MAP: Record<number, number> = {
  1: 192, 2: 576, 3: 1152, 4: 2304, 5: 4608, 8: 256, 9: 512,
  10: 1024, 11: 2048, 12: 4096, 13: 8192, 14: 16384, 15: 32768,
};

export interface FlacSyncInfo {
  offset: number;
  header: Buffer; // 42 байта fLaC + STREAMINFO
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  blockSize: number;
}

export function findFlacFrameAndHeader(raw: Buffer): FlacSyncInfo | null {
  for (let i = 0; i + 16 < raw.length; i++) {
    if (raw[i] !== 0xff || (raw[i + 1] & 0xfe) !== 0xf8) continue;
    const bsCode = (raw[i + 2] >> 4) & 0x0f;
    const srCode = raw[i + 2] & 0x0f;
    const chCode = (raw[i + 3] >> 4) & 0x0f;
    const bpsCode = (raw[i + 3] >> 1) & 0x07;
    if ((raw[i + 3] & 1) !== 0) continue;
    const blockSize = FLAC_BS_MAP[bsCode];
    const sampleRate = FLAC_SR_MAP[srCode];
    const bitsPerSample = FLAC_BPS_MAP[bpsCode];
    if (!blockSize || !sampleRate || !bitsPerSample) continue;
    if (chCode > 7 && chCode !== 8 && chCode !== 9 && chCode !== 10) continue;
    const channels = chCode <= 7 ? chCode + 1 : 2;
    const crcPos = readUtf8IntEnd(raw, i + 4);
    if (crcPos < 0 || crcPos >= raw.length) continue;
    if (flacCrc8(raw, i, crcPos) !== raw[crcPos]) continue;

    // 42-байтовый fLaC + STREAMINFO (is_last=1, type=0, length=34)
    const header = Buffer.alloc(42);
    header.write("fLaC", 0, "ascii");
    header[4] = 0x80;
    header[5] = 0x00;
    header[6] = 0x00;
    header[7] = 0x22;
    header.writeUInt16BE(blockSize, 8);
    header.writeUInt16BE(blockSize, 10);
    // sampleRate (20b) | (channels-1) (3b) | (bps-1) (5b) | totalSamples (36b = 0)
    const packed = (BigInt(sampleRate) << 44n) | (BigInt(channels - 1) << 41n) | (BigInt(bitsPerSample - 1) << 36n);
    header.writeBigUInt64BE(packed, 18);
    return { offset: i, header, sampleRate, channels, bitsPerSample, blockSize };
  }
  return null;
}

export function findMp3FrameOffset(raw: Buffer): number {
  const BITRATES = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0];
  const SRS = [44100, 48000, 32000, 0];
  for (let i = 0; i + 4 < raw.length; i++) {
    if (raw[i] !== 0xff || (raw[i + 1] & 0xe0) !== 0xe0) continue;
    const version = (raw[i + 1] >> 3) & 3;
    const layer = (raw[i + 1] >> 1) & 3;
    if (version !== 3 || layer !== 1) continue; // MPEG1 Layer III
    const br = BITRATES[(raw[i + 2] >> 4) & 0xf];
    const sr = SRS[(raw[i + 2] >> 2) & 3];
    const pad = (raw[i + 2] >> 1) & 1;
    if (!br || !sr) continue;
    const frameLen = Math.floor((144 * br * 1000) / sr) + pad;
    const next = i + frameLen;
    if (next + 2 < raw.length && raw[next] === 0xff && (raw[next + 1] & 0xe6) === 0xe2) {
      return i;
    }
  }
  return -1;
}
