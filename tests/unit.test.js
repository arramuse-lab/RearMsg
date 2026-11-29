"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const {
  VehicleDbCacheManager,
  normalizeCache,
  compareCacheVersion,
  escapeHtml,
  safeUrl,
  safeAssetUrl,
  formatBytes
} = require("../js/db-cache.js");
const { VehicleDetectorEngine } = require("../js/detector.js");
const { ProximityAlert, DetectionHistory, csvCell } = require("../js/features.js");

const realDb = JSON.parse(
  fs.readFileSync(path.join(__dirname, "..", "vehicle-db-cache.json"), "utf8")
);

test("escapeHtml, safeUrl & safeAssetUrl block XSS and path traversal", () => {
  assert.equal(escapeHtml('<img src=x onerror="alert(1)">'), "&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  assert.equal(escapeHtml("O'Reilly & Co"), "O&#39;Reilly &amp; Co");
  assert.equal(safeUrl("javascript:alert(1)"), null);
  assert.equal(safeUrl("data:text/html,<script>alert(1)</script>"), null);
  assert.equal(safeUrl("not a url"), null);
  assert.equal(safeUrl("https://www.toyota.astra.co.id/"), "https://www.toyota.astra.co.id/");
  assert.equal(safeUrl("http://example.com/path?a=1"), "http://example.com/path?a=1");

  assert.equal(safeAssetUrl("./assets/vehicles/mpv.jpg"), "./assets/vehicles/mpv.jpg");
  assert.equal(safeAssetUrl("./assets/../etc/passwd.jpg"), null);
  assert.equal(safeAssetUrl("javascript:alert(1)"), null);
  assert.equal(safeAssetUrl("data:image/svg+xml,<svg/>"), null);
});

test("normalizeCache preserves vehicle photos, categoryMeta and accurate stats from Gemini DB", () => {
  const norm = normalizeCache(realDb);
  assert.equal(norm.cacheVersion, "1.1.0");
  assert.equal(norm.source, "https://share.gemini.google/07p3en9uk1pg");
  assert.equal(norm.stats.totalModels, 82);
  assert.equal(norm.stats.totalSegments, 28);
  assert.equal(norm.stats.totalBrands, 17);
  assert.equal(norm.stats.totalPhotos, 8);
  assert.equal(norm.categoryMeta.length, 6);
  assert.equal(Object.keys(norm.indexes.byPhotoKey).length, 8);
  assert.ok(norm.vehicles.every((v) => typeof v.photo === "string" && v.photo.startsWith("./assets/vehicles/")));
});

test("normalizeCache handles minimal imported JSON without stats/indexes and strips unsafe URLs", () => {
  const minimal = {
    vehicles: [
      { id: "V1", brand: "Toyota", model: "Avanza", jenis: "Mobil Penumpang", photoKey: "MPV", url: "javascript:evil()" },
      { id: "V2", brand: "Honda", model: "Vario", jenis: "Sepeda Motor", photoKey: "SCOOTER", url: "https://astra-honda.com/" }
    ],
    segments: [{ code: "S1", photoKey: "MPV", tipe: "MPV" }]
  };
  const norm = normalizeCache(minimal);
  assert.equal(norm.stats.totalModels, 2);
  assert.equal(norm.stats.totalBrands, 2);
  assert.equal(norm.stats.totalSegments, 1);
  assert.equal(norm.vehicles[0].url, null);
  assert.equal(norm.vehicles[1].url, "https://astra-honda.com/");
  assert.deepEqual(norm.indexes.byPhotoKey.MPV, ["V1"]);

  assert.throws(() => normalizeCache({}), /tidak valid/i);
  assert.throws(() => normalizeCache({ vehicles: [], segments: [] }), /tidak berisi/i);
});

test("compareCacheVersion compares semver then generatedAt", () => {
  assert.ok(compareCacheVersion({ cacheVersion: "1.1.0" }, { cacheVersion: "1.0.9" }) > 0);
  assert.ok(compareCacheVersion({ cacheVersion: "1.0.0", generatedAt: "2026-12-01T00:00:00Z" }, { cacheVersion: "1.0.0", generatedAt: "2026-11-29T00:00:00Z" }) > 0);
  assert.equal(compareCacheVersion({ cacheVersion: "1.0.0", generatedAt: "2026-11-29T14:00:00Z" }, { cacheVersion: "1.0.0", generatedAt: "2026-11-29T14:00:00Z" }), 0);
});

test("VehicleDbCacheManager stale-while-revalidate fetches and updates newer remote cache", async () => {
  let stored = { ...realDb, cacheVersion: "0.9.0" };
  let updatedCount = 0;
  const storage = {
    read: async () => (stored ? { data: stored, source: "INDEXEDDB" } : null),
    write: async (p) => { stored = p; }
  };
  const fetchImpl = async () => ({
    ok: true,
    json: async () => ({ ...realDb, cacheVersion: "1.0.1" })
  });

  const mgr = new VehicleDbCacheManager({
    storage,
    fetchImpl,
    onUpdate: () => { updatedCount++; }
  });
  await mgr.init(false);
  assert.equal(mgr.sourceLabel, "INDEXEDDB");
  assert.equal(mgr.data.cacheVersion, "0.9.0");

  await mgr.revalidatePromise;
  assert.equal(mgr.sourceLabel, "SERVER");
  assert.equal(mgr.data.cacheVersion, "1.0.1");
  assert.equal(updatedCount, 1);
  assert.equal(stored.cacheVersion, "1.0.1");
});

test("matchDetection uses detectorMap.subtypes and handles ambiguous front/rear aspect ratios", async () => {
  const mgr = new VehicleDbCacheManager({
    storage: { read: async () => null, write: async () => {} },
    fetchImpl: async () => ({ ok: true, json: async () => realDb })
  });
  await mgr.init(true);

  // Side-profile sedan (aspect = 1.9) -> SEDAN high certainty
  const sedan = mgr.matchDetection({ category: "MOBIL", bbox: [0, 0, 380, 200] });
  assert.equal(sedan.photoKey, "SEDAN");
  assert.equal(sedan.certainty, "tinggi");
  assert.ok(sedan.matches.length > 0);

  // Front/rear square-ish car (aspect = 1.0) -> outside subtypes -> low certainty (returns broader candidates, does not falsely lock SUV)
  const frontCar = mgr.matchDetection({ category: "MOBIL", bbox: [0, 0, 200, 200] });
  assert.equal(frontCar.certainty, "rendah");
  assert.equal(frontCar.photoKey, null);
  assert.ok(frontCar.totalMatched >= 30);

  // Scooter narrow aspect (0.65)
  const scooter = mgr.matchDetection({ category: "MOTOR", bbox: [0, 0, 130, 200] });
  assert.equal(scooter.photoKey, "SCOOTER");
  assert.equal(scooter.certainty, "tinggi");

  // Search works across multiple tokens and filters
  const hybrids = mgr.searchVehicles("toyota hybrid", { jenis: "Mobil Penumpang" });
  assert.ok(hybrids.some((v) => v.model.includes("Innova")));
});

test("VehicleDetectorEngine applies EMA smoothing consistently to primary and all[0]", () => {
  const engine = new VehicleDetectorEngine({ minConfidence: 0.5, emaAlpha: 0.5 });
  const r1 = engine.postProcess([{ class: "car", score: 0.9, bbox: [100, 100, 200, 200] }], 800, 500, true);
  assert.equal(r1.vehicleInFrame, true);
  assert.equal(r1.primary.distanceM, r1.all[0].distanceM);

  const r2 = engine.postProcess([{ class: "car", score: 0.9, bbox: [100, 100, 200, 100] }], 800, 500, true);
  assert.equal(r2.primary.distanceM, r2.all[0].distanceM);
  assert.notEqual(r2.primary.distanceM, r2.primary.rawDistanceM);

  // Flat scene rejected by analyzePixels
  const flat = new Uint8ClampedArray(160 * 100 * 4).fill(180);
  assert.deepEqual(engine.analyzePixels(flat, 160, 100, 640, 400), []);
});

test("ProximityAlert evaluates zones with hysteresis and rate-limits cues", () => {
  let now = 1000;
  const alert = new ProximityAlert({ dangerM: 3, warnM: 7, hysteresisM: 0.4, nowFn: () => now });

  assert.equal(alert.evaluate(null, true).zone, "NONE");
  assert.equal(alert.evaluate(10, true).zone, "AMAN");
  assert.equal(alert.evaluate(5, true).zone, "WASPADA");
  assert.equal(alert.evaluate(2.5, true).zone, "BAHAYA");

  // Hysteresis keeps BAHAYA at 3.2m (<= 3.0 + 0.4) during stream
  assert.equal(alert.evaluate(3.2, true).zone, "BAHAYA");
  // Drops to WASPADA once > 3.4m
  assert.equal(alert.evaluate(3.6, true).zone, "WASPADA");

  // Non-stream evaluates immediately without hysteresis
  assert.equal(alert.evaluate(2.5, false).zone, "BAHAYA");
  assert.equal(alert.evaluate(3.2, false).zone, "WASPADA");

  // Cue rate-limiting
  assert.equal(alert.cue("BAHAYA"), true);
  now += 200;
  assert.equal(alert.cue("BAHAYA"), false);
  now += 500;
  assert.equal(alert.cue("BAHAYA"), true);
});

test("DetectionHistory throttles streams, computes stats, and escapes CSV formulas", () => {
  let now = 1_700_000_000_000;
  const hist = new DetectionHistory({ streamIntervalMs: 1500, nowFn: () => now });

  assert.equal(hist.add({ source: "Kamera", category: "MOBIL", color: "putih", confidence: 88, distanceM: 4.5, zone: "WASPADA", segment: "MPV", topMatch: "Toyota Avanza", backend: "COCO_SSD" }, true), true);
  now += 500;
  // Same category + zone within 1500ms -> throttled
  assert.equal(hist.add({ source: "Kamera", category: "MOBIL", color: "putih", confidence: 89, distanceM: 4.3, zone: "WASPADA", segment: "MPV", topMatch: "Toyota Avanza", backend: "COCO_SSD" }, true), false);
  // Zone changed to BAHAYA -> logged immediately
  assert.equal(hist.add({ source: "Kamera", category: "MOBIL", color: "putih", confidence: 91, distanceM: 2.1, zone: "BAHAYA", segment: "MPV", topMatch: "=CMD()", backend: "COCO_SSD" }, true), true);

  const st = hist.stats();
  assert.equal(st.total, 2);
  assert.equal(st.nearest, 2.1);
  assert.equal(st.danger, 1);

  const csv = hist.toCSV();
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("'=CMD()"));
  assert.equal(csvCell("+1+1"), "'+1+1");
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(formatBytes(57166), "56 KB");
});
