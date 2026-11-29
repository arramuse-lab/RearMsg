/* =========================================================================
 * features.js — Fitur RearMsg
 *   - ProximityAlert   : zona jarak AMAN / WASPADA / BAHAYA + bunyi & getar
 *   - DetectionHistory : log deteksi, statistik, ekspor CSV
 * ========================================================================= */
(function (root) {
  "use strict";

  const ZONE_ORDER = { NONE: 0, AMAN: 1, WASPADA: 2, BAHAYA: 3 };

  // -----------------------------------------------------------------------
  // Peringatan jarak
  // -----------------------------------------------------------------------
  class ProximityAlert {
    constructor(options) {
      const o = options || {};
      this.dangerM = o.dangerM !== undefined ? o.dangerM : 3;
      this.warnM = o.warnM !== undefined ? o.warnM : 7;
      // Histeresis: zona hanya turun tingkat bila jarak melewati ambang + margin,
      // agar banner tidak berkedip saat jarak berfluktuasi di sekitar ambang.
      this.hysteresisM = o.hysteresisM !== undefined ? o.hysteresisM : 0.4;
      this.soundEnabled = !!o.soundEnabled;
      this.vibrateEnabled = o.vibrateEnabled !== undefined ? !!o.vibrateEnabled : true;
      this.zone = "NONE";
      this.audioCtx = null;
      this.lastCueAt = 0;
      this.nowFn = o.nowFn || (() => Date.now());
    }

    setThresholds(dangerM, warnM) {
      const d = Math.max(0.5, Number(dangerM) || this.dangerM);
      const w = Math.max(d + 0.5, Number(warnM) || this.warnM);
      this.dangerM = d;
      this.warnM = w;
    }

    rawZone(distanceM) {
      if (distanceM === null || distanceM === undefined || !Number.isFinite(distanceM)) return "NONE";
      if (distanceM <= this.dangerM) return "BAHAYA";
      if (distanceM <= this.warnM) return "WASPADA";
      return "AMAN";
    }

    /**
     * Mengevaluasi zona. `isStream` mengaktifkan histeresis (untuk gambar
     * tunggal zona dihitung langsung tanpa memori).
     */
    evaluate(distanceM, isStream) {
      const next = this.rawZone(distanceM);
      let zone = next;
      if (isStream && next !== "NONE" && ZONE_ORDER[next] < ZONE_ORDER[this.zone]) {
        // Turun tingkat (mis. BAHAYA -> WASPADA): wajib melewati ambang + margin.
        const boundary = this.zone === "BAHAYA" ? this.dangerM : this.warnM;
        if (distanceM <= boundary + this.hysteresisM) zone = this.zone;
      }
      this.zone = zone;
      return { zone, distanceM: zone === "NONE" ? null : distanceM, message: this.messageFor(zone, distanceM) };
    }

    messageFor(zone, d) {
      const dist = Number.isFinite(d) ? "~" + d.toFixed(1) + " m" : "";
      switch (zone) {
        case "BAHAYA": return "BAHAYA — kendaraan sangat dekat (" + dist + "). Jaga jarak / hentikan mundur!";
        case "WASPADA": return "WASPADA — kendaraan mendekat (" + dist + "). Kurangi kecepatan.";
        case "AMAN": return "AMAN — kendaraan terdeteksi pada jarak " + dist + ".";
        default: return "Tidak ada kendaraan — tidak ada peringatan jarak.";
      }
    }

    /** Harus dipanggil dari gestur pengguna (klik) agar AudioContext diizinkan browser. */
    enableSound(enabled) {
      this.soundEnabled = !!enabled;
      if (this.soundEnabled && !this.audioCtx) {
        const Ctx = root.AudioContext || root.webkitAudioContext;
        if (Ctx) {
          try { this.audioCtx = new Ctx(); } catch (_) { this.audioCtx = null; }
        }
      }
      if (this.audioCtx && this.audioCtx.state === "suspended") this.audioCtx.resume().catch(() => {});
    }

    /** Memutar bunyi / getar sesuai zona dengan pembatasan frekuensi. */
    cue(zone) {
      if (zone !== "BAHAYA" && zone !== "WASPADA") return false;
      const interval = zone === "BAHAYA" ? 600 : 1500;
      const t = this.nowFn();
      if (t - this.lastCueAt < interval) return false;
      this.lastCueAt = t;

      if (this.soundEnabled && this.audioCtx) {
        try {
          const ctx = this.audioCtx;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "square";
          osc.frequency.value = zone === "BAHAYA" ? 1320 : 880;
          gain.gain.setValueAtTime(0.0001, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.18, ctx.currentTime + 0.01);
          gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.16);
          osc.connect(gain).connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.18);
        } catch (_) { /* abaikan */ }
      }
      if (this.vibrateEnabled && root.navigator && typeof root.navigator.vibrate === "function") {
        try { root.navigator.vibrate(zone === "BAHAYA" ? [120, 60, 120] : 80); } catch (_) { /* abaikan */ }
      }
      return true;
    }

    reset() {
      this.zone = "NONE";
    }
  }

  // -----------------------------------------------------------------------
  // Riwayat deteksi
  // -----------------------------------------------------------------------
  const CSV_COLUMNS = [
    ["time", "Waktu"],
    ["source", "Sumber"],
    ["category", "Kategori"],
    ["color", "Warna"],
    ["confidence", "Skor (%)"],
    ["distanceM", "Jarak (m)"],
    ["zone", "Zona"],
    ["segment", "Segmen"],
    ["topMatch", "Kandidat Teratas"],
    ["backend", "Mesin"]
  ];

  function csvCell(value) {
    let s = value === null || value === undefined ? "" : String(value);
    // Cegah CSV/formula injection saat dibuka di Excel / Google Sheets.
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    if (/[",\n\r;]/.test(s)) s = '"' + s.replace(/"/g, '""') + '"';
    return s;
  }

  class DetectionHistory {
    constructor(options) {
      const o = options || {};
      this.maxEntries = o.maxEntries || 200;
      this.streamIntervalMs = o.streamIntervalMs || 1500;
      this.entries = [];
      this.lastStreamLogAt = 0;
      this.lastKey = "";
      this.nowFn = o.nowFn || (() => Date.now());
    }

    /**
     * Menambah entri. Untuk stream (kamera/video) dicatat maksimal tiap
     * `streamIntervalMs`, kecuali kategori atau zona berubah.
     * Mengembalikan true bila entri benar-benar ditambahkan.
     */
    add(entry, isStream) {
      const t = this.nowFn();
      const key = entry.category + "|" + entry.zone;
      if (isStream && key === this.lastKey && t - this.lastStreamLogAt < this.streamIntervalMs) return false;
      this.lastKey = key;
      this.lastStreamLogAt = t;
      this.entries.unshift({ ...entry, time: entry.time || new Date(t).toISOString() });
      if (this.entries.length > this.maxEntries) this.entries.length = this.maxEntries;
      return true;
    }

    clear() {
      this.entries = [];
      this.lastKey = "";
      this.lastStreamLogAt = 0;
    }

    stats() {
      const byCategory = {};
      let nearest = null;
      let danger = 0;
      for (const e of this.entries) {
        byCategory[e.category] = (byCategory[e.category] || 0) + 1;
        if (Number.isFinite(e.distanceM) && (nearest === null || e.distanceM < nearest)) nearest = e.distanceM;
        if (e.zone === "BAHAYA") danger++;
      }
      return { total: this.entries.length, byCategory, nearest, danger };
    }

    toCSV() {
      const header = CSV_COLUMNS.map((c) => csvCell(c[1])).join(",");
      const rows = this.entries.map((e) => CSV_COLUMNS.map((c) => csvCell(e[c[0]])).join(","));
      // BOM agar Excel membaca UTF-8 dengan benar.
      return "\uFEFF" + [header].concat(rows).join("\r\n");
    }
  }

  const api = { ProximityAlert, DetectionHistory, csvCell };
  if (typeof module === "object" && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== "undefined" ? window : globalThis);
