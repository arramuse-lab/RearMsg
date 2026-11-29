/* =========================================================================
 * detector.js — Mesin deteksi kendaraan hibrida
 *   AI COCO-SSD (TensorFlow.js) bila tersedia, fallback CV lokal multi-gate.
 *   Termasuk estimasi jarak (pinhole sederhana) + sampling warna dominan.
 * ========================================================================= */
(function (root) {
  "use strict";

  class VehicleDetectorEngine {
    constructor(options) {
      const opts = options || {};
      this.minConfidence = opts.minConfidence !== undefined ? opts.minConfidence : 0.55;
      this.fovCalibration = opts.fovCalibration !== undefined ? opts.fovCalibration : 1.0;
      this.emaAlpha = opts.emaAlpha !== undefined ? opts.emaAlpha : 0.35;
      this.model = null;
      this.activeBackend = "CV_LOKAL";
      this.smoothDist = null;
      this.emptyStreak = 0;

      this.realHeightM = { motorcycle: 1.12, car: 1.58, truck: 2.75, bus: 3.15 };
      this.classMap = {
        motorcycle: { category: "MOTOR", boxColor: "#f97316" },
        car: { category: "MOBIL", boxColor: "#38bdf8" },
        truck: { category: "TRUK", boxColor: "#60a5fa" },
        bus: { category: "BUS", boxColor: "#facc15" }
      };
    }

    async loadModel(timeoutMs) {
      const limit = timeoutMs || 12000;
      if (typeof cocoSsd === "undefined" || typeof tf === "undefined") {
        this.activeBackend = "CV_LOKAL";
        return false;
      }
      let timer = null;
      try {
        const loadPromise = cocoSsd.load({ base: "lite_mobilenet_v2" });
        const timeoutPromise = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), limit); });
        this.model = await Promise.race([loadPromise, timeoutPromise]);
        this.activeBackend = "COCO_SSD";
        return true;
      } catch (_) {
        this.model = null;
        this.activeBackend = "CV_LOKAL";
        return false;
      } finally {
        if (timer) clearTimeout(timer);
      }
    }

    resetTracker() {
      this.smoothDist = null;
      this.emptyStreak = 0;
    }

    estimateDistance(rawClass, bboxHeightPx, frameHeightPx) {
      const realH = this.realHeightM[rawClass] || 1.5;
      const ratio = Math.max(0.06, bboxHeightPx / Math.max(1, frameHeightPx));
      const rawDist = ((realH * 1.02) / ratio) * this.fovCalibration;
      return Number(Math.max(1.0, Math.min(35.0, rawDist)).toFixed(1));
    }

    classifyIndonesianColor(r, g, b) {
      const rn = r / 255, gn = g / 255, bn = b / 255;
      const max = Math.max(rn, gn, bn), min = Math.min(rn, gn, bn);
      const d = max - min;
      const s = max === 0 ? 0 : d / max;
      let h = 0;
      if (d > 0) {
        if (max === rn) h = ((gn - bn) / d) % 6;
        else if (max === gn) h = (bn - rn) / d + 2;
        else h = (rn - gn) / d + 4;
        h *= 60;
        if (h < 0) h += 360;
      }
      if (s < 0.20) {
        if (max >= 0.68) return "putih";
        if (max <= 0.28) return "hitam";
        return "abu-abu / perak";
      }
      if (h <= 20 || h >= 332) return "merah";
      if (h > 20 && h <= 42) return "oranye / cokelat";
      if (h > 42 && h <= 72) return "kuning";
      if (h > 72 && h <= 165) return "hijau";
      if (h > 165 && h <= 255) return "biru";
      return "ungu";
    }

    sampleDominantColor(sourceEl, bbox, colorCanvas) {
      if (!colorCanvas) return { colorName: "tidak diketahui", colorHex: "#64748b" };
      const ctx = colorCanvas.getContext("2d", { willReadFrequently: true });
      const srcW = sourceEl.videoWidth || sourceEl.naturalWidth || sourceEl.width || 0;
      const srcH = sourceEl.videoHeight || sourceEl.naturalHeight || sourceEl.height || 0;
      if (!srcW || !srcH) return { colorName: "tidak diketahui", colorHex: "#64748b" };

      const sx = Math.max(0, Math.min(srcW - 1, bbox[0] + bbox[2] * 0.22));
      const sy = Math.max(0, Math.min(srcH - 1, bbox[1] + bbox[3] * 0.24));
      const sw = Math.max(1, Math.min(srcW - sx, bbox[2] * 0.56));
      const sh = Math.max(1, Math.min(srcH - sy, bbox[3] * 0.52));

      ctx.clearRect(0, 0, colorCanvas.width, colorCanvas.height);
      ctx.drawImage(sourceEl, sx, sy, sw, sh, 0, 0, colorCanvas.width, colorCanvas.height);
      const data = ctx.getImageData(0, 0, colorCanvas.width, colorCanvas.height).data;

      let rSum = 0, gSum = 0, bSum = 0, count = 0;
      let satR = 0, satG = 0, satB = 0, satCount = 0;
      let brightR = 0, brightG = 0, brightB = 0, brightCount = 0;

      for (let i = 0; i < data.length; i += 16) {
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const sat = max === 0 ? 0 : (max - min) / max;
        rSum += r; gSum += g; bSum += b; count++;
        if (sat > 0.30 && max > 60) {
          satR += r; satG += g; satB += b; satCount++;
        } else if (max > 195 && sat < 0.20) {
          brightR += r; brightG += g; brightB += b; brightCount++;
        }
      }

      let r, g, b;
      if (satCount > count * 0.14) {
        r = Math.round(satR / satCount); g = Math.round(satG / satCount); b = Math.round(satB / satCount);
      } else if (brightCount > count * 0.20) {
        r = Math.round(brightR / brightCount); g = Math.round(brightG / brightCount); b = Math.round(brightB / brightCount);
      } else {
        r = Math.round(rSum / Math.max(1, count)); g = Math.round(gSum / Math.max(1, count)); b = Math.round(bSum / Math.max(1, count));
      }

      const hex = "#" + [r, g, b].map((v) => v.toString(16).padStart(2, "0")).join("").toUpperCase();
      return { colorName: this.classifyIndonesianColor(r, g, b), colorHex: hex };
    }

    /** Analisis CV lokal pada buffer piksel RGBA (bisa diuji tanpa DOM). */
    analyzePixels(data, w, h, frameW, frameH) {
      let bgR = 0, bgG = 0, bgB = 0, bgN = 0;
      for (let x = 0; x < w; x += 4) {
        for (const y of [2, h - 3]) {
          const idx = (y * w + x) * 4;
          bgR += data[idx]; bgG += data[idx + 1]; bgB += data[idx + 2]; bgN++;
        }
      }
      bgR /= Math.max(1, bgN); bgG /= Math.max(1, bgN); bgB /= Math.max(1, bgN);

      const scores = new Float32Array(w * h);
      const yMin = Math.floor(h * 0.12), yMax = Math.floor(h * 0.94);
      const xMin = Math.floor(w * 0.08), xMax = Math.floor(w * 0.92);
      let sumScore = 0, nScore = 0;
      let totalHoriz = 0, totalVert = 0;

      for (let y = yMin; y < yMax; y++) {
        for (let x = xMin; x < xMax; x++) {
          const i = (y * w + x) * 4;
          const ir = (y * w + Math.min(w - 1, x + 1)) * 4;
          const id = (Math.min(h - 1, y + 1) * w + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];

          const gx = (Math.abs(r - data[ir]) + Math.abs(g - data[ir + 1]) + Math.abs(b - data[ir + 2])) / 3;
          const gy = (Math.abs(r - data[id]) + Math.abs(g - data[id + 1]) + Math.abs(b - data[id + 2])) / 3;
          const grad = (gx + gy) * 0.5;
          if (gx > 18) totalVert++;
          if (gy > 18) totalHoriz++;

          const cdist = (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB)) / 3;
          const maxC = Math.max(r, g, b), minC = Math.min(r, g, b);
          const satBoost = maxC > 55 ? ((maxC - minC) / maxC) * 42 : 0;

          const dx = (x - w * 0.5) / (w * 0.45);
          const dy = (y - h * 0.56) / (h * 0.45);
          const centerW = Math.max(0.35, 1.15 - 0.55 * (dx * dx + dy * dy));

          const sc = (grad * 0.85 + cdist * 0.42 + satBoost) * centerW;
          scores[y * w + x] = sc;
          sumScore += sc;
          nScore++;
        }
      }

      const meanScore = sumScore / Math.max(1, nScore);
      // Gate 1: tolak adegan datar / minim detail
      if (meanScore < 13.5) return [];

      // Gate 2: tolak adegan yang didominasi garis vertikal (dinding, lemari, pintu)
      const edgeRatio = Math.min(totalHoriz, totalVert) / Math.max(1, Math.max(totalHoriz, totalVert));
      if (totalHoriz < 120 || totalVert < 120 || edgeRatio < 0.32) return [];

      const thresh = Math.max(26, meanScore * 1.48);
      const colHits = new Int32Array(w);
      const rowHits = new Int32Array(h);
      let fgTotal = 0;

      for (let y = yMin; y < yMax; y++) {
        for (let x = xMin; x < xMax; x++) {
          if (scores[y * w + x] > thresh) {
            colHits[x]++;
            rowHits[y]++;
            fgTotal++;
          }
        }
      }

      if (fgTotal < 180) return [];

      let bx0 = w, bx1 = 0, by0 = h, by1 = 0;
      for (let x = xMin; x < xMax; x++) {
        if (colHits[x] >= 7) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; }
      }
      for (let y = yMin; y < yMax; y++) {
        if (rowHits[y] >= 7) { if (y < by0) by0 = y; if (y > by1) by1 = y; }
      }

      const bw = bx1 - bx0;
      const bh = by1 - by0;
      if (bw < 20 || bh < 20) return [];

      const boxAreaRatio = (bw * bh) / (w * h);
      const fillDensity = fgTotal / Math.max(1, bw * bh);
      // Gate 3: tolak noise tersebar atau dinding penuh frame
      if (boxAreaRatio < 0.035 || boxAreaRatio > 0.82 || fillDensity < 0.19) return [];

      // Gate 4: bayangan bawah / ban / kolong kendaraan
      let bottomDark = 0, bottomN = 0;
      const yFootStart = Math.floor(by0 + bh * 0.72);
      for (let y = yFootStart; y <= by1; y++) {
        for (let x = bx0; x <= bx1; x++) {
          const idx = (y * w + x) * 4;
          const lum = (data[idx] + data[idx + 1] + data[idx + 2]) / 3;
          if (lum < 85) bottomDark++;
          bottomN++;
        }
      }
      const darkRatio = bottomDark / Math.max(1, bottomN);
      if (darkRatio < 0.12) return [];

      const aspect = bw / Math.max(1, bh);
      const rawClass = (aspect < 1.24 || (aspect < 1.40 && fillDensity < 0.25)) ? "motorcycle" : "car";

      const score = Math.min(0.92, 0.34 + (edgeRatio * 0.28) + Math.min(0.18, darkRatio * 0.35) + Math.min(0.16, fillDensity * 0.38));
      if (score < this.minConfidence) return [];

      const sx = frameW / w;
      const sy = frameH / h;
      return [{ class: rawClass, score, bbox: [bx0 * sx, by0 * sy, bw * sx, bh * sy] }];
    }

    detectLocalCV(sourceEl, frameW, frameH, workCanvas) {
      const w = workCanvas.width;
      const h = workCanvas.height;
      const ctx = workCanvas.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(sourceEl, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;
      return this.analyzePixels(data, w, h, frameW, frameH);
    }

    /**
     * Mengubah prediksi mentah menjadi hasil terstruktur + smoothing jarak.
     * `colorFn(bbox)` opsional untuk sampling warna (diinjeksi agar bisa diuji).
     */
    postProcess(rawPreds, frameW, frameH, isStream, colorFn) {
      const filtered = [];
      for (const p of rawPreds || []) {
        if (!p || p.score < this.minConfidence) continue;
        const mapped = this.classMap[p.class];
        if (!mapped) continue;
        const colorInfo = colorFn ? colorFn(p.bbox) : { colorName: "tidak diketahui", colorHex: "#64748b" };
        const areaScore = (p.bbox[2] * p.bbox[3]) / Math.max(1, frameW * frameH);
        filtered.push({
          rawClass: p.class,
          category: mapped.category,
          boxColor: mapped.boxColor,
          confidence: Number((p.score * 100).toFixed(1)),
          bbox: p.bbox.map((n) => Math.round(n)),
          colorName: colorInfo.colorName,
          colorHex: colorInfo.colorHex,
          distanceM: this.estimateDistance(p.class, p.bbox[3], frameH),
          areaRatio: Number((areaScore * 100).toFixed(1))
        });
      }

      filtered.sort((a, b) => b.areaRatio - a.areaRatio);
      if (filtered.length === 0) {
        this.emptyStreak++;
        if (!isStream || this.emptyStreak >= 3) this.smoothDist = null;
        return { vehicleInFrame: false, primary: null, all: filtered };
      }

      this.emptyStreak = 0;
      const rawDist = filtered[0].distanceM;
      const smoothed = isStream && this.smoothDist !== null
        ? Number((this.smoothDist * (1 - this.emaAlpha) + rawDist * this.emaAlpha).toFixed(1))
        : rawDist;
      this.smoothDist = smoothed;
      // Terapkan ke elemen yang sama agar canvas & panel hasil selalu konsisten.
      filtered[0] = { ...filtered[0], distanceM: smoothed, rawDistanceM: rawDist };
      return { vehicleInFrame: true, primary: filtered[0], all: filtered };
    }

    async detect(sourceEl, frameW, frameH, workCanvas, colorCanvas, isStream) {
      const t0 = performance.now();
      let rawPreds = [];
      let backend = this.activeBackend;

      if (this.model && this.activeBackend === "COCO_SSD") {
        try {
          rawPreds = await this.model.detect(sourceEl, 10, this.minConfidence);
        } catch (err) {
          if (err && err.name === "SecurityError") throw err;
          // Inferensi AI gagal sesaat (mis. konteks WebGL hilang): pakai CV lokal untuk frame ini.
          rawPreds = this.detectLocalCV(sourceEl, frameW, frameH, workCanvas);
          backend = "CV_LOKAL";
        }
      } else {
        rawPreds = this.detectLocalCV(sourceEl, frameW, frameH, workCanvas);
      }

      const latencyMs = Math.max(1, Math.round(performance.now() - t0));
      const colorFn = (bbox) => this.sampleDominantColor(sourceEl, bbox, colorCanvas);
      const res = this.postProcess(rawPreds, frameW, frameH, isStream, colorFn);
      return { ...res, backend, latencyMs };
    }
  }

  const api = { VehicleDetectorEngine };
  if (typeof module === "object" && module.exports) module.exports = api;
  else Object.assign(root, api);
})(typeof window !== "undefined" ? window : globalThis);
