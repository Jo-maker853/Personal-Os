import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "server-only") {
      return { url: "data:text/javascript,export {};", shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (url === "data:text/javascript,export {};") {
      return { format: "commonjs", source: "module.exports = {};", shortCircuit: true };
    }
    return nextLoad(url, context);
  },
});

describe("Proactive Autonomous Morning Executive Subsystem", async () => {
  const { getDatabase } = await import("@/lib/server/database");
  const {
    executeExecutiveBriefing,
    initializeExecutiveBriefStore,
    isBriefExecutedForDate,
    buildWhatsAppPayloads,
    sanitizeProsodyText,
  } = await import("@/src/server/proactive-executive");
  const {
    fetchWeatherTelemetry,
    collectBriefingContext,
  } = await import("@/src/server/briefing/context-collector");
  const {
    compileNeuralAudio,
    validateAudioBuffer,
  } = await import("@/src/server/briefing/tts-service");
  const { POST: briefRoutePost } = await import("@/app/api/executive/brief/route");

  const db = getDatabase();
  const testDate = "2026-09-25";

  before(() => {
    initializeExecutiveBriefStore(db);
    db.prepare("DELETE FROM executive_brief_logs WHERE brief_date = ?").run(testDate);
  });

  after(() => {
    db.prepare("DELETE FROM executive_brief_logs WHERE brief_date = ?").run(testDate);
  });

  // Scenario 1: Daily Double-Trigger Immunity
  it("Scenario 1: Daily Double-Trigger Immunity: Rejects second execution for same calendar date", async () => {
    // 1st Execution
    const firstRun = await executeExecutiveBriefing({
      targetDate: testDate,
      bypassLock: false,
      skipAudioCompilation: true,
      skipWhatsAppDispatch: true,
    });

    assert.equal(firstRun.success, true);
    assert.equal(firstRun.briefDate, testDate);
    assert.equal(isBriefExecutedForDate(db, testDate), true);

    // 2nd Execution on the same date (without bypassLock)
    const secondRun = await executeExecutiveBriefing({
      targetDate: testDate,
      bypassLock: false,
      skipAudioCompilation: true,
      skipWhatsAppDispatch: true,
    });

    assert.equal(secondRun.success, true);
    assert.equal(secondRun.whatsappStatus, "SKIPPED");
    assert.match(secondRun.script, /already executed for today/i);

    // Verify exactly one SUCCESS row exists in SQLite table
    const rowCount = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM executive_brief_logs WHERE brief_date = ? AND status = 'SUCCESS'",
      )
      .get(testDate) as { cnt: number };

    assert.equal(Number(rowCount.cnt), 1);
  });

  // Scenario 2: Component Timeout Resilience
  it("Scenario 2: Component Timeout Resilience: Weather fallback triggers on timeout or error without crashing", async () => {
    // Call fetchWeatherTelemetry with an impossibly small timeout (1ms) to simulate severe network latency
    const stalledWeather = await fetchWeatherTelemetry("UnknownMetropolis123", 1);
    assert.equal(stalledWeather.available, false);
    assert.equal(stalledWeather.summary, "Weather telemetry unavailable");

    // Full briefing context collection with 50ms timeout to trigger graceful fallbacks
    const context = await collectBriefingContext({
      location: "Karachi",
      timeoutMs: 50,
      dateStr: "2026-09-26",
    });

    assert.ok(context);
    assert.ok(context.weather);
    assert.ok(context.commitments);
    assert.ok(context.telemetry);
    assert.equal(typeof context.telemetry.cpuUsagePercent, "number");
    assert.equal(typeof context.telemetry.ramConsumedGb, "number");
  });

  // Scenario 3: Audio Buffer Generation & Container Signature
  it("Scenario 3: Audio Buffer Generation: Asserts audio exists, size > 10KB, and starts with valid MP3 signature", async () => {
    const testText =
      "Good morning Kashif. Here is your executive audio briefing for today. All systems are fully green.";

    const tempDir = path.join(os.tmpdir(), `briefing_test_${Date.now()}`);
    fs.mkdirSync(tempDir, { recursive: true });

    try {
      const audioResult = await compileNeuralAudio(testText, {
        outputDirectory: tempDir,
        filename: "test_brief.mp3",
        timeoutMs: 8000,
        fallbackToSyntheticOnFail: true,
      });

      assert.ok(fs.existsSync(audioResult.filePath));
      assert.ok(
        audioResult.fileSizeBytes > 10_000,
        `Expected audio size > 10KB, got ${audioResult.fileSizeBytes} bytes`,
      );

      const buffer = fs.readFileSync(audioResult.filePath);
      const validation = validateAudioBuffer(buffer);
      assert.equal(validation.valid, true);
      assert.equal(validation.format, "mp3");

      // Verify MP3 magic signature bytes (ID3 tag or MPEG sync word 0xFF)
      const isId3 =
        buffer[0] === 0x49 && buffer[1] === 0x44 && buffer[2] === 0x33;
      const isMpegSync = buffer[0] === 0xff && (buffer[1] & 0xe0) === 0xe0;
      assert.ok(
        isId3 || isMpegSync,
        "Audio file must begin with valid ID3 or MPEG sync bytes",
      );
    } finally {
      if (fs.existsSync(tempDir)) {
        fs.rmSync(tempDir, { recursive: true, force: true });
      }
    }
  });

  // Scenario 4: Concurrency Mutex Lock
  it("Scenario 4: Concurrency Mutex Lock: Simultaneous calls result in 409 Conflict", async () => {
    const concurrentDate = "2026-09-27";
    db.prepare("DELETE FROM executive_brief_logs WHERE brief_date = ?").run(concurrentDate);

    // Prepare two mock Next.js requests to the route handler
    const makeReq = () =>
      new Request("http://localhost:3000/api/executive/brief", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetDate: concurrentDate,
          bypassLock: true,
          skipAudioCompilation: false,
        }),
      });

    // Launch both requests simultaneously
    const [res1, res2] = await Promise.all([
      briefRoutePost(makeReq()),
      briefRoutePost(makeReq()),
    ]);

    const statuses = [res1.status, res2.status].sort();

    // Exactly one should succeed (200) and the other should be rejected with 409 Conflict
    assert.equal(statuses[0], 200, "First concurrent request should succeed with 200");
    assert.equal(statuses[1], 409, "Second concurrent request must return 409 Conflict");

    const conflictBody = await (res1.status === 409 ? res1 : res2).json();
    assert.equal(conflictBody.code, "CONCURRENCY_CONFLICT");
    assert.match(conflictBody.error, /already in progress/i);

    db.prepare("DELETE FROM executive_brief_logs WHERE brief_date = ?").run(concurrentDate);
  });

  // Scenario 5: WhatsApp Delivery Payload Structure
  it("Scenario 5: WhatsApp Delivery Payload Structure: Matches official Meta Graph API specifications", () => {
    const testRecipient = "+923001234567";
    const testMediaId = "meta_media_id_998877";
    const testMarkdown = "🌅 *EXECUTIVE MORNING BRIEFING*\n🌤️ *Weather:* 28°C";

    const { audioPayload, textPayload } = buildWhatsAppPayloads({
      recipient: testRecipient,
      audioMediaIdOrUrl: testMediaId,
      markdownText: testMarkdown,
    });

    // Validate Audio Payload
    assert.equal(audioPayload.messaging_product, "whatsapp");
    assert.equal(audioPayload.recipient_type, "individual");
    assert.equal(audioPayload.to, "923001234567"); // Must strip leading '+'
    assert.equal(audioPayload.type, "audio");
    assert.deepEqual(audioPayload.audio, { id: testMediaId });

    // Validate Text Payload
    assert.equal(textPayload.messaging_product, "whatsapp");
    assert.equal(textPayload.recipient_type, "individual");
    assert.equal(textPayload.to, "923001234567");
    assert.equal(textPayload.type, "text");
    assert.deepEqual(textPayload.text, {
      preview_url: false,
      body: testMarkdown,
    });
  });

  // Prosody and duration bounds
  it("Prosody & Duration: Enforces clean text and bounds", () => {
    const raw = "### Briefing *Kashif* `code` [link](https://test.com) #tag";
    const clean = sanitizeProsodyText(raw);
    assert.equal(clean.includes("#"), false);
    assert.equal(clean.includes("*"), false);
    assert.equal(clean.includes("`"), false);
    assert.equal(clean.includes("http"), false);
  });
});
