import zlib from "node:zlib";
import {
  type ImportPreset,
  MAX_IMPORT_COLUMNS,
  MAX_IMPORT_ROWS,
  MAX_XLSX_UNCOMPRESSED_BYTES,
} from "@/features/import-export/contracts";
import { ApiError } from "@/lib/api-error";

export const MAX_XLSX_ENTRIES = 500;
export const MAX_XLSX_ENTRY_UNCOMPRESSED_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_XLSX_COMPRESSION_RATIO = 200;
const MAX_XLSX_COLUMNS = 16_384; // Excel XFD column ceiling
const FEED_CHUNK_BYTES = 4096;

interface ZipEntryMeta {
  fileName: string;
  lowerName: string;
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  dataOffset: number;
}

export interface ParsedXlsxSheet {
  sheetName: string;
  matrix: unknown[][];
}

function isValidXmlCodePoint(codePoint: number): boolean {
  if (!Number.isInteger(codePoint) || codePoint <= 0 || codePoint > 0x10ffff) {
    return false;
  }
  if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
    return false;
  }
  return true;
}

/**
 * Single-pass XML entity decoder; never expands recursively or resolves custom DTD entities.
 */
export function decodeXmlEntities(text: string): string {
  if (!text.includes("&")) return text;
  return text.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (full, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          if (entity.startsWith("#x") || entity.startsWith("#X")) {
            const code = Number.parseInt(entity.slice(2), 16);
            return isValidXmlCodePoint(code)
              ? String.fromCodePoint(code)
              : full;
          }
          if (entity.startsWith("#")) {
            const code = Number.parseInt(entity.slice(1), 10);
            return isValidXmlCodePoint(code)
              ? String.fromCodePoint(code)
              : full;
          }
          return full;
        }
      }
    }
  );
}

function assertSafeXml(xml: string, entryName: string): void {
  if (xml.includes("\0")) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX XML",
      detail: `XLSX entry "${entryName}" contains invalid NUL bytes.`,
    });
  }
  if (/<!\s*(?:DOCTYPE|ENTITY|ELEMENT|ATTLIST|NOTATION)\b/i.test(xml)) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Unsafe XLSX XML",
      detail: `XLSX entry "${entryName}" contains prohibited DTD/XXE declarations.`,
    });
  }
}

interface XmlVisitor {
  onOpenTag?: (
    localName: string,
    attrs: Map<string, string>,
    selfClosing: boolean
  ) => void;
  onCloseTag?: (localName: string) => void;
  onText?: (decodedText: string) => void;
}

function parseXmlAttributes(rawAttrs: string): Map<string, string> {
  const attrs = new Map<string, string>();
  const len = rawAttrs.length;
  let i = 0;

  while (i < len) {
    while (i < len && /\s/.test(rawAttrs[i]!)) i += 1;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && rawAttrs[i] !== "=" && !/\s/.test(rawAttrs[i]!)) {
      i += 1;
    }
    const attrName = rawAttrs.slice(nameStart, i);
    while (i < len && /\s/.test(rawAttrs[i]!)) i += 1;
    if (i >= len || rawAttrs[i] !== "=") continue;
    i += 1; // skip '='
    while (i < len && /\s/.test(rawAttrs[i]!)) i += 1;
    if (i >= len) break;

    const quote = rawAttrs[i];
    if (quote !== '"' && quote !== "'") {
      // Unquoted token fallback
      const valStart = i;
      while (i < len && !/\s/.test(rawAttrs[i]!)) i += 1;
      if (attrName) {
        attrs.set(attrName, decodeXmlEntities(rawAttrs.slice(valStart, i)));
      }
      continue;
    }

    i += 1;
    const valEnd = rawAttrs.indexOf(quote, i);
    if (valEnd === -1) break;
    const val = decodeXmlEntities(rawAttrs.slice(i, valEnd));
    i = valEnd + 1;

    if (attrName) {
      attrs.set(attrName, val);
    }
  }

  return attrs;
}

function getAttr(attrs: Map<string, string>, name: string): string | undefined {
  const exact = attrs.get(name);
  if (exact !== undefined) return exact;
  const suffix = `:${name}`;
  for (const [k, v] of attrs.entries()) {
    if (k.endsWith(suffix)) return v;
  }
  return undefined;
}

function stripNamespacePrefix(name: string): string {
  const colonIdx = name.indexOf(":");
  return colonIdx >= 0 ? name.slice(colonIdx + 1) : name;
}

/**
 * Linear-time O(N) XML scanner avoiding regex backtracking/ReDoS on large worksheets.
 */
function visitXml(xml: string, visitor: XmlVisitor): void {
  let pos = 0;
  const len = xml.length;

  while (pos < len) {
    const lt = xml.indexOf("<", pos);
    if (lt === -1) {
      if (pos < len && visitor.onText) {
        visitor.onText(decodeXmlEntities(xml.slice(pos)));
      }
      break;
    }

    if (lt > pos && visitor.onText) {
      visitor.onText(decodeXmlEntities(xml.slice(pos, lt)));
    }

    if (xml.startsWith("<!--", lt)) {
      const endComment = xml.indexOf("-->", lt + 4);
      if (endComment === -1) {
        throw new ApiError({
          status: 400,
          code: "XLSX_PARSE_ERROR",
          title: "XLSX Parse Error",
          detail: "Malformed XML comment inside .xlsx archive.",
        });
      }
      pos = endComment + 3;
      continue;
    }

    if (xml.startsWith("<![CDATA[", lt)) {
      const endCdata = xml.indexOf("]]>", lt + 9);
      if (endCdata === -1) {
        throw new ApiError({
          status: 400,
          code: "XLSX_PARSE_ERROR",
          title: "XLSX Parse Error",
          detail: "Malformed CDATA section inside .xlsx archive.",
        });
      }
      if (visitor.onText) {
        visitor.onText(xml.slice(lt + 9, endCdata));
      }
      pos = endCdata + 3;
      continue;
    }

    if (xml.startsWith("<?", lt)) {
      const endPi = xml.indexOf("?>", lt + 2);
      if (endPi === -1) {
        throw new ApiError({
          status: 400,
          code: "XLSX_PARSE_ERROR",
          title: "XLSX Parse Error",
          detail: "Malformed XML processing instruction inside .xlsx archive.",
        });
      }
      pos = endPi + 2;
      continue;
    }

    const gt = xml.indexOf(">", lt + 1);
    if (gt === -1) {
      throw new ApiError({
        status: 400,
        code: "XLSX_PARSE_ERROR",
        title: "XLSX Parse Error",
        detail: "Unterminated XML tag inside .xlsx archive.",
      });
    }

    const rawTag = xml.slice(lt + 1, gt).trim();
    pos = gt + 1;

    if (!rawTag) continue;

    if (rawTag.startsWith("/")) {
      const closeName = stripNamespacePrefix(rawTag.slice(1).trim());
      if (visitor.onCloseTag) {
        visitor.onCloseTag(closeName);
      }
      continue;
    }

    const selfClosing = rawTag.endsWith("/");
    const body = selfClosing ? rawTag.slice(0, -1).trimEnd() : rawTag;
    let splitIdx = 0;
    while (splitIdx < body.length && !/\s/.test(body[splitIdx]!)) {
      splitIdx += 1;
    }

    const rawName = body.slice(0, splitIdx);
    const localName = stripNamespacePrefix(rawName);
    const attrSlice = splitIdx < body.length ? body.slice(splitIdx + 1) : "";
    const attrs = attrSlice ? parseXmlAttributes(attrSlice) : new Map<string, string>();

    if (visitor.onOpenTag) {
      visitor.onOpenTag(localName, attrs, selfClosing);
    }
    if (selfClosing && visitor.onCloseTag) {
      visitor.onCloseTag(localName);
    }
  }
}

/**
 * Validates PKZIP structure strictly (fail-closed) before any inflation occurs:
 * - Requires PK container header & matching EOCD (0x06054b50) reaching EOF
 * - Rejects `totalEntries < 1`, `totalEntries > 500`, multi-disk archives,
 *   or `cdOffset + cdSize !== eocdOffset` (catches `extraBytes > 0` / shifted offsets)
 * - Strictly requires valid `0x02014b50` Central Directory signatures & bounds (never `break`s)
 * - Enforces declared size ceilings (<= 25 MB/entry, <= 50 MB total, <= 200:1 ratio)
 * - Validates Local File Header (`0x04034b50`) bounds & supported methods (`0`, `8`)
 */
function indexSafeZipEntries(buffer: Buffer): ZipEntryMeta[] {
  if (
    buffer.length < 22 ||
    buffer[0] !== 0x50 ||
    buffer[1] !== 0x4b ||
    !(
      (buffer[2] === 0x03 && buffer[3] === 0x04) ||
      (buffer[2] === 0x05 && buffer[3] === 0x06)
    )
  ) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX Format",
      detail: "Uploaded .xlsx file does not have a valid ZIP container signature.",
    });
  }

  const searchStart = Math.max(0, buffer.length - 65_557);
  let eocdOffset = -1;
  for (let i = buffer.length - 22; i >= searchStart; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      const commentLen = buffer.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buffer.length) {
        eocdOffset = i;
        break;
      }
    }
  }

  if (eocdOffset === -1) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX Format",
      detail: "Corrupted .xlsx archive (missing ZIP end-of-central-directory).",
    });
  }

  const diskNumber = buffer.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = buffer.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = buffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = buffer.readUInt16LE(eocdOffset + 10);
  const cdSize = buffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = buffer.readUInt32LE(eocdOffset + 16);

  if (
    diskNumber !== 0 ||
    cdStartDisk !== 0 ||
    (entriesOnDisk !== 0 && entriesOnDisk !== totalEntries)
  ) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX Format",
      detail: "Multi-disk or corrupted ZIP archives are not supported.",
    });
  }

  if (totalEntries < 1) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX Format",
      detail: "Corrupted .xlsx archive (ZIP central directory contains zero entries).",
    });
  }

  if (
    totalEntries === 0xffff ||
    cdOffset === 0xffffffff ||
    cdSize === 0xffffffff ||
    totalEntries > MAX_XLSX_ENTRIES
  ) {
    throw new ApiError({
      status: 413,
      code: "PAYLOAD_TOO_LARGE",
      title: "Archive Rejected",
      detail: "XLSX archive exceeds safe entry count or size bounds.",
    });
  }

  if (
    cdSize === 0 ||
    cdOffset >= eocdOffset ||
    cdOffset + cdSize !== eocdOffset
  ) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX Format",
      detail: "Corrupted .xlsx archive (Central Directory offset/size mismatch).",
    });
  }

  const cdEnd = eocdOffset;
  let cursor = cdOffset;
  let totalDeclaredUncompressed = 0;
  const entries: ZipEntryMeta[] = [];
  const seenLowerPaths = new Set<string>();

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (cursor + 46 > cdEnd) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Format",
        detail: "Corrupted .xlsx archive (truncated Central Directory entry).",
      });
    }

    const sig = buffer.readUInt32LE(cursor);
    if (sig !== 0x02014b50) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Format",
        detail: "Corrupted .xlsx archive (invalid Central Directory signature).",
      });
    }

    const flags = buffer.readUInt16LE(cursor + 8);
    const compressionMethod = buffer.readUInt16LE(cursor + 10);
    const compressedSize = buffer.readUInt32LE(cursor + 20);
    const uncompressedSize = buffer.readUInt32LE(cursor + 24);
    const fileNameLen = buffer.readUInt16LE(cursor + 28);
    const extraLen = buffer.readUInt16LE(cursor + 30);
    const commentLen = buffer.readUInt16LE(cursor + 32);
    const localHeaderOffset = buffer.readUInt32LE(cursor + 42);

    const nextCursor = cursor + 46 + fileNameLen + extraLen + commentLen;
    if (nextCursor > cdEnd) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Format",
        detail: "Corrupted .xlsx archive (Central Directory entry exceeds bounds).",
      });
    }

    const rawFileName = buffer.toString(
      "utf8",
      cursor + 46,
      cursor + 46 + fileNameLen
    );
    if (rawFileName.includes("\0") || rawFileName.split(/[\\/]/).includes("..")) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Format",
        detail: "Invalid archive entry path in .xlsx file.",
      });
    }

    if (
      localHeaderOffset + 30 > cdOffset ||
      buffer.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Format",
        detail: "Corrupted .xlsx archive (invalid Local File Header offset or signature).",
      });
    }

    if (
      compressedSize === 0xffffffff ||
      uncompressedSize === 0xffffffff ||
      uncompressedSize > MAX_XLSX_ENTRY_UNCOMPRESSED_BYTES
    ) {
      throw new ApiError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        title: "Zip-Bomb Protection Triggered",
        detail: "XLSX entry uncompressed size exceeds safety ceiling.",
      });
    }

    if (
      uncompressedSize > 1_000_000 &&
      compressedSize > 0 &&
      uncompressedSize / compressedSize > MAX_XLSX_COMPRESSION_RATIO
    ) {
      throw new ApiError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        title: "Zip-Bomb Protection Triggered",
        detail: "XLSX archive compression ratio exceeds safety ceiling.",
      });
    }

    totalDeclaredUncompressed += uncompressedSize;
    if (totalDeclaredUncompressed > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new ApiError({
        status: 413,
        code: "PAYLOAD_TOO_LARGE",
        title: "Zip-Bomb Protection Triggered",
        detail: "XLSX total uncompressed content exceeds the 50 MB safety ceiling.",
      });
    }

    if ((flags & 0x0001) !== 0) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Encrypted XLSX Unsupported",
        detail: "Encrypted or password-protected .xlsx files are not supported.",
      });
    }

    if (compressionMethod !== 0 && compressionMethod !== 8) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Unsupported Compression Method",
        detail: `XLSX entry "${rawFileName}" uses unsupported ZIP compression method (${compressionMethod}).`,
      });
    }

    const localFileNameLen = buffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buffer.readUInt16LE(localHeaderOffset + 28);
    const dataOffset = localHeaderOffset + 30 + localFileNameLen + localExtraLen;

    if (dataOffset + compressedSize > cdOffset) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Format",
        detail: "Corrupted .xlsx archive (entry payload extends past Central Directory).",
      });
    }

    if (
      (compressionMethod === 0 && compressedSize !== uncompressedSize) ||
      (compressionMethod === 8 && compressedSize === 0 && uncompressedSize > 0)
    ) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Format",
        detail: "Corrupted .xlsx archive (inconsistent compressed/uncompressed sizes).",
      });
    }

    const normalizedName = rawFileName.replace(/\\/g, "/").replace(/^\/+/, "");
    const lowerName = normalizedName.toLowerCase();
    if (seenLowerPaths.has(lowerName)) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Format",
        detail: `Duplicate archive entry "${normalizedName}" in .xlsx file.`,
      });
    }
    seenLowerPaths.add(lowerName);

    entries.push({
      fileName: normalizedName,
      lowerName,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      dataOffset,
    });

    cursor = nextCursor;
  }

  if (cursor !== cdEnd) {
    throw new ApiError({
      status: 400,
      code: "INVALID_FILE_FORMAT",
      title: "Invalid XLSX Format",
      detail: "Corrupted .xlsx archive (Central Directory size mismatch).",
    });
  }

  return entries;
}

/**
 * Inflates a single ZIP entry with streaming chunk-by-chunk byte accounting,
 * destroying the `zlib.createInflateRaw()` stream immediately if actual inflated
 * bytes exceed 25 MB for this entry or 50 MB cumulative across the archive.
 */
async function inflateZipEntryBounded(
  archiveBuffer: Buffer,
  entry: ZipEntryMeta,
  state: { totalInflatedBytes: number },
  retainContent: boolean
): Promise<Buffer | null> {
  const payload = archiveBuffer.subarray(
    entry.dataOffset,
    entry.dataOffset + entry.compressedSize
  );

  if (entry.compressionMethod === 0) {
    if (payload.length > MAX_XLSX_ENTRY_UNCOMPRESSED_BYTES) {
      throw new ApiError({
        status: 400,
        code: "FILE_TOO_LARGE",
        title: "Zip-Bomb Protection Triggered",
        detail: `XLSX entry "${entry.fileName}" exceeds the 25 MB decompressed limit.`,
      });
    }
    state.totalInflatedBytes += payload.length;
    if (state.totalInflatedBytes > MAX_XLSX_UNCOMPRESSED_BYTES) {
      throw new ApiError({
        status: 400,
        code: "FILE_TOO_LARGE",
        title: "Zip-Bomb Protection Triggered",
        detail: "XLSX total decompressed content exceeds the 50 MB safety limit.",
      });
    }
    return retainContent ? Buffer.from(payload) : null;
  }

  if (payload.length === 0) {
    return retainContent ? Buffer.alloc(0) : null;
  }

  return new Promise<Buffer | null>((resolve, reject) => {
    const inflate = zlib.createInflateRaw({ chunkSize: 16 * 1024 });
    const chunks: Buffer[] = [];
    let entryBytes = 0;
    let settled = false;

    const fail = (err: ApiError) => {
      if (settled) return;
      settled = true;
      if (!inflate.destroyed) {
        inflate.destroy();
      }
      reject(err);
    };

    inflate.on("data", (chunk: Buffer) => {
      if (settled) return;
      entryBytes += chunk.length;
      state.totalInflatedBytes += chunk.length;

      if (entryBytes > MAX_XLSX_ENTRY_UNCOMPRESSED_BYTES) {
        fail(
          new ApiError({
            status: 400,
            code: "FILE_TOO_LARGE",
            title: "Zip-Bomb Protection Triggered",
            detail: `XLSX entry "${entry.fileName}" actual decompressed size exceeds the 25 MB limit.`,
          })
        );
        return;
      }

      if (state.totalInflatedBytes > MAX_XLSX_UNCOMPRESSED_BYTES) {
        fail(
          new ApiError({
            status: 400,
            code: "FILE_TOO_LARGE",
            title: "Zip-Bomb Protection Triggered",
            detail: "XLSX total actual decompressed size exceeds the 50 MB limit.",
          })
        );
        return;
      }

      if (retainContent) {
        chunks.push(chunk);
      }
    });

    inflate.on("end", () => {
      if (settled) return;
      settled = true;
      resolve(retainContent ? Buffer.concat(chunks, entryBytes) : null);
    });

    inflate.on("error", () => {
      fail(
        new ApiError({
          status: 400,
          code: "XLSX_PARSE_ERROR",
          title: "XLSX Parse Error",
          detail: `Corrupted compressed stream for XLSX entry "${entry.fileName}".`,
        })
      );
    });

    let offset = 0;
    const pump = () => {
      while (offset < payload.length && !settled && !inflate.destroyed) {
        const end = Math.min(offset + FEED_CHUNK_BYTES, payload.length);
        const canContinue = inflate.write(payload.subarray(offset, end));
        offset = end;
        if (!canContinue) {
          inflate.once("drain", pump);
          return;
        }
      }
      if (!settled && !inflate.destroyed) {
        inflate.end();
      }
    };

    pump();
  });
}

function resolveWorkbookTarget(target: string): string | null {
  const normalized = target.replace(/\\/g, "/").trim();
  if (!normalized) return null;
  const parts = normalized.startsWith("/")
    ? normalized.slice(1).split("/")
    : ["xl", ...normalized.split("/")];

  const resolved: string[] = [];
  for (const seg of parts) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (resolved.length === 0) return null;
      resolved.pop();
      continue;
    }
    resolved.push(seg);
  }
  return resolved.join("/").toLowerCase();
}

interface WorkbookSheetRef {
  name: string;
  rId: string;
  sheetId: string;
}

function parseWorkbookXml(xml: string): {
  is1904: boolean;
  sheets: WorkbookSheetRef[];
} {
  assertSafeXml(xml, "xl/workbook.xml");
  let is1904 = false;
  const sheets: WorkbookSheetRef[] = [];

  visitXml(xml, {
    onOpenTag(name, attrs) {
      if (name === "workbookPr") {
        const d1904 = attrs.get("date1904");
        if (d1904 === "1" || d1904?.toLowerCase() === "true") {
          is1904 = true;
        }
      } else if (name === "sheet") {
        const sheetName = attrs.get("name")?.trim();
        const rId = getAttr(attrs, "id") ?? "";
        const sheetId = attrs.get("sheetId") ?? "";
        if (sheetName) {
          sheets.push({ name: sheetName, rId, sheetId });
        }
      }
    },
  });

  return { is1904, sheets };
}

function parseWorkbookRelsXml(xml: string): Map<string, string> {
  assertSafeXml(xml, "xl/_rels/workbook.xml.rels");
  const rels = new Map<string, string>();

  visitXml(xml, {
    onOpenTag(name, attrs) {
      if (name === "Relationship") {
        const id = attrs.get("Id");
        const target = attrs.get("Target");
        if (id && target) {
          const resolved = resolveWorkbookTarget(target);
          if (resolved) {
            rels.set(id, resolved);
          }
        }
      }
    },
  });

  return rels;
}

function isBuiltInDateFmt(numFmtId: number): boolean {
  return (
    (numFmtId >= 14 && numFmtId <= 22) ||
    (numFmtId >= 45 && numFmtId <= 47) ||
    (numFmtId >= 27 && numFmtId <= 36) ||
    (numFmtId >= 50 && numFmtId <= 58)
  );
}

function isDateFormatCode(formatCode: string): boolean {
  // Strip quoted literals, [color/locale] sections, and backslash escapes
  const stripped = formatCode
    .replace(/"[^"]*"/g, "")
    .replace(/\[[^\]]*\]/g, "")
    .replace(/\\./g, "");
  return /(?:y+|d+|h+|s+|m{2,})/i.test(stripped);
}

function parseStylesXmlDateStyleIndices(xml: string): Set<number> {
  assertSafeXml(xml, "xl/styles.xml");
  const customDateFmtIds = new Set<number>();
  const dateStyleIndices = new Set<number>();
  let inCellXfs = false;
  let xfIndex = 0;

  visitXml(xml, {
    onOpenTag(name, attrs, selfClosing) {
      if (name === "numFmt") {
        const idRaw = attrs.get("numFmtId");
        const code = attrs.get("formatCode");
        if (idRaw && code) {
          const id = Number.parseInt(idRaw, 10);
          if (Number.isFinite(id) && isDateFormatCode(code)) {
            customDateFmtIds.add(id);
          }
        }
      } else if (name === "cellXfs" && !selfClosing) {
        inCellXfs = true;
        xfIndex = 0;
      } else if (name === "xf" && inCellXfs) {
        const fmtIdRaw = attrs.get("numFmtId");
        const applyFmt = attrs.get("applyNumberFormat");
        if (fmtIdRaw && applyFmt !== "0") {
          const fmtId = Number.parseInt(fmtIdRaw, 10);
          if (
            Number.isFinite(fmtId) &&
            fmtId > 0 &&
            (isBuiltInDateFmt(fmtId) || customDateFmtIds.has(fmtId))
          ) {
            dateStyleIndices.add(xfIndex);
          }
        }
        xfIndex += 1;
      }
    },
    onCloseTag(name) {
      if (name === "cellXfs") {
        inCellXfs = false;
      }
    },
  });

  return dateStyleIndices;
}

function parseSharedStringsXml(xml: string): string[] {
  assertSafeXml(xml, "xl/sharedStrings.xml");
  const strings: string[] = [];
  let inSi = false;
  let rPhDepth = 0;
  let inT = false;
  let currentText = "";

  visitXml(xml, {
    onOpenTag(name, _attrs, selfClosing) {
      if (name === "si" && !selfClosing) {
        inSi = true;
        currentText = "";
      } else if (name === "rPh" && inSi && !selfClosing) {
        rPhDepth += 1;
      } else if (name === "t" && inSi && rPhDepth === 0 && !selfClosing) {
        inT = true;
      }
    },
    onText(text) {
      if (inT && rPhDepth === 0) {
        currentText += text;
      }
    },
    onCloseTag(name) {
      if (name === "t") {
        inT = false;
      } else if (name === "rPh" && rPhDepth > 0) {
        rPhDepth -= 1;
      } else if (name === "si" && inSi) {
        strings.push(currentText);
        inSi = false;
        currentText = "";
      }
    },
  });

  return strings;
}

function columnRefToZeroBasedIndex(cellRef: string): number | null {
  let col = 0;
  let foundLetter = false;
  for (let i = 0; i < cellRef.length; i += 1) {
    const code = cellRef.charCodeAt(i);
    if (code >= 65 && code <= 90) {
      foundLetter = true;
      col = col * 26 + (code - 64);
    } else if (code >= 97 && code <= 122) {
      foundLetter = true;
      col = col * 26 + (code - 96);
    } else {
      break;
    }
    if (col > MAX_XLSX_COLUMNS) {
      throw new ApiError({
        status: 400,
        code: "INVALID_FILE_FORMAT",
        title: "Invalid XLSX Column Reference",
        detail: `Worksheet cell reference "${cellRef}" exceeds maximum supported columns.`,
      });
    }
  }
  return foundLetter ? col - 1 : null;
}

function excelSerialToDate(serial: number, is1904: boolean): Date | null {
  if (!Number.isFinite(serial) || serial <= 0 || serial >= 2_958_466) {
    return null;
  }
  const baseUtc = is1904
    ? Date.UTC(1904, 0, 1)
    : serial < 61
      ? Date.UTC(1899, 11, 31)
      : Date.UTC(1899, 11, 30);
  const dt = new Date(baseUtc + Math.round(serial * 86_400_000));
  return Number.isNaN(dt.getTime()) ? null : dt;
}

function parseWorksheetXml(
  xml: string,
  entryName: string,
  sharedStrings: readonly string[],
  dateStyleIndices: ReadonlySet<number>,
  is1904: boolean
): unknown[][] {
  assertSafeXml(xml, entryName);
  const matrix: unknown[][] = [];

  let inRow = false;
  let rowCells: unknown[] = [];
  let rowHasValue = false;
  let nextColIdx = 0;

  let inCell = false;
  let cellType = "n";
  let cellColIdx = 0;
  let cellStyleIdx: number | null = null;
  let cellValueText = "";
  let cellInlineText = "";

  let inV = false;
  let inIs = false;
  let inIsT = false;
  let rPhDepth = 0;

  visitXml(xml, {
    onOpenTag(name, attrs, selfClosing) {
      if (name === "row" && !selfClosing) {
        inRow = true;
        rowCells = [];
        rowHasValue = false;
        nextColIdx = 0;
      } else if (name === "c" && inRow) {
        if (selfClosing) {
          const ref = attrs.get("r");
          const parsedCol = ref ? columnRefToZeroBasedIndex(ref) : null;
          nextColIdx = (parsedCol ?? nextColIdx) + 1;
          return;
        }
        inCell = true;
        cellType = attrs.get("t") ?? "n";
        const ref = attrs.get("r");
        const parsedCol = ref ? columnRefToZeroBasedIndex(ref) : null;
        cellColIdx = parsedCol ?? nextColIdx;
        nextColIdx = cellColIdx + 1;

        const styleRaw = attrs.get("s");
        const parsedStyle = styleRaw ? Number.parseInt(styleRaw, 10) : Number.NaN;
        cellStyleIdx = Number.isFinite(parsedStyle) ? parsedStyle : null;

        cellValueText = "";
        cellInlineText = "";
        inV = false;
        inIs = false;
        inIsT = false;
        rPhDepth = 0;
      } else if (inCell) {
        if (name === "v" && !selfClosing) {
          inV = true;
        } else if (name === "is" && !selfClosing) {
          inIs = true;
        } else if (name === "rPh" && inIs && !selfClosing) {
          rPhDepth += 1;
        } else if (name === "t" && inIs && rPhDepth === 0 && !selfClosing) {
          inIsT = true;
        }
      }
    },
    onText(text) {
      if (!inCell) return;
      if (inV) {
        cellValueText += text;
      } else if (inIsT && rPhDepth === 0) {
        cellInlineText += text;
      }
    },
    onCloseTag(name) {
      if (name === "v") {
        inV = false;
      } else if (name === "t") {
        inIsT = false;
      } else if (name === "rPh" && rPhDepth > 0) {
        rPhDepth -= 1;
      } else if (name === "is") {
        inIs = false;
        inIsT = false;
      } else if (name === "c" && inCell) {
        let resolved: unknown = "";

        if (cellType === "inlineStr") {
          resolved = cellInlineText;
        } else if (cellType === "s") {
          const idx = Number.parseInt(cellValueText.trim(), 10);
          resolved =
            Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length
              ? sharedStrings[idx]!
              : "";
        } else if (cellType === "str" || cellType === "d") {
          resolved = cellValueText;
        } else if (cellType === "b") {
          const trimmed = cellValueText.trim().toLowerCase();
          if (trimmed.length > 0) {
            resolved = trimmed === "1" || trimmed === "true";
          }
        } else if (cellType === "e") {
          resolved = "";
        } else {
          // Numeric (default) or date-formatted serial number
          const trimmed = cellValueText.trim();
          if (trimmed.length > 0) {
            const num = Number(trimmed);
            if (Number.isFinite(num)) {
              if (cellStyleIdx !== null && dateStyleIndices.has(cellStyleIdx)) {
                resolved = excelSerialToDate(num, is1904) ?? num;
              } else {
                resolved = num;
              }
            } else {
              resolved = cellValueText;
            }
          }
        }

        inCell = false;
        cellValueText = "";
        cellInlineText = "";

        if (resolved === "" || resolved === null || resolved === undefined) {
          return;
        }

        if (cellColIdx < 0 || cellColIdx >= MAX_IMPORT_COLUMNS) {
          throw new ApiError({
            status: 400,
            code: "COLUMN_LIMIT_EXCEEDED",
            title: "Too Many Columns",
            detail: `Worksheet "${entryName}" exceeds the maximum limit of ${MAX_IMPORT_COLUMNS} columns.`,
          });
        }

        rowHasValue = true;
        while (
          rowCells.length < cellColIdx &&
          rowCells.length < MAX_IMPORT_COLUMNS
        ) {
          rowCells.push("");
        }
        rowCells[cellColIdx] = resolved;
      } else if (name === "row" && inRow) {
        if (rowHasValue) {
          if (matrix.length >= MAX_IMPORT_ROWS + 50) {
            throw new ApiError({
              status: 413,
              code: "ROW_LIMIT_EXCEEDED",
              title: "Row Limit Exceeded",
              detail: `Worksheet "${entryName}" exceeds the ${MAX_IMPORT_ROWS.toLocaleString("en-US")} row limit.`,
            });
          }
          matrix.push(rowCells);
        }
        inRow = false;
      }
    },
  });

  return matrix;
}

function orderCandidateSheets<T extends { name: string }>(
  sheets: readonly T[],
  preset: ImportPreset
): T[] {
  if (preset !== "xtb" || sheets.length <= 1) {
    return [...sheets];
  }

  const cashMatches: T[] = [];
  const positionMatches: T[] = [];
  const rest: T[] = [];

  for (const sheet of sheets) {
    if (/cash\s*operation|operacj/i.test(sheet.name)) {
      cashMatches.push(sheet);
    } else if (/closed\s*position|open\s*position|pozycj|transakcj/i.test(sheet.name)) {
      positionMatches.push(sheet);
    } else {
      rest.push(sheet);
    }
  }

  return [...cashMatches, ...positionMatches, ...rest];
}

/**
 * Parses an `.xlsx` buffer using strict fail-closed PKZIP validation,
 * streaming chunk-bounded `zlib.createInflateRaw()` decompression, and
 * XXE-safe linear XML parsing (zero external dependencies).
 */
export async function extractPrimaryXlsxSheet(
  buffer: Buffer,
  preset: ImportPreset
): Promise<ParsedXlsxSheet> {
  const entries = indexSafeZipEntries(buffer);
  const byLowerName = new Map<string, ZipEntryMeta>();
  for (const entry of entries) {
    byLowerName.set(entry.lowerName, entry);
  }

  const inflateState = { totalInflatedBytes: 0 };
  const inflatedIndices = new Set<number>();
  const retainedBuffers = new Map<string, Buffer>();

  const inflateByEntry = async (
    entry: ZipEntryMeta,
    retain: boolean
  ): Promise<void> => {
    const idx = entries.indexOf(entry);
    if (inflatedIndices.has(idx)) return;
    inflatedIndices.add(idx);
    const out = await inflateZipEntryBounded(buffer, entry, inflateState, retain);
    if (retain && out !== null) {
      retainedBuffers.set(entry.lowerName, out);
    }
  };

  // Phase 1: Inflate workbook structure metadata first so we know exact worksheet paths
  const workbookEntry = byLowerName.get("xl/workbook.xml");
  const workbookRelsEntry = byLowerName.get("xl/_rels/workbook.xml.rels");
  if (workbookEntry) await inflateByEntry(workbookEntry, true);
  if (workbookRelsEntry) await inflateByEntry(workbookRelsEntry, true);

  let is1904 = false;
  const resolvedSheetTargets = new Set<string>();
  const candidateSheets: Array<{ name: string; entryLowerPath: string }> = [];

  if (workbookEntry) {
    const wbXml = retainedBuffers.get("xl/workbook.xml")!.toString("utf8");
    const parsedWb = parseWorkbookXml(wbXml);
    is1904 = parsedWb.is1904;

    const relsMap = workbookRelsEntry
      ? parseWorkbookRelsXml(
          retainedBuffers.get("xl/_rels/workbook.xml.rels")!.toString("utf8")
        )
      : new Map<string, string>();

    parsedWb.sheets.forEach((sheet, idx) => {
      const relTarget = sheet.rId ? relsMap.get(sheet.rId) : undefined;
      const fallbackTarget = `xl/worksheets/sheet${idx + 1}.xml`;
      const targetPath =
        relTarget && byLowerName.has(relTarget)
          ? relTarget
          : byLowerName.has(fallbackTarget)
            ? fallbackTarget
            : null;
      if (targetPath) {
        resolvedSheetTargets.add(targetPath);
        candidateSheets.push({ name: sheet.name, entryLowerPath: targetPath });
      }
    });
  }

  // Fallback for minimal synthetic .xlsx workbooks omitting workbook.xml
  if (candidateSheets.length === 0) {
    const sheetEntries = entries
      .filter((e) => /^xl\/worksheets\/[^/]+\.xml$/.test(e.lowerName))
      .sort((a, b) =>
        a.lowerName.localeCompare(b.lowerName, "en", { numeric: true })
      );
    sheetEntries.forEach((entry, idx) => {
      resolvedSheetTargets.add(entry.lowerName);
      candidateSheets.push({
        name: `Sheet${idx + 1}`,
        entryLowerPath: entry.lowerName,
      });
    });
  }

  // Phase 2: Stream ALL remaining entries in the archive through bounded inflation
  // so spoofed uncompressedSize zip bombs in any entry fail closed immediately without OOM.
  for (let i = 0; i < entries.length; i += 1) {
    if (inflatedIndices.has(i)) continue;
    const entry = entries[i]!;
    const shouldRetain =
      entry.lowerName === "xl/sharedstrings.xml" ||
      entry.lowerName === "xl/styles.xml" ||
      resolvedSheetTargets.has(entry.lowerName);
    await inflateByEntry(entry, shouldRetain);
  }

  if (candidateSheets.length === 0) {
    throw new ApiError({
      status: 400,
      code: "XLSX_PARSE_ERROR",
      title: "XLSX Parse Error",
      detail: "Unable to locate any readable worksheets in the uploaded .xlsx workbook.",
    });
  }

  const sharedStringsBuf = retainedBuffers.get("xl/sharedstrings.xml");
  const sharedStrings = sharedStringsBuf
    ? parseSharedStringsXml(sharedStringsBuf.toString("utf8"))
    : [];

  const stylesBuf = retainedBuffers.get("xl/styles.xml");
  const dateStyleIndices = stylesBuf
    ? parseStylesXmlDateStyleIndices(stylesBuf.toString("utf8"))
    : new Set<number>();

  const prioritizedSheets = orderCandidateSheets(candidateSheets, preset);

  for (const sheet of prioritizedSheets) {
    const sheetBuf = retainedBuffers.get(sheet.entryLowerPath);
    if (!sheetBuf) continue;
    const matrix = parseWorksheetXml(
      sheetBuf.toString("utf8"),
      sheet.name,
      sharedStrings,
      dateStyleIndices,
      is1904
    );
    if (matrix.length > 0) {
      return {
        sheetName: sheet.name,
        matrix,
      };
    }
  }

  throw new ApiError({
    status: 400,
    code: "EMPTY_IMPORT_FILE",
    title: "Empty XLSX Workbook",
    detail: "The uploaded .xlsx workbook contains no non-empty sheets.",
  });
}
