import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") return { url: "data:text/javascript,export {};", shortCircuit: true };
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "data:text/javascript,export {};") {
      return { format: "commonjs", source: "module.exports = {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

function bufferFromParts(parts: Array<number | Uint8Array>): Buffer {
  return Buffer.concat(parts.map((part) => (typeof part === "number" ? Buffer.from([part]) : Buffer.from(part))));
}

function buildPeBuffer(sectionCharacteristics: number, dllCharacteristics: number): Buffer {
  const header = Buffer.alloc(0x170 + 40, 0);
  header.write("MZ", 0, "latin1");
  header.writeUInt32LE(0x40, 0x3c);
  header.writeUInt32LE(0x00004550, 0x40);
  const coff = 0x44;
  header.writeUInt16LE(0x8664, coff); // machine: x86-64
  header.writeUInt16LE(1, coff + 2); // numberOfSections
  header.writeUInt32LE(1700000000, coff + 4); // timeDateStamp
  header.writeUInt16LE(240, coff + 16); // sizeOfOptionalHeader
  header.writeUInt16LE(0x0022, coff + 18);
  const optional = coff + 20;
  header.writeUInt16LE(0x20b, optional); // PE32+
  header.writeUInt32LE(0x1000, optional + 16); // entryPointRva
  header.writeUInt16LE(3, optional + 68); // subsystem: console
  header.writeUInt16LE(dllCharacteristics, optional + 70);
  const section = optional + 240;
  header.write(".text\0\0\0", section, "latin1");
  header.writeUInt32LE(0x200, section + 8); // virtualSize
  header.writeUInt32LE(0x1000, section + 12); // virtualAddress
  header.writeUInt32LE(0x200, section + 16); // rawSize
  header.writeUInt32LE(0x400, section + 20); // pointerToRawData
  header.writeUInt32LE(sectionCharacteristics, section + 36);
  return header;
}

function buildElf64Buffer(): Buffer {
  const header = Buffer.alloc(64, 0);
  header.write("\x7fELF", 0, "latin1");
  header[4] = 2; // ELF64
  header[5] = 1; // little endian
  header[6] = 1;
  header.writeUInt16LE(2, 16); // e_type: executable
  header.writeUInt16LE(62, 18); // e_machine: x86-64
  header.writeBigUInt64LE(BigInt("0x401000"), 24); // e_entry
  header.writeBigUInt64LE(BigInt(64), 32); // e_phoff
  header.writeBigUInt64LE(BigInt("0x2000"), 40); // e_shoff
  header.writeUInt16LE(2, 56); // e_phnum
  header.writeUInt16LE(5, 60); // e_shnum
  return header;
}

function buildMachO64Buffer(): Buffer {
  const header = Buffer.alloc(32, 0);
  header.writeUInt32LE(0xfeedfacf, 0);
  header.writeUInt32LE(0x01000007, 4); // cputype: x86_64
  header.writeUInt32LE(3, 8); // cpusubtype
  header.writeUInt32LE(2, 12); // filetype: execute
  header.writeUInt32LE(15, 16); // ncmds
  return header;
}

function buildZipBuffer(entryNames: string[]): Buffer {
  const parts: Buffer[] = [];
  // Real archives begin with a local file header; the parser keys on it.
  const firstName = entryNames[0] ?? "";
  const localHeader = Buffer.alloc(30 + firstName.length, 0);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(firstName.length, 26);
  localHeader.write(firstName, 30, "latin1");
  parts.push(localHeader);
  for (const name of entryNames) {
    const entry = Buffer.alloc(46 + name.length, 0);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(8, 10); // method: deflate
    entry.writeUInt32LE(120, 20); // compressedSize
    entry.writeUInt32LE(400, 24); // uncompressedSize
    entry.writeUInt16LE(name.length, 28);
    entry.write(name, 46, "latin1");
    parts.push(entry);
  }
  const cdSize = parts.reduce((total, part) => total + part.length, 0);
  const cdOffset = parts[0].length;
  const eocd = Buffer.alloc(22, 0);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entryNames.length, 8);
  eocd.writeUInt16LE(entryNames.length, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);
  return bufferFromParts([...parts, eocd]);
}

test("reverse_engineering: PE triage flags writable-executable section and mitigations", async () => {
  const { analyzeArtifactPath } = await import("../lib/server/reverse-engineering-engine");
  const directory = await mkdtemp(path.join(tmpdir(), "re-pe-"));
  try {
    const filePath = path.join(directory, "sample.exe");
    await writeFile(filePath, buildPeBuffer(0xe0000020, 0x0000));
    const task = await analyzeArtifactPath(filePath);
    assert.equal(task.format, "pe");
    assert.equal(task.formatLabel, "Windows PE executable");
    assert.equal(task.records.some((record) => record.label === "PE COFF header"), true);
    const wx = task.findings.find((finding) => finding.title.includes("Writable executable section"));
    assert.ok(wx, "Writable+executable section must be flagged high");
    const aslr = task.findings.find((finding) => finding.title === "ASLR disabled");
    assert.ok(aslr, "Clear DYNAMIC_BASE must surface an ASLR finding");

    const hardenedPath = path.join(directory, "hardened.exe");
    await writeFile(hardenedPath, buildPeBuffer(0x60000040, 0x0160));
    const hardened = await analyzeArtifactPath(hardenedPath);
    assert.equal(hardened.findings.some((finding) => finding.title === "ASLR disabled"), false);
    assert.equal(hardened.findings.some((finding) => finding.title.includes("Writable executable")), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reverse_engineering: ELF and Mach-O headers decode machine and entry", async () => {
  const { analyzeArtifactPath } = await import("../lib/server/reverse-engineering-engine");
  const directory = await mkdtemp(path.join(tmpdir(), "re-unix-"));
  try {
    const elfPath = path.join(directory, "sample.elf");
    await writeFile(elfPath, buildElf64Buffer());
    const elf = await analyzeArtifactPath(elfPath);
    assert.equal(elf.format, "elf");
    const elfHeader = elf.records.find((record) => record.label === "ELF header");
    assert.ok(elfHeader);
    assert.equal(elfHeader.detail.machine, "x86-64");
    assert.equal(elfHeader.detail.entry, "0x401000");

    const machoPath = path.join(directory, "sample.macho");
    await writeFile(machoPath, buildMachO64Buffer());
    const macho = await analyzeArtifactPath(machoPath);
    assert.equal(macho.format, "macho");
    const machoHeader = macho.records.find((record) => record.label === "Mach-O header");
    assert.ok(machoHeader);
    assert.equal(machoHeader.detail.cputype, "x86_64");
    assert.equal(machoHeader.detail.filetype, "executable");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reverse_engineering: APK flavor detected from central directory", async () => {
  const { analyzeArtifactPath } = await import("../lib/server/reverse-engineering-engine");
  const directory = await mkdtemp(path.join(tmpdir(), "re-apk-"));
  try {
    const apkPath = path.join(directory, "sample.apk");
    await writeFile(apkPath, buildZipBuffer(["AndroidManifest.xml", "classes.dex", "res/values/strings.xml"]));
    const task = await analyzeArtifactPath(apkPath);
    assert.equal(task.format, "apk");
    assert.equal(task.records.filter((record) => record.kind === "entry").length, 3);
    assert.ok(task.findings.some((finding) => finding.title === "Android package structure"));
    assert.ok(task.unknowns.some((unknown) => unknown.question.includes("DEX")));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reverse_engineering: JavaScript scan surfaces credentials and dynamic execution", async () => {
  const { analyzeArtifactPath } = await import("../lib/server/reverse-engineering-engine");
  const directory = await mkdtemp(path.join(tmpdir(), "re-js-"));
  try {
    const jsPath = path.join(directory, "suspicious.js");
    await writeFile(
      jsPath,
      [
        'const key = "sk-abcdefghijklmnopqrstuvwxyz123456";',
        'eval("1 + 1");',
        'fetch("https://api.example.com/v1/data");',
        'fetch("https://telemetry.example.net/report");',
      ].join("\n"),
    );
    const task = await analyzeArtifactPath(jsPath);
    assert.equal(task.format, "javascript");
    assert.ok(task.findings.some((finding) => finding.title === "Dynamic code execution"));
    assert.ok(task.findings.some((finding) => finding.title === "Possible hardcoded credential"));
    assert.ok(task.summary.includes("URL-like literals"));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("reverse_engineering: rejects relative paths and missing files", async () => {
  const { analyzeArtifactPath } = await import("../lib/server/reverse-engineering-engine");
  await assert.rejects(
    () => analyzeArtifactPath("relative/artifact.bin"),
    /absolute path/i,
  );
  await assert.rejects(
    () => analyzeArtifactPath(path.join(tmpdir(), "definitely-missing-artifact-9f3b.bin")),
    /not found/i,
  );
});

test("reverse_engineering_tasks store lifecycle", async () => {
  const { initializeReverseEngineeringStore, createReverseTask, listReverseTasks, getReverseTask, deleteReverseTask } =
    await import("../lib/server/reverse-engineering-store");

  const database = new DatabaseSync(":memory:");
  initializeReverseEngineeringStore(database);
  const now = new Date().toISOString();
  const task = {
    id: "re-test-1",
    path: "C:/tmp/sample.exe",
    fileName: "sample.exe",
    format: "pe" as const,
    formatLabel: "Windows PE executable",
    sizeBytes: 1024,
    sha256: "a".repeat(64),
    entropy: 6.4,
    status: "completed" as const,
    summary: "Windows PE executable, 1.0 KiB; 0 literals observed.",
    records: [{ kind: "header" as const, label: "PE COFF header", detail: { machine: "x86-64" }, confidence: "observed" as const }],
    findings: [{ id: "f1", severity: "high" as const, title: "Writable executable section: .text", detail: "test" }],
    unknowns: [{ question: "PE overlay not inspected.", severity: "low" as const }],
    durationMs: 5,
    createdAt: now,
    updatedAt: now,
  };
  createReverseTask(database, task);

  const listed = listReverseTasks(database);
  assert.equal(listed.length, 1);
  assert.equal(listed[0].format, "pe");
  assert.equal(listed[0].findings.length, 1);
  assert.equal(listed[0].records[0].detail.machine, "x86-64");

  assert.ok(getReverseTask(database, "re-test-1"));
  assert.equal(getReverseTask(database, "missing"), null);
  assert.equal(deleteReverseTask(database, "re-test-1"), true);
  assert.equal(deleteReverseTask(database, "re-test-1"), false);
  assert.equal(listReverseTasks(database).length, 0);
});

function buildComparableTask(overrides: Record<string, unknown>): import("../lib/reverse-engineering-types").ReverseTask {
  const now = new Date().toISOString();
  const base = {
    id: "t",
    path: "C:/tmp/a.bin",
    fileName: "a.bin",
    format: "pe" as const,
    formatLabel: "Windows PE executable",
    sizeBytes: 2048,
    sha256: "b".repeat(64),
    entropy: 6.0,
    status: "completed" as const,
    summary: "",
    records: [] as import("../lib/reverse-engineering-types").ReverseEvidenceRecord[],
    findings: [],
    unknowns: [],
    durationMs: 1,
    createdAt: now,
    updatedAt: now,
  };
  return { ...base, ...overrides } as import("../lib/reverse-engineering-types").ReverseTask;
}

test("reverse_engineering comparison: identical bytes and real deltas", async () => {
  const { compareReverseTasks } = await import("../lib/server/reverse-engineering-compare");

  const left = buildComparableTask({
    id: "left",
    fileName: "app-v1.exe",
    sha256: "c".repeat(64),
    records: [
      { kind: "section", label: ".text", detail: {}, confidence: "observed" },
      { kind: "section", label: ".rdata", detail: {}, confidence: "observed" },
      { kind: "strings", label: "Endpoint literals", detail: { sample: "https://old.example.com/v1" }, confidence: "observed" },
    ],
    findings: [{ id: "f1", severity: "medium", title: "ASLR disabled", detail: "x" }],
  });
  const identical = compareReverseTasks(left, buildComparableTask({ ...left }));
  assert.equal(identical.identicalBytes, true);
  assert.ok(identical.summary.startsWith("Artifacts are byte-identical"));

  const right = buildComparableTask({
    id: "right",
    fileName: "app-v2.exe",
    sha256: "d".repeat(64),
    sizeBytes: 4096,
    records: [
      { kind: "section", label: ".text", detail: {}, confidence: "observed" },
      { kind: "section", label: ".upx0", detail: {}, confidence: "observed" },
      { kind: "strings", label: "Endpoint literals", detail: { sample: "https://old.example.com/v1; https://new.evil.example.net/p" }, confidence: "observed" },
    ],
    findings: [{ id: "f2", severity: "high", title: "Writable executable section: .upx0", detail: "y" }],
  });
  const diff = compareReverseTasks(left, right);
  assert.equal(diff.identicalBytes, false);
  assert.equal(diff.sizeDeltaBytes, 2048);
  assert.deepEqual(diff.sections.added, [".upx0"]);
  assert.deepEqual(diff.sections.removed, [".rdata"]);
  assert.deepEqual(diff.endpoints.added, ["https://new.evil.example.net/p"]);
  assert.equal(diff.findings.leftOnly.length, 1);
  assert.equal(diff.findings.rightOnly.length, 1);
  assert.equal(diff.findings.shared, 0);
  assert.ok(diff.summary.includes("endpoint(s) added"));
  assert.ok(diff.summary.includes("re-analyze both artifacts for fresh coverage"));
});
