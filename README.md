# RearMsg

[English](#english) · [Bahasa Indonesia](#bahasa-indonesia)

## English

RearMsg detects vehicles directly in your browser from photos, videos, and live camera feeds. It renders detection boxes on a canvas, triggers three-zone proximity alerts (**AMAN**, **WASPADA**, **BAHAYA**), estimates dominant color and distance, and matches candidates against an Indonesian vehicle database cache.

### Features

| Feature | What it does |
| --- | --- |
| Sample images | Try a white MPV, front and rear views of a motorcycle, or an empty room. |
| Photos and videos | Select an image or video from your device. Pause and resume playback cleanly while keeping frame inspection responsive. |
| Live camera | Detect vehicles in real time with a decoupled smooth canvas render loop and throttled AI inference. Switch between front and rear cameras or capture a snapshot on mobile. |
| Vehicle detection | COCO-SSD via TensorFlow.js detects cars, motorcycles, buses, and trucks (loaded asynchronously so the UI stays instant). Automatically falls back to multi-gate local computer vision heuristics when offline. |
| Proximity alerts (RearMsg) | Configurable **BAHAYA** (danger) and **WASPADA** (warning) distance thresholds with hysteresis to prevent flickering, visual canvas badges, plus optional Web Audio beep and mobile vibration cues. |
| Detection results & snapshot | Displays bounding boxes with edge-clamped labels, vehicle categories, confidence scores, dominant color, EMA-smoothed distance, candidate models, and a one-click **Simpan Snapshot PNG** export. |
| Indonesian vehicle cache & visual photo catalog | Fetches `vehicle-db-cache.json` (82 models, 28 segments, 17 brands, and 8 studio vehicle photos from the Indonesian Visual Vehicle Database) with stale-while-revalidate IndexedDB/`localStorage` caching, visual category photo cards, brand quick-filter chips, 4:3 photo grid cards, click-to-open photo detail modal, and JSON import/export. |
| Detection history | Logs detections with session stats (total, nearest distance, danger count, category summary) and exports injection-safe UTF-8 CSV reports. |

### Run locally

From the folder containing `index.html`, start a local server with Python 3.

```bash
python3 -m http.server 8000
```

1. Open `http://localhost:8000` in your browser.
2. Choose **Gambar Contoh** (Sample Images), **Unggah Foto/Video** (Upload Photo/Video), or **Kamera Live** (Live Camera).
3. To use the camera, select **Start Kamera Live** and grant camera access. Use `localhost` or HTTPS for live camera access.
4. Adjust confidence, FOV calibration, and proximity alert thresholds on the right panel, or browse the visual photo catalog and detection history below.

### Run tests

Requires Node.js 18+ (no external packages needed):

```bash
node --test tests/unit.test.js
```

### Technology and storage

- Modular HTML, CSS, JavaScript, and Canvas API (`css/style.css`, `js/db-cache.js`, `js/detector.js`, `js/features.js`, `js/app.js`).
- TensorFlow.js and COCO-SSD load dynamically in the background; local computer vision runs immediately if offline or while loading.
- IndexedDB and `localStorage` cache `vehicle-db-cache.json` and refresh automatically when a newer `cacheVersion` or `generatedAt` is published on the server.
- All media, snapshots, and CSV exports are processed entirely in the browser.

### Project files

| File | Contents |
| --- | --- |
| `index.html` | Lightweight app shell, semantic layout, visual photo catalog, and vehicle detail modal. |
| `css/style.css` | Theme, responsive layout, proximity banner, visual photo cards, modal, and history styles. |
| `js/db-cache.js` | Fetch + IndexedDB/`localStorage` stale-while-revalidate cache, photo lookup, data normalization, XSS sanitization, subtype matching, and search. |
| `js/detector.js` | Hybrid COCO-SSD + local CV detector, EMA distance smoothing, and dominant color sampling. |
| `js/features.js` | RearMsg proximity alert zones with hysteresis/cues and detection history with CSV export. |
| `js/app.js` | UI controller, smooth decoupled video/camera canvas loop, photo catalog/modal rendering, snapshot export, and event handlers. |
| `vehicle-db-cache.json` | Indonesian vehicle database cache v1.1.0 (82 models, 28 segments, 17 brands, photo paths & category metadata). |
| `assets/vehicles/` | Optimized studio vehicle photos (`mpv.jpg`, `suv.jpg`, `sedan.jpg`, `scooter.jpg`, `sport-cub.jpg`, `bus.jpg`, `pickup.jpg`, `truck.jpg`). |
| `assets/samples/` | Extracted sample JPEG images (`car.jpg`, `motor-front.jpg`, `motor-rear.jpg`). |
| `tests/unit.test.js` | Unit tests covering cache, photo asset validation, sanitization, detector, proximity alerts, and history/CSV. |

### Interpreting results

The app suggests brands and models using vehicle category and `detectorMap.subtypes` aspect-ratio ranges; when viewing a vehicle head-on or from directly behind, certainty is marked as low and broader candidates are shown. Distance is estimated from the vehicle's height in the frame and the calibration factor. Camera angle, lighting, resolution, and vehicle position can affect results.

## Bahasa Indonesia

RearMsg adalah aplikasi web untuk mendeteksi kendaraan dari foto, video, dan kamera live langsung di browser. Aplikasi menandai kendaraan pada canvas, memberi peringatan jarak 3 zona (**AMAN**, **WASPADA**, **BAHAYA**), menampilkan warna dominan dan perkiraan jarak, serta mencocokkan kandidat model dari cache database kendaraan Indonesia.

### Fitur

| Fitur | Cara kerja |
| --- | --- |
| Gambar contoh | Coba contoh mobil MPV putih, motor tampak depan atau belakang, dan ruangan kosong. |
| Foto dan video | Pilih berkas dari perangkat. Video dapat dijeda dan diputar kembali dengan halus tanpa memaksa play ulang. |
| Kamera live | Deteksi kendaraan secara real-time dengan render canvas terpisah dari inferensi AI agar tetap halus di HP. Mendukung pindah kamera depan/belakang dan foto kamera HP. |
| Deteksi kendaraan | COCO-SSD melalui TensorFlow.js mendukung kelas mobil, motor, bus, dan truk (dimuat di latar belakang agar antarmuka langsung siap). Otomatis beralih ke computer vision lokal saat offline. |
| Peringatan jarak (RearMsg) | Ambang batas **BAHAYA** dan **WASPADA** yang bisa diatur dengan histeresis anti-kedip, lencana peringatan di canvas, serta opsi bunyi (Web Audio) dan getar HP. |
| Hasil deteksi & snapshot | Menampilkan kotak deteksi dengan label aman di tepi canvas, kategori, skor kepercayaan, warna dominan, jarak ter-halus (EMA), kandidat model, serta tombol **Simpan Snapshot PNG**. |
| Cache & katalog foto database Indonesia | Memuat `vehicle-db-cache.json` (82 tipe kendaraan, 28 segmen fisik, 17 merek, dan 8 foto studio dari Database Visual Kendaraan Bermotor Indonesia) dengan cache IndexedDB/`localStorage` (*stale-while-revalidate*), kartu kategori berfoto, chip merek cepat, grid kartu foto 4:3, modal detail foto & spesifikasi, serta impor/ekspor JSON. |
| Riwayat deteksi | Mencatat riwayat deteksi beserta statistik sesi (total, jarak terdekat, jumlah bahaya, ringkasan kategori) dan ekspor laporan CSV UTF-8 aman. |

### Menjalankan secara lokal

Dari folder yang berisi `index.html`, jalankan server lokal sederhana dengan Python 3.

```bash
python3 -m http.server 8000
```

1. Buka `http://localhost:8000` di browser.
2. Pilih **Gambar Contoh**, **Unggah Foto/Video**, atau **Kamera Live**.
3. Untuk kamera live, tekan **Start Kamera Live** dan beri izin kamera. Gunakan `localhost` atau HTTPS agar browser dapat mengakses kamera.
4. Atur ambang kepercayaan, kalibrasi jarak (FOV), dan batas peringatan jarak di panel kanan, atau jelajahi katalog foto database dan riwayat deteksi di bagian bawah.

### Menjalankan pengujian

Memerlukan Node.js 18+ (tanpa dependensi tambahan):

```bash
node --test tests/unit.test.js
```

### Teknologi dan penyimpanan

- Arsitektur modular HTML, CSS, JavaScript, dan Canvas API (`css/style.css`, `js/db-cache.js`, `js/detector.js`, `js/features.js`, `js/app.js`).
- TensorFlow.js dan COCO-SSD dimuat secara dinamis di latar belakang; deteksi visual lokal langsung berjalan jika offline atau saat model masih dimuat.
- IndexedDB dan `localStorage` menyimpan cache `vehicle-db-cache.json` dan otomatis menyegarkan bila ada versi (`cacheVersion` / `generatedAt`) yang lebih baru di server.
- Seluruh analisis media, snapshot, dan ekspor CSV diproses langsung di browser.

### Struktur berkas

| Berkas | Isi |
| --- | --- |
| `index.html` | Kerangka antarmuka ringan, katalog visual foto kendaraan, dan modal detail. |
| `css/style.css` | Gaya tema, tata letak responsif, banner jarak, kartu foto visual, modal, dan riwayat. |
| `js/db-cache.js` | Cache fetch + IndexedDB/`localStorage`, lookup foto, normalisasi data, sanitasi XSS, pencocokan sub-tipe, dan pencarian. |
| `js/detector.js` | Mesin deteksi hibrida COCO-SSD + CV lokal, smoothing jarak EMA, dan sampling warna dominan. |
| `js/features.js` | Peringatan jarak RearMsg (zona, histeresis, bunyi/getar) dan riwayat deteksi + ekspor CSV. |
| `js/app.js` | Kontroler UI, loop render/deteksi video & kamera terpisah, katalog/modal foto, snapshot PNG, dan event handler. |
| `vehicle-db-cache.json` | Cache database kendaraan Indonesia v1.1.0 (82 model, 28 segmen, 17 merek, peta foto & kategori visual). |
| `assets/vehicles/` | Foto studio kendaraan teroptimasi (`mpv.jpg`, `suv.jpg`, `sedan.jpg`, `scooter.jpg`, `sport-cub.jpg`, `bus.jpg`, `pickup.jpg`, `truck.jpg`). |
| `assets/samples/` | Gambar contoh JPEG terpisah (`car.jpg`, `motor-front.jpg`, `motor-rear.jpg`). |
| `tests/unit.test.js` | Pengujian unit untuk cache, validasi aset foto, sanitasi, detektor, peringatan jarak, dan riwayat/CSV. |

### Membaca hasil

Kandidat merek dan model ditentukan dari kategori deteksi serta rentang rasio aspek `detectorMap.subtypes`; jika kendaraan tampak lurus dari depan atau belakang, tingkat kepastian ditandai rendah dan kandidat yang lebih luas ditampilkan. Jarak diperkirakan dari ukuran kendaraan pada frame dan faktor kalibrasi. Hasil dapat berubah karena sudut kamera, pencahayaan, resolusi, dan posisi kendaraan.
