import "server-only";

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  MAX_ANALYZE_BYTES,
  type ArtifactFormat,
  type ReverseEvidenceRecord,
  type ReverseFinding,
  type ReverseTask,
  type ReverseUnknown,
} from "@/lib/reverse-engineering-types";

const HEADER_BYTES = 4096;
const SAMPLE_BYTES = 1024 * 1024;
const MAX_STRINGS = 400;
const MAX_ZIP_ENTRIES = 500;
const MAX_WASM_SECTIONS = 64;
const MIN_STRING_LENGTH = 6;

const FORMAT_LABELS: Record<ArtifactFormat, string> = {
  pe: "Windows PE executable",
  elf: "ELF executable/shared object",
  macho: "Mach-O image",
  "macho-fat": "Universal (fat) Mach-O",
  zip: "ZIP archive",
  apk: "Android package (APK)",
  jar: "Java archive (JAR)",
  hap: "HarmonyOS package (HAP)",
  ipa: "iOS app package (IPA)",
  wasm: "WebAssembly module",
  pdf: "PDF document",
  png: "PNG image",
  jpeg: "JPEG image",
  gif: "GIF image",
  gzip: "GZIP stream",
  sqlite: "SQLite database",
  dex: "Android DEX bytecode",
  "java-class": "Java class file",
  "evm-bytecode": "EVM bytecode",
  javascript: "JavaScript / script source",
  text: "Plain text",
  unknown: "Unrecognized format",
};

type Analysis = {
  format: ArtifactFormat;
  records: ReverseEvidenceRecord[];
  findings: ReverseFinding[];
  unknowns: ReverseUnknown[];
};

export async function analyzeArtifactPath(inputPath: string): Promise<ReverseTask> {
  if (!path.isAbsolute(inputPath)) {
    throw new Error("Analysis target must be an absolute path.");
  }
  const resolved = path.resolve(inputPath);
  const info = await stat(resolved).catch(() => null);
  if (!info) throw new Error("Analysis target was not found.");
  if (!info.isFile()) throw new Error("Analysis target is not a regular file.");
  if (info.size > MAX_ANALYZE_BYTES) {
    throw new Error(`Analysis target is too large (${info.size} bytes; limit is ${MAX_ANALYZE_BYTES}).`);
  }

  const startedAt = Date.now();
  const sha256 = await hashFile(resolved);
  const handle = await open(resolved, "r");
  let header: Buffer;
  try {
    header = await readSpan(handle, 0, HEADER_BYTES);
    const samples = await collectSamples(handle, info.size);
    const analysis = await classifyAndAnalyze(resolved, header, samples, info.size, (length) =>
      readSpan(handle, Math.max(0, info.size - length), Math.min(length, info.size)),
    );
    const entropy = shannonEntropy(samples.combined);
    const strings = extractStrings(samples.combined);
    const stringRecord = buildStringRecord(strings);
    if (stringRecord) analysis.records.push(stringRecord);
    applySharedFindings(analysis, { entropy, strings, sizeBytes: info.size });

    return {
      id: randomUUID(),
      path: resolved,
      fileName: path.basename(resolved),
      format: analysis.format,
      formatLabel: FORMAT_LABELS[analysis.format],
      sizeBytes: info.size,
      sha256,
      entropy: round(entropy, 3),
      status: analysis.unknowns.length > 0 ? "partial" : "completed",
      summary: buildSummary(analysis.format, info.size, strings),
      records: analysis.records,
      findings: analysis.findings,
      unknowns: analysis.unknowns,
      durationMs: Date.now() - startedAt,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } finally {
    await handle.close();
  }
}

async function hashFile(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

async function readSpan(handle: import("node:fs/promises").FileHandle, offset: number, length: number): Promise<Buffer> {
  const buffer = Buffer.alloc(length);
  const { bytesRead } = await handle.read(buffer, 0, length, offset);
  return buffer.subarray(0, bytesRead);
}

type Samples = { combined: Buffer };

async function collectSamples(handle: import("node:fs/promises").FileHandle, size: number): Promise<Samples> {
  const regions: Array<[number, number]> = [[0, SAMPLE_BYTES]];
  if (size > SAMPLE_BYTES * 2) {
    regions.push([Math.floor(size / 2), SAMPLE_BYTES]);
  }
  if (size > SAMPLE_BYTES) {
    regions.push([Math.max(0, size - SAMPLE_BYTES), SAMPLE_BYTES]);
  }
  const parts: Buffer[] = [];
  for (const [offset, length] of regions) {
    parts.push(await readSpan(handle, offset, Math.min(length, size - offset)));
  }
  return { combined: Buffer.concat(parts) };
}

function shannonEntropy(data: Buffer): number {
  if (data.length === 0) return 0;
  const counts = new Array<number>(256).fill(0);
  for (const byte of data) counts[byte] += 1;
  let entropy = 0;
  for (const count of counts) {
    if (count === 0) continue;
    const probability = count / data.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

function extractStrings(data: Buffer): string[] {
  const found: string[] = [];
  let current = "";
  for (const byte of data) {
    if (byte >= 0x20 && byte <= 0x7e) {
      current += String.fromCharCode(byte);
    } else {
      if (current.length >= MIN_STRING_LENGTH) found.push(current);
      if (found.length >= MAX_STRINGS) return found;
      current = "";
    }
  }
  if (current.length >= MIN_STRING_LENGTH && found.length < MAX_STRINGS) found.push(current);
  return found;
}

function countEndpoints(strings: string[]): number {
  return strings.filter((value) => /https?:\/\//i.test(value)).length;
}

function buildStringRecord(strings: string[]): ReverseEvidenceRecord | null {
  if (strings.length === 0) return null;
  const endpoints = countEndpoints(strings);
  const paths = strings.filter((value) => /^[A-Za-z]:\\|\/(?:usr|etc|System|Windows)\//.test(value)).length;
  return {
    kind: "strings",
    label: "Extracted literals",
    detail: {
      count: strings.length,
      sampledFrom: "first, middle and last 1 MiB regions",
      urlLike: endpoints,
      pathLike: paths,
      minLength: MIN_STRING_LENGTH,
    },
    confidence: "observed",
  };
}

async function classifyAndAnalyze(
  filePath: string,
  header: Buffer,
  samples: Samples,
  sizeBytes: number,
  readTail: (length: number) => Promise<Buffer>,
): Promise<Analysis> {
  const ext = path.extname(filePath).toLowerCase();
  const magic = header.subarray(0, 8);

  if (magic.subarray(0, 2).toString("latin1") === "MZ") {
    return analyzePe(header);
  }
  if (magic.subarray(0, 4).toString("latin1") === "\x7fELF") {
    return analyzeElf(header);
  }
  const magicLe = header.readUInt32LE(0);
  if (magicLe === 0xfeedfacf || magicLe === 0xfeedface) return analyzeMachO(header, false);
  if (magicLe === 0xcffaedfe || magicLe === 0xcefaedfe) return analyzeMachO(header, true);
  if (magicLe === 0xbebafeca) {
    return ext === ".class"
      ? analyzeJavaClass(header)
      : analyzeFatMachO(header);
  }
  if (magic.subarray(0, 4).toString("latin1") === "PK\x03\x04") {
    return analyzeZipArchive(header, readTail, sizeBytes);
  }
  if (magic.subarray(0, 4).toString("latin1") === "\x00asm") {
    return analyzeWasm(header);
  }
  if (magic.subarray(0, 4).toString("latin1") === "dex\n") {
    return { format: "dex", records: dexRecords(header), findings: [], unknowns: [] };
  }
  if (magic.subarray(0, 5).toString("latin1") === "%PDF-") {
    return simple("pdf", "PDF header", { version: magic.subarray(0, 8).toString("latin1").trim() });
  }
  if (magic.subarray(0, 4).toString("latin1") === "\x89PNG") {
    return simple("png", "PNG signature", {});
  }
  if (magic[0] === 0xff && magic[1] === 0xd8 && magic[2] === 0xff) {
    return simple("jpeg", "JPEG signature", {});
  }
  if (magic.subarray(0, 3).toString("latin1") === "GIF") {
    return simple("gif", "GIF signature", { version: magic.subarray(0, 6).toString("latin1") });
  }
  if (magic[0] === 0x1f && magic[1] === 0x8b) {
    return simple("gzip", "GZIP header", {});
  }
  if (magic.subarray(0, 15).toString("latin1") === "SQLite format 3") {
    return simple("sqlite", "SQLite header", { pageSize: header.readUInt16BE(16) });
  }
  if (isEvmCandidate(ext, header, samples)) {
    return analyzeEvm(header);
  }
  if ([".js", ".mjs", ".cjs", ".ts", ".mts", ".cts"].includes(ext)) {
    return analyzeScript(samples, "javascript");
  }
  if ([".json", ".md", ".txt", ".xml", ".html", ".css", ".yml", ".yaml", ".csv", ".log"].includes(ext) || looksLikeText(header)) {
    return { format: "text", records: [], findings: [], unknowns: [] };
  }
  return {
    format: "unknown",
    records: [
      {
        kind: "header",
        label: "Leading bytes",
        detail: { hex: magic.toString("hex"), size: sizeBytes },
        confidence: "observed",
      },
    ],
    findings: [],
    unknowns: [
      {
        question: "Format signature is unrecognized; determine the container or encoder with a deeper header walk.",
        severity: "medium",
      },
    ],
  };
}

function looksLikeText(header: Buffer): boolean {
  const view = header.subarray(0, 512);
  let printable = 0;
  for (const byte of view) {
    if (byte === 0x09 || byte === 0x0a || byte === 0x0d || (byte >= 0x20 && byte <= 0x7e)) printable += 1;
  }
  return view.length > 0 && printable / view.length > 0.9;
}

function simple(format: ArtifactFormat, label: string, detail: Record<string, string | number | boolean | null>): Analysis {
  return {
    format,
    records: [{ kind: "header", label, detail, confidence: "observed" }],
    findings: [],
    unknowns: [],
  };
}

// --- PE -------------------------------------------------------------------

const PE_MACHINES: Record<number, string> = {
  0x014c: "i386",
  0x01c0: "ARM",
  0x8664: "x86-64",
  0xaa64: "ARM64",
  0x01f0: "PowerPC",
};

function analyzePe(header: Buffer): Analysis {
  const records: ReverseEvidenceRecord[] = [];
  const findings: ReverseFinding[] = [];
  const unknowns: ReverseUnknown[] = [];
  const eLfanew = header.readUInt32LE(0x3c);
  if (eLfanew + 24 > header.length || header.readUInt32LE(eLfanew) !== 0x00004550) {
    return {
      format: "pe",
      records: [{ kind: "header", label: "DOS stub", detail: { eLfanew }, confidence: "observed" }],
      findings: [],
      unknowns: [{ question: "PE signature missing at e_lfanew; the DOS header may be malformed or the file is only PE-like.", severity: "high" }],
    };
  }
  const coff = eLfanew + 4;
  const machine = header.readUInt16LE(coff);
  const numberOfSections = header.readUInt16LE(coff + 2);
  const timeDateStamp = header.readUInt32LE(coff + 4);
  const sizeOfOptionalHeader = header.readUInt16LE(coff + 16);
  const optionalHeader = coff + 20;
  const magic = header.readUInt16LE(optionalHeader);
  const isPe32Plus = magic === 0x20b;
  const subsystemOffset = optionalHeader + 68;
  const dllCharacteristicsOffset = optionalHeader + 70;

  records.push({
    kind: "header",
    label: "PE COFF header",
    detail: {
      machine: PE_MACHINES[machine] ?? `0x${machine.toString(16)}`,
      numberOfSections,
      linkerTimestamp: new Date(timeDateStamp * 1000).toISOString(),
      optionalHeaderMagic: isPe32Plus ? "PE32+ (64-bit)" : magic === 0x10b ? "PE32 (32-bit)" : `0x${magic.toString(16)}`,
    },
    confidence: "observed",
  });

  if (subsystemOffset + 2 <= header.length) {
    const subsystem = header.readUInt16LE(subsystemOffset);
    records.push({
      kind: "header",
      label: "PE optional header",
      detail: {
        subsystem: subsystem === 2 ? "GUI" : subsystem === 3 ? "Console" : `0x${subsystem.toString(16)}`,
        entryPointRva: header.readUInt32LE(optionalHeader + 16),
      },
      confidence: "observed",
    });
    if (dllCharacteristicsOffset + 2 <= header.length) {
      const dllCharacteristics = header.readUInt16LE(dllCharacteristicsOffset);
      const aslr = (dllCharacteristics & 0x0040) !== 0;
      const nx = (dllCharacteristics & 0x0100) !== 0;
      records.push({
        kind: "header",
        label: "Mitigations",
        detail: { aslr, dataExecutionPrevention: nx },
        confidence: "observed",
      });
      if (!aslr) findings.push({ id: randomUUID(), severity: "medium", title: "ASLR disabled", detail: "IMAGE_DLLCHARACTERISTICS_DYNAMIC_BASE is clear; the image loads at a fixed base address." });
      if (!nx) findings.push({ id: randomUUID(), severity: "medium", title: "DEP/NX disabled", detail: "IMAGE_DLLCHARACTERISTICS_NX_COMPAT is clear; stack pages remain executable." });
    }
  }

  const sectionTable = optionalHeader + sizeOfOptionalHeader;
  const sections = readPeSections(header, sectionTable, numberOfSections);
  for (const section of sections) {
    records.push({ kind: "section", label: section.name, detail: section, confidence: "observed" });
    if (section.executable && section.writable) {
      findings.push({
        id: randomUUID(),
        severity: "high",
        title: `Writable executable section: ${section.name}`,
        detail: "The section is both IMAGE_SCN_MEM_WRITE and IMAGE_SCN_MEM_EXECUTE — a classic packer/self-modifying-code trait.",
      });
    }
  }
  const packedNames = sections.filter((section) => /^upx|\.aspack|\.themida|\.vmp/i.test(section.name));
  if (packedNames.length > 0) {
    findings.push({ id: randomUUID(), severity: "medium", title: "Packer section names detected", detail: `Sections resembling known packers: ${packedNames.map((s) => s.name).join(", ")}.` });
    unknowns.push({ question: "Packer-like sections present; static triage cannot recover the unpacked image.", severity: "medium" });
  }
  unknowns.push({ question: "PE overlay (bytes beyond the last section) was not inspected.", severity: "low" });
  return { format: "pe", records, findings, unknowns };
}

function readPeSections(header: Buffer, offset: number, count: number) {
  const sections: Array<{ name: string; virtualSize: number; virtualAddress: number; rawSize: number; executable: boolean; writable: boolean; readable: boolean }> = [];
  for (let index = 0; index < count; index += 1) {
    const base = offset + index * 40;
    if (base + 40 > header.length) break;
    const name = header.subarray(base, base + 8).toString("latin1").replaceAll("\0", "").trim();
    const characteristics = header.readUInt32LE(base + 36);
    sections.push({
      name,
      virtualSize: header.readUInt32LE(base + 8),
      virtualAddress: header.readUInt32LE(base + 12),
      rawSize: header.readUInt32LE(base + 16),
      executable: (characteristics & 0x20000000) !== 0,
      readable: (characteristics & 0x40000000) !== 0,
      writable: (characteristics & 0x80000000) !== 0,
    });
  }
  return sections;
}

// --- ELF --------------------------------------------------------------------

const ELF_MACHINES: Record<number, string> = {
  3: "x86",
  8: "MIPS",
  20: "PowerPC",
  40: "ARM",
  62: "x86-64",
  183: "AArch64",
  243: "RISC-V",
};

const ELF_TYPES: Record<number, string> = { 1: "relocatable", 2: "executable", 3: "shared object", 4: "core" };

function analyzeElf(header: Buffer): Analysis {
  const is64 = header[4] === 2;
  const littleEndian = header[5] === 1;
  if (!is64 && header[4] !== 1) {
    return { format: "elf", records: [], findings: [], unknowns: [{ question: "Unknown EI_CLASS value; ELF identity cannot be confirmed.", severity: "medium" }] };
  }
  const read16 = littleEndian ? header.readUInt16LE.bind(header) : header.readUInt16BE.bind(header);
  const read32 = littleEndian ? header.readUInt32LE.bind(header) : header.readUInt32BE.bind(header);
  const read64 = littleEndian ? header.readBigUInt64LE.bind(header) : header.readBigUInt64BE.bind(header);
  const eType = read16(16);
  const machine = read16(18);
  const entry = is64 ? read64(24) : read32(24);
  const phoff = is64 ? read64(32) : read32(28);
  const shoff = is64 ? read64(40) : read32(32);
  const phnum = is64 ? read16(56) : read16(44);
  const shnum = is64 ? read16(60) : read16(48);
  return {
    format: "elf",
    records: [
      {
        kind: "header",
        label: "ELF header",
        detail: {
          class: is64 ? "ELF64" : "ELF32",
          endianness: littleEndian ? "little" : "big",
          type: ELF_TYPES[eType] ?? `0x${eType.toString(16)}`,
          machine: ELF_MACHINES[machine] ?? `0x${machine.toString(16)}`,
          entry: `0x${entry.toString(16)}`,
          programHeaders: phnum,
          sectionHeaders: shnum,
          programHeaderOffset: `0x${phoff.toString(16)}`,
          sectionHeaderOffset: `0x${shoff.toString(16)}`,
        },
        confidence: "observed",
      },
    ],
    findings: [],
    unknowns: [{ question: "Section contents, dynamic imports and symbol tables were not decoded.", severity: "low" }],
  };
}

// --- Mach-O -----------------------------------------------------------------

const MACHO_CPUTYPES: Record<number, string> = {
  7: "i386",
  12: "ARM",
  0x01000007: "x86_64",
  0x0100000c: "ARM64",
  0x8100000c: "ARM64E",
};

const MACHO_FILETYPES: Record<number, string> = {
  1: "object",
  2: "executable",
  5: "core",
  6: "dylib",
  8: "bundle",
  9: "dylinker",
  12: "kext",
};

function analyzeMachO(header: Buffer, swapped: boolean): Analysis {
  const read32 = swapped ? header.readUInt32BE.bind(header) : header.readUInt32LE.bind(header);
  const cputype = read32(4);
  const filetype = read32(12);
  const ncmds = read32(16);
  const is64 = !swapped ? header.readUInt32LE(0) === 0xfeedfacf : header.readUInt32BE(0) === 0xfeedfacf;
  return {
    format: "macho",
    records: [
      {
        kind: "header",
        label: "Mach-O header",
        detail: {
          bits: is64 ? "64" : "32",
          endianness: swapped ? "big (swapped magic)" : "little",
          cputype: MACHO_CPUTYPES[cputype] ?? `0x${cputype.toString(16)}`,
          filetype: MACHO_FILETYPES[filetype] ?? `0x${filetype.toString(16)}`,
          loadCommands: ncmds,
        },
        confidence: "observed",
      },
    ],
    findings: [],
    unknowns: [{ question: "Load commands, linked dylibs and entitlements were not decoded.", severity: "low" }],
  };
}

function analyzeFatMachO(header: Buffer): Analysis {
  if (header.length < 8) return { format: "macho-fat", records: [], findings: [], unknowns: [{ question: "Universal header truncated.", severity: "low" }] };
  const nfat = header.readUInt32BE(4);
  const archs: string[] = [];
  for (let index = 0; index < Math.min(nfat, 8); index += 1) {
    const base = 8 + index * 20;
    if (base + 20 > header.length) break;
    const cputype = header.readUInt32BE(base);
    archs.push(MACHO_CPUTYPES[cputype] ?? `0x${cputype.toString(16)}`);
  }
  return {
    format: "macho-fat",
    records: [{ kind: "header", label: "Universal binary", detail: { architectures: nfat, observed: archs.join(", ") }, confidence: "observed" }],
    findings: [],
    unknowns: [{ question: "Per-slice load commands were not decoded; inspect each slice separately.", severity: "low" }],
  };
}

// --- ZIP family ---------------------------------------------------------------

const EOCD_SCAN_BYTES = 66000;

function findEocdInTail(tail: Buffer): number {
  for (let index = tail.length - 22; index >= 0; index -= 1) {
    if (tail.readUInt32LE(index) === 0x06054b50) return index;
  }
  return -1;
}

async function analyzeZipArchive(
  header: Buffer,
  readTail: (length: number) => Promise<Buffer>,
  sizeBytes: number,
): Promise<Analysis> {
  const records: ReverseEvidenceRecord[] = [];
  const findings: ReverseFinding[] = [];
  const unknowns: ReverseUnknown[] = [];
  const tail = sizeBytes <= HEADER_BYTES
    ? header.subarray(0, sizeBytes)
    : await readTail(EOCD_SCAN_BYTES);
  const eocdRelative = findEocdInTail(tail);
  if (eocdRelative < 0 || eocdRelative + 22 > tail.length) {
    return {
      format: "zip",
      records: [{ kind: "header", label: "ZIP local header", detail: { signature: "PK\x03\x04" }, confidence: "observed" }],
      findings: [],
      unknowns: [{ question: "End of central directory record not found in the tail; archive may be truncated or ZIP64.", severity: "medium" }],
    };
  }
  const tailStart = sizeBytes - tail.length;
  const eocd = tailStart + eocdRelative;
  const entryCount = tail.readUInt16LE(eocdRelative + 10);
  const cdOffset = tail.readUInt32LE(eocdRelative + 16);
  const cdAvailableInTail = cdOffset >= tailStart && cdOffset + Math.min(entryCount, 1) * 46 <= sizeBytes;
  const cdBuffer = cdAvailableInTail ? tail : header;
  const cdBase = cdAvailableInTail ? tailStart : 0;
  const entries: string[] = [];
  let cursor = cdOffset - cdBase;
  for (let index = 0; index < Math.min(entryCount, MAX_ZIP_ENTRIES); index += 1) {
    if (cursor + 46 > cdBuffer.length || cursor < 0 || cdBuffer.readUInt32LE(cursor) !== 0x02014b50) break;
    const nameLength = cdBuffer.readUInt16LE(cursor + 28);
    const extraLength = cdBuffer.readUInt16LE(cursor + 30);
    const commentLength = cdBuffer.readUInt16LE(cursor + 32);
    const compressedSize = cdBuffer.readUInt32LE(cursor + 20);
    const uncompressedSize = cdBuffer.readUInt32LE(cursor + 24);
    const method = cdBuffer.readUInt16LE(cursor + 10);
    const name = cdBuffer.subarray(cursor + 46, cursor + 46 + nameLength).toString("latin1");
    entries.push(name);
    if (index < 25) {
      records.push({
        kind: "entry",
        label: name,
        detail: { compressedSize, uncompressedSize, method: method === 0 ? "stored" : method === 8 ? "deflate" : `0x${method.toString(16)}` },
        confidence: "observed",
      });
    }
    cursor += 46 + nameLength + extraLength + commentLength;
  }
  records.push({
    kind: "structure",
    label: "Archive structure",
    detail: { declaredEntries: entryCount, inspectedEntries: entries.length, centralDirectoryOffset: cdOffset, endOfCentralDirectory: eocd },
    confidence: "observed",
  });

  const names = entries.join("\n");
  let format: ArtifactFormat = "zip";
  if (names.includes("AndroidManifest.xml") && names.includes("classes.dex")) {
    format = "apk";
    findings.push({ id: randomUUID(), severity: "info", title: "Android package structure", detail: "AndroidManifest.xml plus DEX bytecode present; decode resources and DEX before deeper analysis." });
    unknowns.push({ question: "DEX classes, native libraries and manifest permissions were not decoded.", severity: "medium" });
  } else if (names.includes("META-INF/MANIFEST.MF")) {
    format = "jar";
  } else if (names.includes("module.json") || names.includes("pack.info")) {
    format = "hap";
  } else if (/(^|\/)Payload\/[^/]+\.app\//.test(names)) {
    format = "ipa";
    unknowns.push({ question: "App bundle contents (Info.plist, frameworks) were not decoded.", severity: "low" });
  }
  if (!cdAvailableInTail && entries.length === 0) {
    unknowns.push({ question: "Central directory lies outside the scanned tail; entries were not listed.", severity: "medium" });
  } else if (entryCount > entries.length) {
    unknowns.push({ question: `Only ${entries.length} of ${entryCount} entries were inspected within bounded windows.`, severity: "low" });
  }
  return { format, records, findings, unknowns };
}

// --- WASM --------------------------------------------------------------------

function analyzeWasm(header: Buffer): Analysis {
  const records: ReverseEvidenceRecord[] = [
    { kind: "header", label: "WASM binary", detail: { version: header.readUInt32LE(4) }, confidence: "observed" },
  ];
  const sectionNames = ["custom", "type", "import", "function", "table", "memory", "global", "export", "start", "element", "code", "data"];
  const seen: Array<{ id: number; size: number; name?: string }> = [];
  let cursor = 8;
  while (cursor < header.length && seen.length < MAX_WASM_SECTIONS) {
    const id = header[cursor];
    cursor += 1;
    let size = 0;
    let shift = 0;
    for (;;) {
      if (cursor >= header.length) return { format: "wasm", records, findings: [], unknowns: [{ question: "Section LEB128 size truncated in header sample.", severity: "low" }] };
      const byte = header[cursor];
      cursor += 1;
      size |= (byte & 0x7f) << shift;
      if ((byte & 0x80) === 0) break;
      shift += 7;
      if (shift > 28) break;
    }
    let name: string | undefined;
    if (id === 0 && cursor < header.length) {
      const nameLength = header[cursor];
      if (nameLength > 0 && cursor + 1 + nameLength <= header.length) {
        name = header.subarray(cursor + 1, cursor + 1 + nameLength).toString("latin1");
      }
    }
    seen.push({ id, size, name });
    cursor += size;
  }
  for (const section of seen) {
    records.push({
      kind: "section",
      label: section.name ? `custom:${section.name}` : sectionNames[section.id] ?? `section ${section.id}`,
      detail: { id: section.id, sizeBytes: section.size },
      confidence: "observed",
    });
  }
  return {
    format: "wasm",
    records,
    findings: [],
    unknowns: [{ question: "Import/export signatures and code bodies were not decoded; run a WAT producer for exact forms.", severity: "low" }],
  };
}

// --- DEX / Java class / EVM ----------------------------------------------------

function dexRecords(header: Buffer): ReverseEvidenceRecord[] {
  const version = header.subarray(4, 7).toString("latin1");
  const stringsSize = header.readUInt32LE(56);
  return [
    { kind: "header", label: "DEX header", detail: { version, stringIds: stringsSize }, confidence: "observed" },
  ];
}

function analyzeJavaClass(header: Buffer): Analysis {
  const minor = header.readUInt16BE(4);
  const major = header.readUInt16BE(6);
  return {
    format: "java-class",
    records: [{ kind: "header", label: "Java class", detail: { classFileVersion: `${major}.${minor}`, javaVersion: `Java ${major - 44}+` }, confidence: "observed" }],
    findings: [],
    unknowns: [],
  };
}

function isEvmCandidate(ext: string, header: Buffer, samples: Samples): boolean {
  if (![".bin", ".hex", ".evm", ".runtime"].includes(ext)) return false;
  const view = header.subarray(0, 64).toString("latin1");
  if (/^[0-9a-fA-F\s]+$/.test(view) && view.trim().length >= 8) return true;
  const first = samples.combined[0];
  return (first === 0x60 || first === 0x61 || (first === 0xef && samples.combined[1] === 0x00)) && ext !== "";
}

function analyzeEvm(header: Buffer): Analysis {
  const hex = header.subarray(0, 64).toString("latin1").replace(/[^0-9a-fA-F]/g, "");
  const leading = hex.startsWith("ef00") ? "EOF container (EF00)" : hex.startsWith("60") || hex.startsWith("61") ? "free-standing runtime bytecode (PUSH dispatcher)" : "unknown preamble";
  return {
    format: "evm-bytecode",
    records: [{ kind: "header", label: "EVM bytecode", detail: { leadingBytes: hex.slice(0, 16), classification: leading }, confidence: "derived" }],
    findings: [],
    unknowns: [{ question: "Interface candidates (selectors, arguments, mutability) were not recovered from the bytecode.", severity: "medium" }],
  };
}

// --- Scripts --------------------------------------------------------------------

function analyzeScript(samples: Samples, format: ArtifactFormat): Analysis {
  const source = samples.combined.toString("latin1");
  const imports = (source.match(/\b(?:import|require)\s*[(.]?\s*["'][^"']+["']/g) ?? []).length;
  const endpoints = Array.from(new Set(source.match(/https?:\/\/[^\s"'`)]+/g) ?? [])).slice(0, 50);
  const usesEval = /\beval\s*\(|new\s+Function\s*\(/.test(source);
  const secretMatches = Array.from(new Set(source.match(/\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{12,}|ghp_[A-Za-z0-9]{20,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)/g) ?? [])).slice(0, 5);
  const records: ReverseEvidenceRecord[] = [
    { kind: "source", label: "Script surface", detail: { importsOrRequires: imports, endpoints: endpoints.length }, confidence: "observed" },
  ];
  if (endpoints.length > 0) {
    records.push({ kind: "strings", label: "Endpoint literals", detail: { count: endpoints.length, sample: endpoints.slice(0, 10).join("; ") }, confidence: "observed" });
  }
  const findings: ReverseFinding[] = [];
  if (usesEval) {
    findings.push({ id: randomUUID(), severity: "medium", title: "Dynamic code execution", detail: "eval()/new Function() usage observed; content executed at runtime is not statically visible." });
  }
  for (const secret of secretMatches) {
    findings.push({ id: randomUUID(), severity: "high", title: "Possible hardcoded credential", detail: `Literal resembling a secret (${redactSecret(secret)}) is embedded in source.` });
  }
  return {
    format,
    records,
    findings,
    unknowns: usesEval || secretMatches.length > 0
      ? [{ question: "Dynamic execution paths or credential handling require runtime confirmation.", severity: "medium" }]
      : [],
  };
}

function redactSecret(secret: string): string {
  if (secret.startsWith("-----BEGIN")) return "PEM private key block";
  return `${secret.slice(0, 6)}…${secret.slice(-2)}`;
}

// --- Shared post-processing -------------------------------------------------------

type SharedContext = { entropy: number; strings: string[]; sizeBytes: number };

function applySharedFindings(analysis: Analysis, context: SharedContext): void {
  const { entropy, sizeBytes } = context;
  analysis.records.push({
    kind: "entropy",
    label: "Sampled entropy",
    detail: { shannonBitsPerByte: round(entropy, 3), sampleBytes: SAMPLE_BYTES },
    confidence: "observed",
  });
  if (entropy > 7.2 && sizeBytes > 4096 && analysis.format !== "wasm" && analysis.format !== "evm-bytecode") {
    analysis.findings.push({
      id: randomUUID(),
      severity: "medium",
      title: "High entropy payload",
      detail: `Sampled Shannon entropy is ${round(entropy, 2)} bits/byte — consistent with compression, encryption or packing.`,
    });
    analysis.unknowns.push({ question: "High-entropy content: distinguish legitimate compression from packing or encryption.", severity: "medium" });
  }
}

function buildSummary(format: ArtifactFormat, sizeBytes: number, strings: string[]): string {
  const endpointCount = countEndpoints(strings);
  const base = `${FORMAT_LABELS[format]}, ${formatBytes(sizeBytes)}`;
  return endpointCount > 0 ? `${base}; ${endpointCount} URL-like literals observed.` : `${base}; ${strings.length} literals observed.`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${round(bytes / 1024, 1)} KiB`;
  return `${round(bytes / (1024 * 1024), 2)} MiB`;
}

function round(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
