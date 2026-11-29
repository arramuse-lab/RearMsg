/* =========================================================================
 * db-cache.js — Manajer cache database kendaraan Indonesia
 *
 * - Memuat `vehicle-db-cache.json` dari server (fetch) dan menyimpannya ke
 *   IndexedDB (+ fallback localStorage) untuk start-up instan berikutnya.
 * - Strategi stale-while-revalidate: cache lokal dipakai lebih dulu, lalu
 *   versi server diperiksa di latar belakang (berdasarkan cacheVersion /
 *   generatedAt) dan menggantikan cache lokal jika lebih baru.
 * - Normalisasi & validasi data (stats dan indeks dihitung ulang dari data
 *   aktual) sehingga JSON impor yang tidak lengkap tidak membuat UI crash.
 * - Helper keamanan: escapeHtml() dan safeUrl() untuk mencegah XSS saat data
 *   database dirender ke HTML.
 * ========================================================================= */
(function (root) {
  "use strict";

  const DEFAULT_DB_URL = "./vehicle-db-cache.json";

  // -----------------------------------------------------------------------
  // Helper keamanan
  // -----------------------------------------------------------------------
  const HTML_ESCAPES = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

  function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);
  }

  /** Mengembalikan URL absolut http(s) yang valid, atau null (blok javascript:, data:, dll). */
  function safeUrl(value) {
    if (typeof value !== "string" || !value.trim()) return null;
    try {
      const u = new URL(value.trim());
      return u.protocol === "http:" || u.protocol === "https:" ? u.href : null;
    } catch (_) {
      return null;
    }
  }

  /** Mengizinkan path aset lokal aman (./assets/... atau assets/...) atau URL http(s). */
  function safeAssetUrl(value) {
    if (typeof value !== "string") return null;
    const s = value.trim();
    if (!s) return null;
    if (/^(\.\/)?assets\/[A-Za-z0-9/_\-.]+\.(jpg|jpeg|png|webp|svg)$/i.test(s) && !s.includes("..")) {
      return s;
    }
    return safeUrl(s);
  }

  const DEFAULT_PHOTOS = {
    SCOOTER: "./assets/vehicles/scooter.jpg",
    SPORT_CUB: "./assets/vehicles/sport-cub.jpg",
    MPV: "./assets/vehicles/mpv.jpg",
    SUV: "./assets/vehicles/suv.jpg",
    SEDAN: "./assets/vehicles/sedan.jpg",
    BUS: "./assets/vehicles/bus.jpg",
    PICKUP: "./assets/vehicles/pickup.jpg",
    TRUCK: "./assets/vehicles/truck.jpg"
  };

  // -----------------------------------------------------------------------
  // Normalisasi / validasi data cache
  // -----------------------------------------------------------------------
  function str(v, fallback) {
    if (v === null || v === undefined) return fallback || "";
    return String(v);
  }

  function buildIndexes(vehicles) {
    const byJenis = {};
    const byPhotoKey = {};
    const byBrand = {};
    for (const v of vehicles) {
      (byJenis[v.jenis] = byJenis[v.jenis] || []).push(v.id);
      if (v.photoKey) (byPhotoKey[v.photoKey] = byPhotoKey[v.photoKey] || []).push(v.id);
      (byBrand[v.brand] = byBrand[v.brand] || []).push(v.id);
    }
    return { byJenis, byPhotoKey, byBrand };
  }

  /**
   * Memvalidasi & menormalkan objek cache. Melempar Error jika struktur dasar
   * tidak valid. Stats & indeks SELALU dihitung ulang dari data aktual agar
   * angka di UI tidak pernah berbeda dengan isi database.
   */
  function normalizeCache(parsed) {
    if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.vehicles) || !Array.isArray(parsed.segments)) {
      throw new Error("Format file cache JSON tidak valid (wajib memiliki array 'vehicles' dan 'segments').");
    }

    const photos = { ...DEFAULT_PHOTOS };
    if (parsed.photos && typeof parsed.photos === "object") {
      for (const [k, v] of Object.entries(parsed.photos)) {
        const clean = safeAssetUrl(v);
        if (clean) photos[k] = clean;
      }
    }

    const seenIds = new Set();
    const vehicles = [];
    parsed.vehicles.forEach((raw, i) => {
      if (!raw || typeof raw !== "object") return;
      const brand = str(raw.brand).trim();
      const model = str(raw.model).trim();
      if (!brand || !model) return; // entri tanpa merek/model dilewati
      let id = str(raw.id, "IDV-X" + (i + 1)).trim() || "IDV-X" + (i + 1);
      while (seenIds.has(id)) id = id + "-dup";
      seenIds.add(id);
      const engineNum = Number(raw.engine);
      const photoKey = str(raw.photoKey) || null;
      vehicles.push({
        id,
        jenis: str(raw.jenis, "Tidak diketahui"),
        njkb: str(raw.njkb),
        tipe: str(raw.tipe),
        brand,
        model,
        variant: str(raw.variant),
        engine: Number.isFinite(engineNum) ? engineNum : null,
        unit: str(raw.unit, "cc") || "cc",
        fuel: str(raw.fuel),
        trans: str(raw.trans),
        seats: Number.isFinite(Number(raw.seats)) ? Number(raw.seats) : null,
        roda: str(raw.roda),
        sim: str(raw.sim),
        photoKey,
        photo: safeAssetUrl(raw.photo) || (photoKey && photos[photoKey]) || null,
        physicalNote: str(raw.physicalNote),
        url: safeUrl(raw.url)
      });
    });

    if (vehicles.length === 0) {
      throw new Error("File cache JSON tidak berisi data kendaraan yang valid.");
    }

    const segments = parsed.segments
      .filter((s) => s && typeof s === "object")
      .map((s) => {
        const photoKey = str(s.photoKey) || null;
        return {
          code: str(s.code),
          jenis: str(s.jenis),
          njkb: str(s.njkb),
          tipe: str(s.tipe),
          roda: str(s.roda),
          sim: str(s.sim),
          photoKey,
          photo: safeAssetUrl(s.photo) || (photoKey && photos[photoKey]) || null,
          desc: str(s.desc),
          examples: str(s.examples),
          url: safeUrl(s.url)
        };
      });

    const categoryMeta = Array.isArray(parsed.categoryMeta)
      ? parsed.categoryMeta
          .filter((c) => c && typeof c === "object")
          .map((c) => {
            const pk = str(c.photoKey) || null;
            return {
              key: str(c.key, "ALL"),
              label: str(c.label),
              sub: str(c.sub),
              photoKey: pk,
              photo: safeAssetUrl(c.photo) || (pk && photos[pk]) || null
            };
          })
      : [];

    const brands = new Set(vehicles.map((v) => v.brand));
    const prevStats = parsed.stats && typeof parsed.stats === "object" ? parsed.stats : {};
    const origBytes = Number(prevStats.originalHtmlBytes);

    return {
      cacheVersion: str(parsed.cacheVersion, "0.0.0") || "0.0.0",
      source: str(parsed.source),
      sourceTitle: str(parsed.sourceTitle),
      generatedAt: str(parsed.generatedAt),
      stats: {
        totalBrands: brands.size,
        totalSegments: segments.length,
        totalModels: vehicles.length,
        totalPhotos: Object.keys(photos).length,
        originalHtmlBytes: Number.isFinite(origBytes) && origBytes > 0 ? origBytes : null
      },
      photos,
      photoLabels: parsed.photoLabels && typeof parsed.photoLabels === "object" ? { ...parsed.photoLabels } : {},
      categoryMeta,
      detectorMap: parsed.detectorMap && typeof parsed.detectorMap === "object" ? parsed.detectorMap : {},
      segments,
      vehicles,
      indexes: buildIndexes(vehicles)
    };
  }

  /** Membandingkan versi cache: >0 jika a lebih baru dari b. */
  function compareCacheVersion(a, b) {
    const pa = str(a && a.cacheVersion, "0").split(".").map((n) => parseInt(n, 10) || 0);
    const pb = str(b && b.cacheVersion, "0").split(".").map((n) => parseInt(n, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d !== 0) return d;
    }
    const ta = Date.parse(a && a.generatedAt) || 0;
    const tb = Date.parse(b && b.generatedAt) || 0;
    return ta - tb;
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return "-";
    if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(2) + " MB";
    return Math.round(bytes / 1024) + " KB";
  }

  // Heuristik cadangan bila detectorMap di JSON tidak memiliki `subtypes`.
  const FALLBACK_SUBTYPES = {
    MOBIL: { MPV: [1.32, 1.56], SUV: [0.9, 1.32], SEDAN: [1.56, 2.6] },
    MOTOR: { SCOOTER: [0.3, 1.05], SPORT_CUB: [1.05, 2.0] },
    TRUK: { PICKUP: [0.8, 1.45], TRUCK: [1.45, 3.5] }
  };

  // -----------------------------------------------------------------------
  // Manajer cache
  // -----------------------------------------------------------------------
  class VehicleDbCacheManager {
    constructor(options) {
      const opts = options || {};
      this.dbUrl = opts.dbUrl || DEFAULT_DB_URL;
      this.fetchImpl = opts.fetchImpl || (typeof fetch === "function" ? fetch.bind(root) : null);
      this.storage = opts.storage !== undefined ? opts.storage : null; // adapter opsional (untuk test)
      this.dbName = "VehicleIdCacheDB";
      this.storeName = "cacheStore";
      this.cacheKey = "id_vehicle_db_v1";
      this.data = null;
      this.lastLookupMs = 0;
      this.loadMs = 0;
      this.sourceLabel = "BELUM DIMUAT";
      this.onUpdate = typeof opts.onUpdate === "function" ? opts.onUpdate : null;
      this.revalidatePromise = null;
    }

    // ---------- Penyimpanan lokal ----------
    openIDB() {
      return new Promise((resolve, reject) => {
        if (typeof indexedDB === "undefined") return reject(new Error("no-idb"));
        const req = indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = (e) => {
          const db = e.target.result;
          if (!db.objectStoreNames.contains(this.storeName)) db.createObjectStore(this.storeName);
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = () => reject(req.error || new Error("idb-err"));
      });
    }

    async readLocal() {
      if (this.storage) return this.storage.read();
      try {
        const db = await this.openIDB();
        const cached = await new Promise((resolve, reject) => {
          const tx = db.transaction(this.storeName, "readonly");
          const req = tx.objectStore(this.storeName).get(this.cacheKey);
          req.onsuccess = () => resolve(req.result || null);
          req.onerror = () => reject(req.error);
        });
        if (cached) return { data: cached, source: "INDEXEDDB" };
      } catch (_) { /* lanjut ke localStorage */ }
      try {
        const raw = typeof localStorage !== "undefined" ? localStorage.getItem(this.cacheKey) : null;
        if (raw) return { data: JSON.parse(raw), source: "LOCALSTORAGE" };
      } catch (_) { /* abaikan */ }
      return null;
    }

    async writeLocal(payload) {
      if (this.storage) return this.storage.write(payload);
      try {
        const db = await this.openIDB();
        await new Promise((resolve, reject) => {
          const tx = db.transaction(this.storeName, "readwrite");
          tx.objectStore(this.storeName).put(payload, this.cacheKey);
          tx.oncomplete = () => resolve(true);
          tx.onerror = () => reject(tx.error);
        });
      } catch (_) { /* abaikan */ }
      try {
        if (typeof localStorage !== "undefined") localStorage.setItem(this.cacheKey, JSON.stringify(payload));
      } catch (_) { /* kuota penuh, abaikan */ }
    }

    // ---------- Jaringan ----------
    async fetchRemote() {
      if (!this.fetchImpl) return null;
      try {
        const res = await this.fetchImpl(this.dbUrl, { cache: "no-cache" });
        if (!res || !res.ok) return null;
        return normalizeCache(await res.json());
      } catch (_) {
        return null;
      }
    }

    /**
     * Memeriksa versi server. Mengganti data aktif jika versi server lebih
     * baru (atau `force`). Mengembalikan true jika data diganti.
     */
    async revalidate(force) {
      const remote = await this.fetchRemote();
      if (!remote) return false;
      if (force || !this.data || compareCacheVersion(remote, this.data) > 0) {
        this.data = remote;
        this.sourceLabel = "SERVER";
        await this.writeLocal(remote);
        if (this.onUpdate) this.onUpdate(this.data);
        return true;
      }
      return false;
    }

    /**
     * Inisialisasi. `forceNetwork` = abaikan cache lokal dan ambil ulang dari server
     * (tombol "Segarkan Cache"). Melempar Error jika tidak ada sumber data sama sekali.
     */
    async init(forceNetwork) {
      const t0 = now();
      if (!forceNetwork) {
        const local = await this.readLocal();
        if (local && local.data) {
          try {
            this.data = normalizeCache(local.data);
            this.sourceLabel = local.source || "LOKAL";
            this.loadMs = elapsed(t0);
            this.lastLookupMs = this.loadMs;
            // Periksa pembaruan di latar belakang tanpa memblokir UI.
            this.revalidatePromise = this.revalidate(false).catch(() => false);
            return this.data;
          } catch (_) { /* cache lokal rusak -> ambil dari server */ }
        }
      }

      const replaced = await this.revalidate(true);
      this.loadMs = elapsed(t0);
      this.lastLookupMs = this.loadMs;
      if (!replaced && !this.data) {
        this.sourceLabel = "TIDAK TERSEDIA";
        throw new Error("Database tidak dapat dimuat dari " + this.dbUrl);
      }
      return this.data;
    }

    async importExternalJson(parsed) {
      const normalized = normalizeCache(parsed);
      this.data = normalized;
      this.sourceLabel = "FILE JSON";
      await this.writeLocal(normalized);
      return normalized;
    }

    sizeBytes() {
      if (!this.data) return 0;
      const json = JSON.stringify(this.data);
      if (typeof Blob !== "undefined") return new Blob([json]).size;
      return typeof Buffer !== "undefined" ? Buffer.byteLength(json) : json.length;
    }

    // ---------- Pencocokan hasil deteksi ----------
    /** Menentukan sub-tipe bodi (photoKey) berdasarkan kategori & rasio aspek bbox. */
    inferPhotoKeys(category, aspect) {
      const mapCfg = (this.data && this.data.detectorMap && this.data.detectorMap[category]) || null;
      const keys = mapCfg && Array.isArray(mapCfg.photoKeys) ? mapCfg.photoKeys : [];

      // Bentuk rentang dari JSON (subtypes) bila ada, kalau tidak pakai heuristik cadangan.
      const ranges = {};
      if (mapCfg && mapCfg.subtypes) {
        for (const k of Object.keys(mapCfg.subtypes)) {
          const s = mapCfg.subtypes[k];
          if (Number.isFinite(s.aspectMin) && Number.isFinite(s.aspectMax)) ranges[k] = [s.aspectMin, s.aspectMax];
        }
      }
      if (Object.keys(ranges).length === 0 && FALLBACK_SUBTYPES[category]) {
        Object.assign(ranges, FALLBACK_SUBTYPES[category]);
      }

      const rangeKeys = Object.keys(ranges);
      if (rangeKeys.length === 0) {
        // Kategori dengan satu bentuk (mis. BUS)
        return { keys: keys.length ? keys.slice() : [], certainty: keys.length === 1 ? "tinggi" : "rendah" };
      }

      const ranked = rangeKeys.map((k) => {
        const [min, max] = ranges[k];
        const center = (min + max) / 2;
        return { key: k, inside: aspect >= min && aspect <= max, dist: Math.abs(aspect - center) };
      }).sort((a, b) => (Number(b.inside) - Number(a.inside)) || (a.dist - b.dist));

      const inside = ranked.filter((r) => r.inside);
      if (inside.length === 1) return { keys: [inside[0].key], certainty: "tinggi" };
      if (inside.length > 1) return { keys: inside.map((r) => r.key), certainty: "sedang" };
      // Di luar semua rentang (mis. kendaraan tampak depan/belakang): bodi tidak dapat dipastikan.
      return { keys: ranked.map((r) => r.key), certainty: "rendah" };
    }

    matchDetection(primary) {
      const t0 = now();
      if (!primary || !this.data) {
        this.lastLookupMs = 0;
        return { segment: null, photoKey: null, photoLabel: "-", candidateKeys: [], certainty: "rendah", matches: [], totalMatched: 0, lookupMs: 0 };
      }

      const cat = primary.category; // MOBIL | MOTOR | BUS | TRUK
      const aspect = primary.bbox[2] / Math.max(1, primary.bbox[3]);
      const inferred = this.inferPhotoKeys(cat, aspect);
      const byPk = this.data.indexes.byPhotoKey || {};

      const seen = new Set();
      let matches = [];
      for (const k of inferred.keys) {
        for (const id of byPk[k] || []) {
          if (!seen.has(id)) { seen.add(id); matches.push(id); }
        }
      }
      const byId = new Map(this.data.vehicles.map((v) => [v.id, v]));
      matches = matches.map((id) => byId.get(id)).filter(Boolean);

      const mapCfg = this.data.detectorMap && this.data.detectorMap[cat];
      if (matches.length === 0 && mapCfg && Array.isArray(mapCfg.jenis)) {
        const jenisSet = new Set(mapCfg.jenis);
        matches = this.data.vehicles.filter((v) => jenisSet.has(v.jenis));
      }

      const photoKey = inferred.certainty === "rendah" ? null : inferred.keys[0] || null;
      const previewKey = photoKey || inferred.keys[0] || (matches[0] && matches[0].photoKey) || null;
      const segment = photoKey ? this.data.segments.find((s) => s.photoKey === photoKey) || null : null;
      const labels = this.data.photoLabels || {};
      const photoLabel = photoKey
        ? (labels[photoKey] || photoKey)
        : "Bodi tidak dapat dipastikan (kemungkinan tampak depan/belakang)";

      const lookupMs = Math.max(0.01, Number(elapsed(t0).toFixed(2)));
      this.lastLookupMs = lookupMs;

      return {
        segment,
        photoKey,
        photo: this.getPhotoFor(previewKey),
        photoLabel,
        candidateKeys: inferred.keys,
        certainty: inferred.certainty,
        aspect: Number(aspect.toFixed(2)),
        matches: matches.slice(0, 12),
        totalMatched: matches.length,
        lookupMs
      };
    }

    getPhotoFor(itemOrKey) {
      if (!itemOrKey) return null;
      if (typeof itemOrKey === "object") {
        if (itemOrKey.photo) return itemOrKey.photo;
        itemOrKey = itemOrKey.photoKey;
      }
      if (!itemOrKey) return null;
      const photos = (this.data && this.data.photos) || DEFAULT_PHOTOS;
      return photos[itemOrKey] || DEFAULT_PHOTOS[itemOrKey] || null;
    }

    // ---------- Pencarian (browser database) ----------
    searchVehicles(query, filters) {
      if (!this.data) return [];
      const f = filters || {};
      const tokens = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
      return this.data.vehicles.filter((v) => {
        if (f.jenis && f.jenis !== "ALL" && v.jenis !== f.jenis) return false;
        if (f.brand && v.brand !== f.brand) return false;
        if (f.photoKey && v.photoKey !== f.photoKey) return false;
        if (tokens.length === 0) return true;
        const hay = [v.brand, v.model, v.variant, v.tipe, v.njkb, v.fuel, v.trans, v.id, v.physicalNote].join(" ").toLowerCase();
        return tokens.every((t) => hay.includes(t));
      });
    }
  }

  function now() {
    return typeof performance !== "undefined" && performance.now ? performance.now() : Date.now();
  }

  function elapsed(t0) {
    return Math.max(0.01, Number((now() - t0).toFixed(2)));
  }

  const api = { VehicleDbCacheManager, normalizeCache, compareCacheVersion, escapeHtml, safeUrl, safeAssetUrl, formatBytes };
  if (typeof module === "object" && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== "undefined" ? window : globalThis);
