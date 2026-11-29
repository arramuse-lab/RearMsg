/* =========================================================================
 * app.js — Kontroler UI, Canvas Render, Kamera/Video, & Integrasi RearMsg
 * ========================================================================= */
(function (root) {
  "use strict";

  const SAMPLE_URLS = {
    car: "./assets/samples/car.jpg",
    motorFront: "./assets/samples/motor-front.jpg",
    motorRear: "./assets/samples/motor-rear.jpg"
  };

  const SAMPLE_LABELS = {
    car: "Contoh: Mobil MPV",
    motorFront: "Contoh: Motor Depan",
    motorRear: "Contoh: Motor Belakang",
    empty: "Contoh: Ruang Kosong"
  };

  const TFJS_URL = "https://cdn.jsdelivr.net/npm/@tensorflow/tfjs@4.20.0/dist/tf.min.js";
  const COCO_URL = "https://cdn.jsdelivr.net/npm/@tensorflow-models/coco-ssd@2.2.3/dist/coco-ssd.min.js";
  const DETECT_INTERVAL_MS = 140;

  const {
    VehicleDbCacheManager,
    escapeHtml,
    safeUrl,
    safeAssetUrl,
    formatBytes,
    VehicleDetectorEngine,
    ProximityAlert,
    DetectionHistory
  } = root;

  const cacheMgr = new VehicleDbCacheManager({
    onUpdate: () => {
      lastDbRenderKey = "";
      updateCacheBanner();
      populateDbFilters();
      renderDbBrowser();
      if (currentMediaType === "image") runImageDetection(false);
    }
  });
  const engine = new VehicleDetectorEngine();
  const proximity = new ProximityAlert({ dangerM: 3.0, warnM: 7.0, soundEnabled: false, vibrateEnabled: true });
  const history = new DetectionHistory({ maxEntries: 200, streamIntervalMs: 1500 });

  // Status aplikasi
  let activeTab = "sample";
  let camStream = null;
  let camFacing = "environment";
  let loopSessionId = 0;
  let rafId = null;
  let isDetecting = false;
  let lastDetectAt = 0;
  let currentMediaType = "image"; // "image" | "video" | "camera"
  let currentSourceLabel = SAMPLE_LABELS.car;
  let activeVideoEl = null;
  let userPausedVideo = false;
  let activeObjectUrl = null;
  let lastDetections = [];
  let lastZone = "NONE";
  let lastDbRenderKey = "";
  let lastDetRenderKey = "";
  let activeSampleKey = "car";
  let selectedBrand = "";
  let catalogViewMode = "grid"; // "grid" | "list"

  const $ = (id) => document.getElementById(id);

  // -----------------------------------------------------------------------
  // Helper utilitas
  // -----------------------------------------------------------------------
  function revokeActiveObjectUrl() {
    if (activeObjectUrl) {
      try { URL.revokeObjectURL(activeObjectUrl); } catch (_) {}
      activeObjectUrl = null;
    }
  }

  function formatTimestamp(iso) {
    try {
      const d = new Date(iso);
      return d.toLocaleTimeString("id-ID", { hour12: false });
    } catch (_) {
      return String(iso || "");
    }
  }

  function fileTimestamp() {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, "0");
    return (
      d.getFullYear() +
      pad(d.getMonth() + 1) +
      pad(d.getDate()) +
      "-" +
      pad(d.getHours()) +
      pad(d.getMinutes()) +
      pad(d.getSeconds())
    );
  }

  function triggerDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function loadExternalScript(src, timeoutMs) {
    return new Promise((resolve, reject) => {
      const s = document.createElement("script");
      s.src = src;
      s.async = true;
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          s.remove();
          reject(new Error("script-timeout"));
        }
      }, timeoutMs || 10000);
      s.onload = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve(true);
        }
      };
      s.onerror = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          s.remove();
          reject(new Error("script-error"));
        }
      };
      document.head.appendChild(s);
    });
  }

  async function loadAiInBackground() {
    try {
      if (typeof root.tf === "undefined") await loadExternalScript(TFJS_URL, 10000);
      if (typeof root.cocoSsd === "undefined") await loadExternalScript(COCO_URL, 10000);
      const aiLoaded = await engine.loadModel(12000);
      if (aiLoaded) {
        setModelStatus("ready", "AI COCO-SSD AKTIF");
        if (currentMediaType === "image") {
          runImageDetection(false);
        } else if (activeVideoEl && userPausedVideo) {
          runSingleVideoFrameDetection(activeVideoEl, false);
        }
        return true;
      }
    } catch (_) {
      // Lanjut pakai CV lokal
    }
    setModelStatus("cv", "CV LOKAL AKTIF (AI OFFLINE)");
    return false;
  }

  // -----------------------------------------------------------------------
  // Status bar & cache banner
  // -----------------------------------------------------------------------
  function setModelStatus(cls, text) {
    const pill = $("modelStatusPill");
    const txt = $("modelStatusText");
    if (pill) pill.className = "status-pill" + (cls ? " " + cls : "");
    if (txt) txt.textContent = text;
  }

  function setCachePill(cls, text) {
    const pill = $("cacheStatusPill");
    const txt = $("cacheStatusText");
    if (pill) pill.className = "status-pill" + (cls ? " " + cls : "");
    if (txt) txt.textContent = text;
  }

  function updateCacheBanner() {
    const detail = $("cacheInfoDetail");
    const mCache = $("mCacheMs");
    const d = cacheMgr.data;
    if (!d) {
      setCachePill("error", "CACHE: TIDAK TERSEDIA");
      if (detail) detail.textContent = "Database gagal dimuat. Klik Impor JSON atau Segarkan Cache.";
      if (mCache) mCache.textContent = "-- ms";
      return;
    }

    const s = d.stats || {};
    const sizeText = formatBytes(cacheMgr.sizeBytes());
    const origText = s.originalHtmlBytes ? " vs " + formatBytes(s.originalHtmlBytes) : "";
    setCachePill("ready", "CACHE " + cacheMgr.sourceLabel + " (" + cacheMgr.lastLookupMs + " ms)");
    if (detail) {
      detail.textContent =
        (s.totalModels || d.vehicles.length) + " tipe • " +
        (s.totalSegments || d.segments.length) + " segmen • " +
        (s.totalBrands || 0) + " merek (" + sizeText + origText + ")";
    }
    if (mCache) mCache.textContent = cacheMgr.lastLookupMs + " ms";
  }

  // -----------------------------------------------------------------------
  // Render canvas + label aman tepi + indikator zona RearMsg
  // -----------------------------------------------------------------------
  function renderFrameToCanvas(sourceEl, srcW, srcH, detections, zone) {
    const canvas = $("displayCanvas");
    if (!canvas || !srcW || !srcH) return;
    const cw = canvas.width;
    const ch = canvas.height;
    const ctx = canvas.getContext("2d");

    ctx.fillStyle = "#030712";
    ctx.fillRect(0, 0, cw, ch);

    const scale = Math.min(cw / srcW, ch / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const offX = (cw - drawW) / 2;
    const offY = (ch - drawH) / 2;

    ctx.drawImage(sourceEl, offX, offY, drawW, drawH);

    if (detections && detections.length > 0) {
      for (let i = 0; i < detections.length; i++) {
        const d = detections[i];
        const x = offX + d.bbox[0] * scale;
        const y = offY + d.bbox[1] * scale;
        const w = d.bbox[2] * scale;
        const h = d.bbox[3] * scale;

        const strokeColor = i === 0 && zone === "BAHAYA" ? "#ef4444" : d.boxColor;
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = i === 0 ? 3.5 : 2;
        ctx.strokeRect(x, y, w, h);

        const label = d.category + " " + d.confidence + "% | " + d.colorName + " | ~" + d.distanceM + "m";
        ctx.font = "700 13px 'IBM Plex Mono', monospace";
        const tw = Math.min(cw - 8, ctx.measureText(label).width + 14);
        const th = 24;
        const lx = Math.max(4, Math.min(cw - tw - 4, x));
        const rawLy = y > th + 6 ? y - th - 2 : y + 4;
        const ly = Math.max(4, Math.min(ch - th - 4, rawLy));

        ctx.fillStyle = strokeColor;
        ctx.fillRect(lx, ly, tw, th);
        ctx.fillStyle = strokeColor === "#ef4444" ? "#ffffff" : "#000000";
        ctx.fillText(label, lx + 7, ly + 16, tw - 14);
      }

      if (zone === "BAHAYA" || zone === "WASPADA") {
        const badgeColor = zone === "BAHAYA" ? "#ef4444" : "#f59e0b";
        const badgeText = zone === "BAHAYA" ? "PERINGATAN: BAHAYA DEKAT" : "WASPADA: KENDARAAN MENDEKAT";
        ctx.font = "700 13px 'IBM Plex Mono', monospace";
        const bw = ctx.measureText(badgeText).width + 24;
        ctx.fillStyle = "rgba(15, 23, 42, 0.86)";
        ctx.fillRect(14, 14, bw, 32);
        ctx.strokeStyle = badgeColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(14, 14, bw, 32);
        ctx.fillStyle = badgeColor;
        ctx.fillText(badgeText, 26, 35);
      }
    } else {
      ctx.fillStyle = "rgba(15, 23, 42, 0.82)";
      ctx.fillRect(14, 14, 240, 34);
      ctx.strokeStyle = "#ef4444";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(14, 14, 240, 34);
      ctx.fillStyle = "#fecaca";
      ctx.font = "700 13px 'IBM Plex Mono', monospace";
      ctx.fillText("TIDAK ADA KENDARAAN", 26, 36);
    }
  }

  // -----------------------------------------------------------------------
  // Render hasil, foto kendaraan, peringatan jarak, katalog visual & modal
  // -----------------------------------------------------------------------
  function fuelBadgeClass(fuel) {
    const f = String(fuel || "").toLowerCase();
    if (f.includes("listrik") || f.includes("bev")) return " fuel-ev";
    if (f.includes("hybrid")) return " fuel-hybrid";
    return "";
  }

  function renderVehicleItemHtml(v, showNote) {
    const engineTxt = v.engine !== null && v.engine !== undefined ? v.engine + " " + (v.unit || "cc") : "-";
    const metaParts = [v.tipe, engineTxt, v.fuel, v.sim].filter(Boolean);
    const link = safeUrl(v.url);
    const photo = safeAssetUrl(cacheMgr.getPhotoFor(v));
    const thumbHtml = photo
      ? `<img class="db-thumb" src="${escapeHtml(photo)}" alt="${escapeHtml(v.brand + " " + v.model)}" loading="lazy" />`
      : "";
    const linkHtml = link
      ? `<a href="${escapeHtml(link)}" target="_blank" rel="noopener noreferrer">Info</a>`
      : "";
    const pkTag = showNote && v.photoKey ? `<span class="tag">${escapeHtml(v.photoKey)}</span>` : "";
    const noteHtml = showNote && v.physicalNote ? `<div class="db-note">${escapeHtml(v.physicalNote)}</div>` : "";
    return (
      `<div class="db-item" data-vid="${escapeHtml(v.id)}" tabindex="0">` +
        `<div class="db-item-left">` +
          thumbHtml +
          `<div class="db-item-body">` +
            `<strong>${escapeHtml(v.brand)} ${escapeHtml(v.model)}</strong>` +
            (v.variant ? ` <span style="color:var(--muted);">(${escapeHtml(v.variant)})</span>` : "") +
            pkTag +
            `<div style="color:var(--muted);font-size:0.72rem;">${escapeHtml(metaParts.join(" • "))}</div>` +
            noteHtml +
          `</div>` +
        `</div>` +
        `<div class="db-item-actions">${linkHtml}</div>` +
      `</div>`
    );
  }

  function renderVehicleCardHtml(v) {
    const engineTxt = v.engine !== null && v.engine !== undefined ? v.engine + " " + (v.unit || "cc") : "-";
    const photo = safeAssetUrl(cacheMgr.getPhotoFor(v));
    const imgHtml = photo
      ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(v.brand + " " + v.model)}" loading="lazy" />`
      : "";
    const pkBadge = v.photoKey ? `<span class="veh-badge pk">${escapeHtml(v.photoKey)}</span>` : "";
    const fuelCls = fuelBadgeClass(v.fuel);
    return (
      `<article class="veh-card" data-vid="${escapeHtml(v.id)}" tabindex="0">` +
        `<div class="veh-card-photo">` +
          imgHtml +
          `<div class="veh-card-badges">` +
            `<span class="veh-badge">${escapeHtml(v.jenis)}</span>` +
            pkBadge +
          `</div>` +
        `</div>` +
        `<div class="veh-card-body">` +
          `<div class="veh-card-brand">${escapeHtml(v.brand)}</div>` +
          `<div class="veh-card-title">${escapeHtml(v.model)}</div>` +
          (v.variant ? `<div class="veh-card-variant">${escapeHtml(v.variant)}</div>` : "") +
          `<div class="veh-card-specs">` +
            `<span class="spec-pill">${escapeHtml(engineTxt)}</span>` +
            (v.fuel ? `<span class="spec-pill${fuelCls}">${escapeHtml(v.fuel)}</span>` : "") +
            (v.sim ? `<span class="spec-pill">${escapeHtml(v.sim)}</span>` : "") +
          `</div>` +
          (v.physicalNote ? `<div class="veh-card-note">${escapeHtml(v.physicalNote)}</div>` : "") +
        `</div>` +
      `</article>`
    );
  }

  function openVehicleModal(vid) {
    if (!cacheMgr.data || !vid) return;
    const v = cacheMgr.data.vehicles.find((x) => x.id === vid);
    if (!v) return;
    const modal = $("vehicleModal");
    if (!modal) return;

    const photo = safeAssetUrl(cacheMgr.getPhotoFor(v));
    const labels = cacheMgr.data.photoLabels || {};
    $("modalTitle").textContent = v.brand + " " + v.model;
    $("modalSubtitle").textContent = [v.variant, v.tipe].filter(Boolean).join(" • ");

    const imgEl = $("modalPhoto");
    if (imgEl) {
      imgEl.src = photo || "";
      imgEl.alt = v.brand + " " + v.model;
    }
    $("modalPhotoCaption").textContent = (v.photoKey ? v.photoKey + " — " : "") + (labels[v.photoKey] || v.jenis);

    const engineTxt = v.engine !== null && v.engine !== undefined ? v.engine + " " + (v.unit || "cc") : "-";
    const specs = [
      ["Jenis UU 22/2009", v.jenis || "-"],
      ["Klasifikasi NJKB", v.njkb || "-"],
      ["Segmen", v.tipe || "-"],
      ["Mesin / Tenaga", engineTxt],
      ["Bahan Bakar", v.fuel || "-"],
      ["Transmisi", v.trans || "-"],
      ["Kapasitas", v.seats ? v.seats + " Kursi" : "-"],
      ["Konfigurasi Roda", v.roda || "-"],
      ["Golongan SIM", v.sim || "-"]
    ];
    $("modalSpecs").innerHTML = specs
      .map(
        ([lbl, val]) =>
          `<div class="modal-spec-box"><div class="modal-spec-label">${escapeHtml(lbl)}</div><div class="modal-spec-val">${escapeHtml(val)}</div></div>`
      )
      .join("");

    $("modalNote").textContent = v.physicalNote || "Tidak ada catatan ciri fisik tambahan.";
    $("modalId").textContent = "ID Database: " + v.id;

    const linkEl = $("modalLink");
    const link = safeUrl(v.url);
    if (linkEl) {
      if (link) {
        linkEl.href = link;
        linkEl.hidden = false;
      } else {
        linkEl.hidden = true;
      }
    }

    modal.hidden = false;
  }

  function closeVehicleModal() {
    const modal = $("vehicleModal");
    if (modal) modal.hidden = true;
  }

  function updateProximityBanner(alertRes) {
    const banner = $("proximityBanner");
    const zoneEl = $("proximityZone");
    const textEl = $("proximityText");
    if (!banner) return;
    banner.className = "alert-banner zone-" + alertRes.zone;
    if (zoneEl) zoneEl.textContent = alertRes.zone === "NONE" ? "—" : alertRes.zone;
    if (textEl) textEl.textContent = alertRes.message;
  }

  function renderTelemetry(result, isStream, logToHistory) {
    if (!result) return;
    const mDet = $("mDetected");
    const mEng = $("mEngine");
    const mLat = $("mLatency");
    const mCache = $("mCacheMs");
    const resBox = $("primaryResultBox");
    const chip = $("resColorChip");
    const mainLbl = $("resMainLabel");
    const subLbl = $("resSubLabel");
    const photoWrap = $("resVehiclePhotoWrap");
    const photoImg = $("resVehiclePhoto");
    const photoTag = $("resPhotoTag");
    const listEl = $("detList");
    const dbList = $("dbMatchList");
    const dbMeta = $("dbMatchMeta");

    if (mEng) mEng.textContent = result.backend === "COCO_SSD" ? "AI COCO-SSD" : "CV LOKAL";
    if (mLat) mLat.textContent = result.latencyMs + " ms";

    const alertRes = proximity.evaluate(
      result.vehicleInFrame && result.primary ? result.primary.distanceM : null,
      !!isStream
    );
    lastZone = alertRes.zone;
    updateProximityBanner(alertRes);
    if (isStream && (alertRes.zone === "BAHAYA" || alertRes.zone === "WASPADA")) {
      proximity.cue(alertRes.zone);
    }

    if (result.vehicleInFrame && result.primary) {
      const p = result.primary;
      const dbRes = cacheMgr.matchDetection(p);
      if (mCache) mCache.textContent = dbRes.lookupMs + " ms";
      if (mDet) mDet.textContent = p.category;
      if (resBox) {
        resBox.classList.remove("empty");
        resBox.classList.add("detected");
      }
      if (chip) chip.style.background = p.colorHex;
      if (mainLbl) mainLbl.textContent = p.category + " (" + p.colorName.toUpperCase() + ")";
      const segText = dbRes.segment ? dbRes.segment.tipe : dbRes.photoLabel;
      if (subLbl) {
        subLbl.textContent =
          "Skor: " + p.confidence + "% | Jarak: ~" + p.distanceM + " m | Rasio: " + dbRes.aspect + " | " + segText;
      }

      const refPhoto = safeAssetUrl(dbRes.photo);
      if (photoWrap && photoImg) {
        if (refPhoto) {
          if (photoImg.getAttribute("src") !== refPhoto) photoImg.src = refPhoto;
          photoImg.alt = "Referensi " + (dbRes.photoKey || p.category);
          if (photoTag) photoTag.textContent = dbRes.photoKey || p.category;
          photoWrap.hidden = false;
        } else {
          photoWrap.hidden = true;
        }
      }

      if (dbMeta) {
        const certTxt = dbRes.certainty === "rendah" ? " • sudut tidak pasti" : "";
        dbMeta.textContent = dbRes.totalMatched + " tipe cocok (" + dbRes.lookupMs + " ms)" + certTxt;
      }

      const dbKey = (dbRes.photoKey || "ANY") + "|" + dbRes.certainty + "|" + dbRes.matches.map((v) => v.id).join(",");
      if (dbList && dbKey !== lastDbRenderKey) {
        lastDbRenderKey = dbKey;
        if (dbRes.matches.length === 0) {
          dbList.innerHTML = '<div class="res-sub-label">Database belum tersedia atau belum ada kandidat cocok.</div>';
        } else {
          dbList.innerHTML = dbRes.matches.map((v) => renderVehicleItemHtml(v, false)).join("");
        }
      }

      if (logToHistory !== false) {
        const top = dbRes.matches[0];
        const added = history.add(
          {
            source: currentSourceLabel,
            category: p.category,
            color: p.colorName,
            confidence: p.confidence,
            distanceM: p.distanceM,
            zone: alertRes.zone,
            segment: dbRes.photoKey || "-",
            topMatch: top ? top.brand + " " + top.model : "-",
            backend: result.backend
          },
          !!isStream
        );
        if (added) renderHistory();
      }
    } else {
      if (mCache) mCache.textContent = "0 ms";
      if (mDet) mDet.textContent = "TIDAK ADA";
      if (resBox) {
        resBox.classList.remove("detected");
        resBox.classList.add("empty");
      }
      if (photoWrap) photoWrap.hidden = true;
      if (chip) chip.style.background = "#1e293b";
      if (mainLbl) mainLbl.textContent = "TIDAK ADA KENDARAAN";
      if (subLbl) {
        subLbl.textContent =
          "Tidak ditemukan mobil, motor, bus, atau truk di atas ambang " + Math.round(engine.minConfidence * 100) + "%.";
      }
      if (dbMeta) dbMeta.textContent = "0 kandidat";
      if (dbList && lastDbRenderKey !== "EMPTY") {
        lastDbRenderKey = "EMPTY";
        dbList.innerHTML = '<div class="res-sub-label">Tidak ada kendaraan terdeteksi — perbandingan database dilewati.</div>';
      }
    }

    const detKey = result.all.length === 0
      ? "EMPTY"
      : result.all.map((d) => [d.category, d.colorName, d.confidence, d.distanceM].join(":")).join("|");
    if (listEl && detKey !== lastDetRenderKey) {
      lastDetRenderKey = detKey;
      if (result.all.length === 0) {
        listEl.innerHTML = '<div class="res-sub-label">Tidak ada kendaraan pada frame ini.</div>';
      } else {
        listEl.innerHTML = result.all
          .map(
            (d) =>
              `<div class="det-item">` +
                `<span><strong style="color:${escapeHtml(d.boxColor)};">${escapeHtml(d.category)}</strong> - ${escapeHtml(d.colorName)}</span>` +
                `<span>${escapeHtml(d.confidence)}% | ~${escapeHtml(d.distanceM)}m</span>` +
              `</div>`
          )
          .join("");
      }
    }
  }

  // -----------------------------------------------------------------------
  // Browser database visual (kategori berfoto, chip merek, grid kartu foto)
  // -----------------------------------------------------------------------
  function renderCategoryStrip() {
    const strip = $("dbCategoryStrip");
    const d = cacheMgr.data;
    if (!strip || !d) return;

    const currentJenis = $("dbJenisSelect") ? $("dbJenisSelect").value : "";
    const meta = d.categoryMeta && d.categoryMeta.length > 0
      ? d.categoryMeta
      : [
          { key: "ALL", label: "Semua Jenis", sub: "Seluruh Kategori", photoKey: "MPV" },
          ...Object.keys(d.indexes.byJenis || {}).map((j) => ({
            key: j,
            label: j,
            sub: (d.indexes.byJenis[j] || []).length + " model",
            photoKey: (d.vehicles.find((v) => v.jenis === j) || {}).photoKey || "MPV"
          }))
        ];

    strip.innerHTML = meta
      .map((c) => {
        const isAll = c.key === "ALL";
        const count = isAll ? d.vehicles.length : (d.indexes.byJenis[c.key] || []).length;
        const active = (isAll && !currentJenis) || (!isAll && currentJenis === c.key);
        const photo = safeAssetUrl(c.photo || cacheMgr.getPhotoFor(c.photoKey));
        return (
          `<button type="button" class="cat-card${active ? " active" : ""}" data-cat="${escapeHtml(isAll ? "" : c.key)}">` +
            `<div class="cat-card-img-wrap">` +
              (photo ? `<img src="${escapeHtml(photo)}" alt="${escapeHtml(c.label)}" loading="lazy" />` : "") +
              `<span class="cat-count">${escapeHtml(count)}</span>` +
            `</div>` +
            `<div class="cat-card-meta">` +
              `<div class="cat-card-title">${escapeHtml(c.label)}</div>` +
              `<div class="cat-card-sub">${escapeHtml(c.sub || "")}</div>` +
            `</div>` +
          `</button>`
        );
      })
      .join("");
  }

  function renderBrandStrip() {
    const bar = $("dbBrandStrip");
    const d = cacheMgr.data;
    if (!bar || !d) return;

    const jenis = $("dbJenisSelect") ? $("dbJenisSelect").value : "";
    const scoped = jenis ? d.vehicles.filter((v) => v.jenis === jenis) : d.vehicles;
    const counts = {};
    for (const v of scoped) counts[v.brand] = (counts[v.brand] || 0) + 1;

    if (selectedBrand && !counts[selectedBrand]) selectedBrand = "";
    const brands = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b));

    bar.innerHTML =
      `<button type="button" class="brand-chip${selectedBrand === "" ? " active" : ""}" data-brand="">Semua Merek <span>${scoped.length}</span></button>` +
      brands
        .map(
          (b) =>
            `<button type="button" class="brand-chip${selectedBrand === b ? " active" : ""}" data-brand="${escapeHtml(b)}">${escapeHtml(b)} <span>${counts[b]}</span></button>`
        )
        .join("");
  }

  function populateDbFilters() {
    const jenisSel = $("dbJenisSelect");
    const pkSel = $("dbPhotoKeySelect");
    const d = cacheMgr.data;
    if (!d || !jenisSel || !pkSel) return;

    const prevJenis = jenisSel.value;
    const prevPk = pkSel.value;

    const jenisList = Object.keys(d.indexes.byJenis || {}).sort();
    jenisSel.innerHTML =
      '<option value="">Semua jenis</option>' +
      jenisList.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)} (${d.indexes.byJenis[j].length})</option>`).join("");
    if (jenisList.includes(prevJenis)) jenisSel.value = prevJenis;

    const pkList = Object.keys(d.indexes.byPhotoKey || {}).sort();
    const labels = d.photoLabels || {};
    pkSel.innerHTML =
      '<option value="">Semua bentuk bodi</option>' +
      pkList
        .map((k) => {
          const lbl = labels[k] ? k + " — " + labels[k] : k;
          return `<option value="${escapeHtml(k)}">${escapeHtml(lbl)} (${d.indexes.byPhotoKey[k].length})</option>`;
        })
        .join("");
    if (pkList.includes(prevPk)) pkSel.value = prevPk;

    renderCategoryStrip();
    renderBrandStrip();
  }

  function renderDbBrowser() {
    const listEl = $("dbBrowserList");
    const metaEl = $("dbBrowserMeta");
    const resetBtn = $("btnResetCatalog");
    if (!listEl) return;
    if (!cacheMgr.data) {
      listEl.innerHTML = '<div class="empty-text">Database belum dimuat.</div>';
      if (metaEl) metaEl.textContent = "0 tipe";
      return;
    }

    const query = $("dbSearchInput") ? $("dbSearchInput").value : "";
    const jenis = $("dbJenisSelect") ? $("dbJenisSelect").value : "";
    const photoKey = $("dbPhotoKeySelect") ? $("dbPhotoKeySelect").value : "";
    const results = cacheMgr.searchVehicles(query, { jenis, photoKey, brand: selectedBrand });

    if (resetBtn) resetBtn.hidden = !(query || jenis || photoKey || selectedBrand);

    if (metaEl) {
      metaEl.textContent = results.length + " dari " + cacheMgr.data.vehicles.length + " tipe";
    }
    listEl.classList.toggle("list-mode", catalogViewMode === "list");

    if (results.length === 0) {
      listEl.innerHTML = '<div class="empty-text">Tidak ada model yang cocok dengan filter pencarian.</div>';
      return;
    }
    listEl.innerHTML =
      catalogViewMode === "grid"
        ? results.map((v) => renderVehicleCardHtml(v)).join("")
        : results.map((v) => renderVehicleItemHtml(v, true)).join("");
  }

  // -----------------------------------------------------------------------
  // Riwayat deteksi & statistik
  // -----------------------------------------------------------------------
  function renderHistory() {
    const tbody = $("historyBody");
    const statTotal = $("statTotal");
    const statNearest = $("statNearest");
    const statDanger = $("statDanger");
    const statByCat = $("statByCategory");
    const btnCsv = $("btnExportCsv");
    const btnClr = $("btnClearHistory");

    const st = history.stats();
    if (statTotal) statTotal.textContent = String(st.total);
    if (statNearest) statNearest.textContent = st.nearest !== null ? "~" + st.nearest.toFixed(1) + " m" : "--";
    if (statDanger) statDanger.textContent = String(st.danger);

    const catEntries = Object.entries(st.byCategory);
    if (statByCat) {
      statByCat.textContent =
        catEntries.length === 0
          ? "Belum ada deteksi."
          : "Ringkasan: " + catEntries.map(([k, v]) => k + " (" + v + ")").join(" • ");
    }

    const empty = history.entries.length === 0;
    if (btnCsv) btnCsv.disabled = empty;
    if (btnClr) btnClr.disabled = empty;

    if (!tbody) return;
    if (empty) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-text">Belum ada deteksi.</td></tr>';
      return;
    }

    tbody.innerHTML = history.entries
      .slice(0, 60)
      .map(
        (e) =>
          `<tr>` +
            `<td>${escapeHtml(formatTimestamp(e.time))}</td>` +
            `<td>${escapeHtml(e.source)}</td>` +
            `<td><strong>${escapeHtml(e.category)}</strong></td>` +
            `<td>${escapeHtml(e.color)}</td>` +
            `<td>${escapeHtml(e.confidence)}%</td>` +
            `<td>~${escapeHtml(e.distanceM)} m</td>` +
            `<td class="zone-text-${escapeHtml(e.zone)}"><strong>${escapeHtml(e.zone)}</strong></td>` +
          `</tr>`
      )
      .join("");
  }

  // -----------------------------------------------------------------------
  // Deteksi gambar tunggal
  // -----------------------------------------------------------------------
  async function runImageDetection(logToHistory) {
    const img = $("sampleImg");
    if (!img || !img.complete || !img.naturalWidth) return;
    try {
      const res = await engine.detect(
        img,
        img.naturalWidth,
        img.naturalHeight,
        $("workCanvas"),
        $("colorCanvas"),
        false
      );
      if (res) {
        lastDetections = res.all;
        renderTelemetry(res, false, logToHistory !== false);
        renderFrameToCanvas(img, img.naturalWidth, img.naturalHeight, res.all, lastZone);
      }
    } catch (err) {
      const notice = $("fileProtocolNotice");
      if (err && err.name === "SecurityError" && notice) {
        notice.hidden = false;
      }
      const ph = $("stagePlaceholder");
      if (ph) {
        ph.style.display = "flex";
        ph.textContent = "Gagal membaca piksel gambar (" + (err && err.message ? err.message : "Error") + ").";
      }
    }
  }

  function createEmptyRoomDataUrl() {
    const c = document.createElement("canvas");
    c.width = 640;
    c.height = 420;
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#d8d5ce";
    ctx.fillRect(0, 0, 640, 420);
    ctx.fillStyle = "#b8b3aa";
    ctx.fillRect(140, 40, 360, 360);
    ctx.strokeStyle = "#78736a";
    ctx.lineWidth = 3;
    ctx.strokeRect(140, 40, 180, 360);
    ctx.strokeRect(320, 40, 180, 360);
    ctx.fillStyle = "#94a3b8";
    ctx.fillRect(306, 185, 8, 55);
    ctx.fillRect(326, 185, 8, 55);
    return c.toDataURL("image/jpeg", 0.9);
  }

  function showSample(key) {
    stopStreams();
    revokeActiveObjectUrl();
    activeSampleKey = key;
    currentMediaType = "image";
    currentSourceLabel = SAMPLE_LABELS[key] || "Gambar Contoh";
    const img = $("sampleImg");
    const ph = $("stagePlaceholder");
    if (ph) ph.style.display = "none";
    img.onload = () => {
      engine.resetTracker();
      proximity.reset();
      runImageDetection(true);
    };
    img.onerror = () => {
      if (ph) {
        ph.style.display = "flex";
        ph.textContent = "Gambar contoh gagal dimuat. Pastikan halaman dibuka melalui server HTTP atau GitHub Pages.";
      }
    };
    img.src = key === "empty" ? createEmptyRoomDataUrl() : SAMPLE_URLS[key];
  }

  // -----------------------------------------------------------------------
  // Loop render video/kamera terpisah dari inferensi ter-throttle
  // -----------------------------------------------------------------------
  async function runSingleVideoFrameDetection(videoEl, isStream) {
    if (!videoEl || videoEl.readyState < 2 || !videoEl.videoWidth) return;
    const session = loopSessionId;
    isDetecting = true;
    try {
      const res = await engine.detect(
        videoEl,
        videoEl.videoWidth,
        videoEl.videoHeight,
        $("workCanvas"),
        $("colorCanvas"),
        !!isStream
      );
      if (res && session === loopSessionId) {
        lastDetections = res.all;
        renderTelemetry(res, !!isStream, true);
        renderFrameToCanvas(videoEl, videoEl.videoWidth, videoEl.videoHeight, lastDetections, lastZone);
      }
    } catch (_) {
      // Abaikan frame yang gagal didekode sementara
    } finally {
      isDetecting = false;
    }
  }

  function startVideoLoop(videoEl) {
    const session = loopSessionId;
    activeVideoEl = videoEl;
    lastDetections = [];
    lastZone = "NONE";
    lastDetectAt = 0;

    function tick(ts) {
      if (session !== loopSessionId) return;
      if (videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
        // Selalu gambar frame halus ke canvas; JANGAN paksa play() jika user menjeda video.
        renderFrameToCanvas(videoEl, videoEl.videoWidth, videoEl.videoHeight, lastDetections, lastZone);
        if (!userPausedVideo && !isDetecting && ts - lastDetectAt >= DETECT_INTERVAL_MS) {
          lastDetectAt = ts;
          runSingleVideoFrameDetection(videoEl, true);
        }
      }
      rafId = requestAnimationFrame(tick);
    }

    rafId = requestAnimationFrame(tick);
  }

  function stopStreams() {
    loopSessionId++;
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    isDetecting = false;
    activeVideoEl = null;
    userPausedVideo = false;
    if (camStream) {
      camStream.getTracks().forEach((t) => t.stop());
      camStream = null;
    }
    const camVid = $("camVideo");
    const upVid = $("uploadVideo");
    if (camVid) camVid.srcObject = null;
    if (upVid) {
      upVid.pause();
      upVid.removeAttribute("src");
      upVid.load();
    }
    const btnStart = $("btnCamStart");
    const btnStop = $("btnCamStop");
    const btnToggle = $("btnToggleVidPlay");
    if (btnStart) btnStart.disabled = false;
    if (btnStop) btnStop.disabled = true;
    if (btnToggle) {
      btnToggle.hidden = true;
      btnToggle.textContent = "Jeda Video";
    }
  }

  async function startCamera() {
    stopStreams();
    revokeActiveObjectUrl();
    const camVid = $("camVideo");
    const ph = $("stagePlaceholder");
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (ph) {
        ph.style.display = "flex";
        ph.textContent =
          "Akses kamera live tidak tersedia di browser/konteks ini (perlu HTTPS atau localhost). Gunakan tombol 'Ambil Foto Kamera HP' di bawah.";
      }
      return;
    }
    try {
      try {
        camStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: camFacing }, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false
        });
      } catch (_) {
        camStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      }
      camVid.srcObject = camStream;
      await camVid.play();
      if (ph) ph.style.display = "none";
      $("btnCamStart").disabled = true;
      $("btnCamStop").disabled = false;
      currentMediaType = "camera";
      currentSourceLabel = camFacing === "environment" ? "Kamera Belakang" : "Kamera Depan";
      engine.resetTracker();
      proximity.reset();
      startVideoLoop(camVid);
    } catch (err) {
      if (ph) {
        ph.style.display = "flex";
        ph.textContent =
          "Kamera live tidak diizinkan (" +
          (err && err.name ? err.name : "Diblokir") +
          "). Gunakan tombol 'Ambil Foto Kamera HP' atau unggah foto/video.";
      }
    }
  }

  // -----------------------------------------------------------------------
  // Tab & input file
  // -----------------------------------------------------------------------
  function switchTab(tab) {
    activeTab = tab;
    stopStreams();
    revokeActiveObjectUrl();

    const tabs = { sample: "tabSample", upload: "tabUpload", camera: "tabCamera" };
    Object.entries(tabs).forEach(([k, id]) => {
      const el = $(id);
      if (!el) return;
      const isActive = k === tab;
      el.classList.toggle("active", isActive);
      el.setAttribute("aria-selected", String(isActive));
    });

    $("barSample").hidden = tab !== "sample";
    $("barUpload").hidden = tab !== "upload";
    $("barCamera").hidden = tab !== "camera";

    const ph = $("stagePlaceholder");
    if (tab === "sample") {
      showSample(activeSampleKey || "car");
    } else if (tab === "upload") {
      if (ph) {
        ph.style.display = "flex";
        ph.textContent = "Pilih foto atau video mobil/motor untuk diuji dan dibandingkan dengan database.";
      }
    } else {
      if (ph) {
        ph.style.display = "flex";
        ph.textContent =
          "Tekan 'Start Kamera Live' (dirender ke canvas agar halus di HP), atau tekan 'Ambil Foto Kamera HP'.";
      }
    }
  }

  function handleMediaFile(file, sourceTag) {
    if (!file) return;
    stopStreams();
    revokeActiveObjectUrl();
    const url = URL.createObjectURL(file);
    activeObjectUrl = url;
    currentSourceLabel = sourceTag || file.name || "Berkas";
    const ph = $("stagePlaceholder");
    if (ph) ph.style.display = "none";

    if (file.type && file.type.indexOf("video/") === 0) {
      currentMediaType = "video";
      userPausedVideo = false;
      const vid = $("uploadVideo");
      const toggleBtn = $("btnToggleVidPlay");
      if (toggleBtn) {
        toggleBtn.hidden = false;
        toggleBtn.textContent = "Jeda Video";
      }
      vid.onloadeddata = () => {
        vid.play().catch(() => {});
        engine.resetTracker();
        proximity.reset();
        startVideoLoop(vid);
      };
      vid.onerror = () => {
        if (ph) {
          ph.style.display = "flex";
          ph.textContent = "Video tidak dapat diputar oleh browser ini.";
        }
      };
      vid.src = url;
    } else {
      currentMediaType = "image";
      const toggleBtn = $("btnToggleVidPlay");
      if (toggleBtn) toggleBtn.hidden = true;
      const img = $("sampleImg");
      img.onload = () => {
        engine.resetTracker();
        proximity.reset();
        runImageDetection(true);
      };
      img.onerror = () => {
        if (ph) {
          ph.style.display = "flex";
          ph.textContent = "Berkas gambar tidak dapat dibuka.";
        }
      };
      img.src = url;
    }
  }

  function downloadCacheJson() {
    if (!cacheMgr.data) return;
    const blob = new Blob([JSON.stringify(cacheMgr.data, null, 2)], { type: "application/json;charset=utf-8" });
    triggerDownload(blob, "vehicle-db-cache.json");
  }

  function downloadSnapshotPng() {
    const canvas = $("displayCanvas");
    const info = $("snapshotInfo");
    if (!canvas) return;
    const filename = "rearmsg-snapshot-" + fileTimestamp() + ".png";
    try {
      canvas.toBlob((blob) => {
        if (!blob) {
          if (info) info.textContent = "Gagal membuat PNG.";
          return;
        }
        triggerDownload(blob, filename);
        if (info) info.textContent = "Tersimpan: " + filename;
      }, "image/png");
    } catch (_) {
      if (info) info.textContent = "Snapshot tidak tersedia pada mode file://.";
    }
  }

  // -----------------------------------------------------------------------
  // Event binding
  // -----------------------------------------------------------------------
  function bindEvents() {
    $("tabSample").addEventListener("click", () => switchTab("sample"));
    $("tabUpload").addEventListener("click", () => switchTab("upload"));
    $("tabCamera").addEventListener("click", () => switchTab("camera"));

    $("btnSampleCar").addEventListener("click", () => showSample("car"));
    $("btnSampleMotorFront").addEventListener("click", () => showSample("motorFront"));
    $("btnSampleMotorRear").addEventListener("click", () => showSample("motorRear"));
    $("btnSampleEmpty").addEventListener("click", () => showSample("empty"));
    $("btnRunAgain").addEventListener("click", () => runImageDetection(true));

    $("btnPickFile").addEventListener("click", () => $("fileInput").click());
    $("fileInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) {
        $("uploadFileName").textContent = f.name;
        handleMediaFile(f, "Unggah: " + f.name);
      }
      e.target.value = "";
    });

    $("btnToggleVidPlay").addEventListener("click", () => {
      const vid = $("uploadVideo");
      const btn = $("btnToggleVidPlay");
      if (!vid || !vid.src) return;
      if (userPausedVideo || vid.paused) {
        userPausedVideo = false;
        vid.play().catch(() => {});
        btn.textContent = "Jeda Video";
      } else {
        userPausedVideo = true;
        vid.pause();
        btn.textContent = "Putar Video";
      }
    });

    $("btnCamStart").addEventListener("click", startCamera);
    $("btnCamStop").addEventListener("click", () => {
      stopStreams();
      const ph = $("stagePlaceholder");
      if (ph) {
        ph.style.display = "flex";
        ph.textContent = "Kamera dihentikan.";
      }
    });
    $("btnCamFlip").addEventListener("click", function () {
      camFacing = camFacing === "environment" ? "user" : "environment";
      this.textContent = "Kamera: " + (camFacing === "environment" ? "Belakang" : "Depan");
      if (camStream) startCamera();
    });

    $("btnCamSnapshot").addEventListener("click", () => $("camSnapshotInput").click());
    $("camSnapshotInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (f) handleMediaFile(f, "Foto Kamera HP");
      e.target.value = "";
    });

    $("btnSnapshot").addEventListener("click", downloadSnapshotPng);

    // Slider deteksi
    $("confSlider").addEventListener("input", function () {
      const v = parseInt(this.value, 10);
      engine.minConfidence = v / 100;
      $("confValOut").textContent = v + "%";
      if (currentMediaType === "image") runImageDetection(false);
      else if (activeVideoEl && userPausedVideo) runSingleVideoFrameDetection(activeVideoEl, false);
    });

    $("calSlider").addEventListener("input", function () {
      const v = parseFloat(this.value);
      engine.fovCalibration = v;
      $("calValOut").textContent = v.toFixed(2) + "x";
      if (currentMediaType === "image") runImageDetection(false);
      else if (activeVideoEl && userPausedVideo) runSingleVideoFrameDetection(activeVideoEl, false);
    });

    // Slider peringatan jarak RearMsg
    function syncThresholds() {
      const dEl = $("dangerSlider");
      const wEl = $("warnSlider");
      let dVal = parseFloat(dEl.value);
      let wVal = parseFloat(wEl.value);
      if (wVal < dVal + 0.5) {
        wVal = Math.min(20, dVal + 0.5);
        wEl.value = String(wVal);
      }
      proximity.setThresholds(dVal, wVal);
      $("dangerValOut").textContent = dVal.toFixed(1) + " m";
      $("warnValOut").textContent = wVal.toFixed(1) + " m";
      if (currentMediaType === "image") runImageDetection(false);
      else if (activeVideoEl && userPausedVideo) runSingleVideoFrameDetection(activeVideoEl, false);
    }

    $("dangerSlider").addEventListener("input", syncThresholds);
    $("warnSlider").addEventListener("input", syncThresholds);

    $("chkSound").addEventListener("change", function () {
      proximity.enableSound(this.checked);
    });
    $("chkVibrate").addEventListener("change", function () {
      proximity.vibrateEnabled = this.checked;
    });

    // Cache JSON
    $("btnDownloadCache").addEventListener("click", downloadCacheJson);
    $("btnRebuildCache").addEventListener("click", async () => {
      setCachePill("", "CACHE: MENYEGARKAN...");
      try {
        await cacheMgr.init(true);
        lastDbRenderKey = "";
        updateCacheBanner();
        populateDbFilters();
        renderDbBrowser();
        if (currentMediaType === "image") runImageDetection(false);
      } catch (_) {
        setCachePill("error", "CACHE: GAGAL MEMUAT");
      }
    });

    $("btnImportCache").addEventListener("click", () => $("cacheFileInput").click());
    $("cacheFileInput").addEventListener("change", (e) => {
      const f = e.target.files && e.target.files[0];
      if (!f) return;
      const reader = new FileReader();
      reader.onload = async (ev) => {
        try {
          const parsed = JSON.parse(ev.target.result);
          await cacheMgr.importExternalJson(parsed);
          lastDbRenderKey = "";
          updateCacheBanner();
          populateDbFilters();
          renderDbBrowser();
          if (currentMediaType === "image") runImageDetection(false);
        } catch (err) {
          setCachePill("error", "CACHE: JSON INVALID");
          const detail = $("cacheInfoDetail");
          if (detail) detail.textContent = err && err.message ? err.message : "Format JSON tidak valid.";
        }
      };
      reader.readAsText(f);
      e.target.value = "";
    });

    // Browser database visual (kategori foto, chip merek, grid/daftar, & modal detail)
    $("dbSearchInput").addEventListener("input", renderDbBrowser);
    $("dbJenisSelect").addEventListener("change", () => {
      renderCategoryStrip();
      renderBrandStrip();
      renderDbBrowser();
    });
    $("dbPhotoKeySelect").addEventListener("change", renderDbBrowser);

    $("dbCategoryStrip").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cat]");
      if (!btn) return;
      $("dbJenisSelect").value = btn.dataset.cat || "";
      renderCategoryStrip();
      renderBrandStrip();
      renderDbBrowser();
    });

    $("dbBrandStrip").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-brand]");
      if (!btn) return;
      selectedBrand = btn.dataset.brand || "";
      renderBrandStrip();
      renderDbBrowser();
    });

    $("btnViewGrid").addEventListener("click", () => {
      catalogViewMode = "grid";
      $("btnViewGrid").classList.add("active");
      $("btnViewList").classList.remove("active");
      renderDbBrowser();
    });

    $("btnViewList").addEventListener("click", () => {
      catalogViewMode = "list";
      $("btnViewList").classList.add("active");
      $("btnViewGrid").classList.remove("active");
      renderDbBrowser();
    });

    $("btnResetCatalog").addEventListener("click", () => {
      $("dbSearchInput").value = "";
      $("dbJenisSelect").value = "";
      $("dbPhotoKeySelect").value = "";
      selectedBrand = "";
      renderCategoryStrip();
      renderBrandStrip();
      renderDbBrowser();
    });

    function handleVehicleCardActivate(e) {
      if (e.target.closest("a")) return;
      const card = e.target.closest("[data-vid]");
      if (card) openVehicleModal(card.dataset.vid);
    }

    $("dbMatchList").addEventListener("click", handleVehicleCardActivate);
    $("dbBrowserList").addEventListener("click", handleVehicleCardActivate);
    $("dbMatchList").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const card = e.target.closest("[data-vid]");
        if (card) { e.preventDefault(); openVehicleModal(card.dataset.vid); }
      }
    });
    $("dbBrowserList").addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const card = e.target.closest("[data-vid]");
        if (card) { e.preventDefault(); openVehicleModal(card.dataset.vid); }
      }
    });

    $("btnCloseModal").addEventListener("click", closeVehicleModal);
    $("vehicleModal").addEventListener("click", (e) => {
      if (e.target === $("vehicleModal")) closeVehicleModal();
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeVehicleModal();
    });

    // Riwayat deteksi
    $("btnExportCsv").addEventListener("click", () => {
      if (history.entries.length === 0) return;
      const blob = new Blob([history.toCSV()], { type: "text/csv;charset=utf-8" });
      triggerDownload(blob, "rearmsg-history-" + fileTimestamp() + ".csv");
    });

    $("btnClearHistory").addEventListener("click", () => {
      history.clear();
      renderHistory();
    });

    window.addEventListener("beforeunload", () => {
      stopStreams();
      revokeActiveObjectUrl();
    });
  }

  // -----------------------------------------------------------------------
  // Inisialisasi
  // -----------------------------------------------------------------------
  async function init() {
    if (window.location.protocol === "file:") {
      const notice = $("fileProtocolNotice");
      if (notice) notice.hidden = false;
    }

    bindEvents();
    renderHistory();

    try {
      await cacheMgr.init(false);
      updateCacheBanner();
      populateDbFilters();
      renderDbBrowser();
    } catch (_) {
      updateCacheBanner();
    }

    setModelStatus("cv", "CV LOKAL AKTIF (MEMUAT AI...)");
    showSample("car");

    // Muat AI di latar belakang tanpa menahan interaksi awal
    loadAiInBackground();
  }

  window.addEventListener("DOMContentLoaded", init);
})(window);
