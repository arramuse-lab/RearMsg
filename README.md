# RearMsg

[English](#english) · [Bahasa Indonesia](#bahasa-indonesia)

## English

RearMsg detects vehicles directly in your browser from photos, videos, and live camera feeds. It draws detection boxes on a canvas, displays the dominant color and estimated distance, and suggests possible model matches from a local cache of Indonesian vehicles.

### Features

| Feature | What it does |
| --- | --- |
| Sample images | Try a white MPV, front and rear views of a motorcycle, or an empty room. |
| Photos and videos | Select a file from your device. Pause or resume video playback as needed. |
| Live camera | Detect vehicles in real time. On supported devices, switch between the front and rear cameras or take a photo with your phone. |
| Vehicle detection | COCO-SSD via TensorFlow.js detects cars, motorcycles, buses, and trucks. RearMsg falls back to local computer vision heuristics if the model fails to load. |
| Detection results | See bounding boxes, vehicle categories, confidence scores, dominant colors, approximate distances, and detections for the current frame. If no detection meets the confidence threshold, the app displays **Tidak ada kendaraan** (No vehicle detected). |
| Detection settings | Set the confidence threshold from 30% to 90% and the field-of-view calibration factor from 0.50× to 2.00×. |
| Indonesian vehicle cache | The bundled JSON lists 82 vehicle types, 28 segments, and 17 brands. Import or export the cache as JSON, or restore the bundled data. |

### Run locally

From the folder containing `index.html`, start a local server with Python 3.

```bash
python -m http.server 8000
```

1. Open `http://localhost:8000` in your browser.
2. Choose **Gambar Contoh** (Sample Images), **Unggah Foto/Video** (Upload Photo/Video), or **Kamera Live** (Live Camera).
3. To use the camera, select **Start Kamera Live** and grant camera access. Use `localhost` or HTTPS for live camera access.
4. See detections on the canvas and candidate models in **Hasil & Perbandingan Database** (Results and Database Matches).

### Technology and storage

- HTML, CSS, JavaScript, and Canvas API power the interface and detection overlays.
- TensorFlow.js and COCO-SSD handle object detection. Loading the model from the CDN requires an internet connection. The local computer vision fallback runs if the model fails to load.
- IndexedDB and `localStorage` store the vehicle cache. The default data is embedded in `index.html`, and the separate JSON file can be imported through the interface.
- Selected media and live camera frames are processed in the browser.

### Project files

| File | Contents |
| --- | --- |
| `index.html` | Interface, detection engine, matching logic, and bundled cache. |
| `vehicle-db-cache.json` | A copy of the vehicle cache that can be imported through the interface. |

### Interpreting results

The app suggests brands and models based on vehicle category and estimated segment, using cues such as the proportions of the bounding box. A segment can return several candidate models. Distance is estimated from the vehicle’s size in the frame and the calibration factor. Camera angle, lighting, resolution, and vehicle position can affect results.

## Bahasa Indonesia

RearMsg adalah aplikasi web untuk mendeteksi kendaraan dari foto, video, dan kamera live langsung di browser. Aplikasi menandai kendaraan pada canvas, menampilkan warna dominan dan perkiraan jarak, lalu mencocokkan kategori dan bentuk kendaraan dengan kandidat model dari cache kendaraan Indonesia.

### Fitur

| Fitur | Cara kerja |
| --- | --- |
| Gambar contoh | Coba contoh mobil MPV, motor tampak depan atau belakang, dan ruangan kosong. |
| Foto dan video | Pilih berkas dari perangkat. Video dapat dijeda dan diputar kembali. |
| Kamera live | Deteksi kendaraan dari kamera secara langsung. Pada perangkat yang mendukung, pengguna dapat beralih antara kamera depan dan belakang, atau mengambil foto lewat kamera HP. |
| Deteksi kendaraan | COCO-SSD melalui TensorFlow.js mendukung kelas mobil, motor, bus, dan truk. Jika model gagal dimuat, aplikasi menggunakan computer vision lokal berbasis heuristik. |
| Hasil deteksi | Canvas menampilkan kotak deteksi. Panel hasil menampilkan kategori, skor kepercayaan, warna dominan, perkiraan jarak, dan daftar kendaraan pada frame. Jika tak ada deteksi yang memenuhi ambang, statusnya **Tidak ada kendaraan**. |
| Pengaturan | Sesuaikan ambang kepercayaan antara 30% dan 90% dan faktor kalibrasi jarak (FOV) antara 0,50× dan 2,00×. |
| Cache kendaraan Indonesia | Cache bawaan berisi 82 tipe kendaraan, 28 segmen fisik, dan 17 merek menurut metadata JSON. Kelola data lewat **Impor JSON**, **Unduh Cache JSON**, atau **Segarkan Cache** untuk memuat ulang data bawaan. |

### Menjalankan secara lokal

Dari folder yang berisi `index.html`, jalankan server lokal sederhana dengan Python 3.

```bash
python -m http.server 8000
```

1. Buka `http://localhost:8000` di browser.
2. Pilih **Gambar Contoh**, **Unggah Foto/Video**, atau **Kamera Live**.
3. Untuk kamera live, tekan **Start Kamera Live** dan beri izin kamera. Gunakan `localhost` atau HTTPS agar browser dapat mengakses kamera.
4. Lihat hasil pada canvas dan daftar kandidat model di panel **Hasil & Perbandingan Database**.

### Teknologi dan penyimpanan

- HTML, CSS, JavaScript, dan Canvas API untuk antarmuka serta visualisasi deteksi.
- TensorFlow.js dan COCO-SSD untuk deteksi objek. Pemuatan model dari CDN memerlukan koneksi internet. Aplikasi beralih ke deteksi visual lokal jika model tidak berhasil dimuat.
- IndexedDB dan `localStorage` untuk menyimpan cache kendaraan di browser. Data bawaan tertanam di `index.html`. Berkas JSON terpisah tersedia untuk diimpor.
- Media yang dipilih dan frame dari kamera dianalisis di browser.

### Struktur berkas

| Berkas | Isi |
| --- | --- |
| `index.html` | Antarmuka, mesin deteksi, logika pencocokan, dan cache bawaan. |
| `vehicle-db-cache.json` | Salinan cache yang dapat diimpor melalui antarmuka. |

### Membaca hasil

Kandidat merek dan model ditentukan dari kategori deteksi dan perkiraan segmen, antara lain dari proporsi kotak deteksi. Beberapa model dapat muncul untuk segmen yang sama. Jarak diperkirakan dari ukuran kendaraan pada frame dan faktor kalibrasi. Hasil dapat berubah karena sudut kamera, pencahayaan, resolusi, dan posisi kendaraan.
