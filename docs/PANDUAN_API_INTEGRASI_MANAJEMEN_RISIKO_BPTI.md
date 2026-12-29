# Panduan Integrasi API Realtime SIPETRI -> Manajemen Risiko (ITPLN / BPTI)

Dokumen ini adalah panduan operasional dan teknis resmi untuk **Admin SIPETRI (PRP / Renbang)**, **Tim BPTI (Deployment Web Publik)**, dan **Tim Pengembang Aplikasi Manajemen Risiko ITPLN**.

Integrasi ini secara ketat hanya mengekspor **2 dataset inti** yang dikendalikan langsung oleh Admin SIPETRI:
1. **Master Sasaran Strategis** (`sipetri_strategic_goals`)
2. **Sasaran Kinerja Tahunan / RKA** (`sipetri_annual_targets`)

Data lain seperti draf lokal unit, catatan revisi internal, serta realisasi/kendala Laporan Triwulan tetap terisolasi di SIPETRI dan tidak dibuka pada endpoint integrasi.

---

## 1. Arsitektur Sinkronisasi Realtime

```text
[Admin / Unit SIPETRI]
        |  (Simpan Sasaran Strategis atau Validasi "Sudah Sesuai" Sasaran Kinerja)
        v
[PUT /api/state]  --->  [PostgreSQL: sipetri_strategic_goals & sipetri_annual_targets]
        |
        +---> [1] REST API Segar (Cache-Control: no-store)
        |         GET /api/v1/integration/strategic-goals
        |         GET /api/v1/integration/sasaran-kinerja
        |         GET /api/v1/integration/snapshot
        |
        +---> [2] Realtime SSE Stream (< 1 detik)
        |         GET /api/v1/integration/stream
        |         Event: strategic_goals.updated, sasaran_kinerja.updated
        |
        +---> [3] Webhook Push Otomatis (HTTP POST + HMAC-SHA256)
        |         Terkirim otomatis ke URL penerima Manajemen Risiko
        |
        +---> [4] Sync Lintas Perangkat SIPETRI (/api/events)
                  Tab Admin & Unit di komputer berbeda langsung ter-update
```

Mekanisme deteksi perubahan berbasis sidik jari SHA-256 pada kedua tabel memastikan event SSE dan Webhook **hanya terpicu** ketika Master Sasaran Strategis atau Sasaran Kinerja benar-benar berubah (edit Laporan Triwulan atau draf tidak memicu push palsu).

---

## 2. Panduan Penggunaan untuk Admin SIPETRI

Seluruh kontrol integrasi kini berada di sidebar Admin -> **Arsip & Pengaturan -> Integrasi API**:

1. **Aktifkan Layanan & Pilih Dataset**
   - Pastikan sakelar **Aktifkan Layanan API Integrasi Manajemen Risiko** aktif.
   - Nyalakan sakelar **Ekspos Data 1: Master Sasaran Strategis** dan **Ekspos Data 2: Sasaran Kinerja Tahunan (RKA)**.
   - Atur **Cakupan Status Sasaran Kinerja** ke **`Hanya Status "Sudah Sesuai" (Rekomendasi BPTI)`** agar Manajemen Risiko hanya menerima sasaran yang sudah terverifikasi Admin.
   - Pastikan sakelar **Wajibkan Header X-API-Key** selalu **AKTIF** sebelum deploy ke publik.
   - Klik **Simpan Pengaturan API**.

2. **Buat & Serahkan API Key (`X-API-Key`)**
   - Pada kartu **Kunci Akses (X-API-Key)**, klik tombol **Buat API Key** (atau **Rotasi API Key** jika ingin mengganti kunci lama).
   - Kunci berawalan `sip_live_` yang dibuat acak hanya ditampilkan **satu kali**. Segera salin dan serahkan melalui kanal aman ke tim BPTI / Manajemen Risiko.
   - Server hanya menyimpan hash SHA-256 kunci tersebut di tabel `sipetri_integration_settings`.

3. **Atur Domain Publik & Salin Endpoint / Panduan**
   - Isi kolom **Alamat Domain Publik SIPETRI** (contoh: `https://sipetri.itpln.ac.id`).
   - Gunakan tombol **Salin URL**, **Salin JSON**, **Salin Kode**, atau **Unduh Panduan BPTI (.md)** untuk serah terima langsung.

4. **Aktifkan Realtime Webhook Push (Opsional)**
   - Jika Manajemen Risiko menyediakan endpoint penerima webhook (misal `https://manrisk.itpln.ac.id/api/webhooks/sipetri`), masukkan URL tersebut, aktifkan sakelar **Aktifkan Webhook Push Otomatis**, lalu klik **Simpan Pengaturan API**.
   - Klik **Buat Secret HMAC** (`whsec_...`) dan serahkan ke tim Manajemen Risiko untuk memverifikasi tanda tangan `X-SIPETRI-Signature`.
   - Klik **Uji Kirim Webhook** dan pantau hasilnya pada tabel **Riwayat Pengiriman Webhook** (status HTTP, latensi ms, dan pesan hasil).

---

## 3. Panduan Deployment Web Publik untuk Tim BPTI

### A. Konfigurasi Environment (`.env`)
Salin `.env.example` menjadi `.env` di server produksi BPTI, lalu isi nilai produksi yang kuat:

```env
# Database PostgreSQL Produksi
DB_HOST=127.0.0.1
DB_PORT=5432
DB_USER=sipetri_app
# Isi password database PostgreSQL produksi pilihan Anda
DB_PASSWORD=
DB_NAME=sipetri_db
DB_SSL=false

# Server Backend API SIPETRI
API_HOST=127.0.0.1
API_PORT=3001
ALLOWED_ORIGINS=https://sipetri.itpln.ac.id,https://manrisk.itpln.ac.id

# Keamanan API Integrasi
# Opsional: bisa dikosongkan bila API Key dikelola dari Menu Admin SIPETRI
RISK_INTEGRATION_API_KEY=
INTEGRATION_RATE_LIMIT_PER_MIN=120

# Keamanan Sesi Login SIPETRI
# Isi secret acak minimal 32 karakter (mis. dari perintah Node.js di bawah)
AUTH_SESSION_SECRET=
# Wajib isi password awal kuat pilihan Anda untuk 80 akun unit/pimpinan
DEFAULT_USER_PASSWORD=
# Wajib isi password kuat pilihan Anda untuk akun admin
ADMIN_PASSWORD=
COOKIE_SECURE=true
REQUIRE_AUTH_FOR_STATE_WRITE=true
```

Generate secret acak aman lewat Node.js:
```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

### B. Inisialisasi Database & Build Produksi
```bash
npm ci
npm run db:init
npm run build
```
- `npm run db:init` otomatis membuat database `sipetri_db`, seluruh tabel (termasuk `sipetri_integration_settings` dan `sipetri_webhook_deliveries`), akun default, dan Master Sasaran Strategis awal.
- Jalankan proses backend `node server/index.ts` di bawah **systemd** atau **PM2** pada port `3001` (`127.0.0.1:3001`), dan sajikan hasil build `dist/` lewat Nginx.

### C. Konfigurasi Nginx Reverse Proxy BPTI (Wajib untuk SSE Realtime!)
```nginx
server {
    listen 443 ssl http2;
    server_name sipetri.itpln.ac.id;

    # Frontend static build (dist/)
    root /var/www/sipetri/dist;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    # SSE Realtime Streams (WAJIB proxy_buffering off)
    location ~ ^/api/(events|v1/integration/stream)$ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Connection "";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 3600s;
        chunked_transfer_encoding on;
    }

    # REST API & Auth
    location /api/ {
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

---

## 4. Kontrak API Resmi (Untuk Tim Manajemen Risiko)

### Autentikasi & Header Wajib
Setiap permintaan ke `/api/v1/integration/*` wajib menyertakan salah satu header berikut:
- `X-API-Key: <API_KEY>` (direkomendasikan)
- atau `Authorization: ApiKey <API_KEY>`
- Khusus untuk browser `EventSource` pada endpoint `/api/v1/integration/stream`, diperbolehkan memakai query `?api_key=<API_KEY>`.

Seluruh respons REST menyertakan header:
- `Cache-Control: no-store, no-cache, must-revalidate`
- `X-SIPETRI-Version`: nomor versi revisi database terkini
- `X-RateLimit-Remaining`: sisa kuota permintaan per menit

### Endpoint 1: Master Sasaran Strategis
`GET /api/v1/integration/strategic-goals`
- Query opsional: `active_only=true` (otomatis dipaksa `true` jika Admin menyalakan "Hanya Sasaran Strategis Aktif").
- Contoh respons `200 OK`:
```json
{
  "ok": true,
  "source": "SIPETRI ITPLN",
  "dataset": "sasaran_strategis",
  "version": 14,
  "updatedAt": "2026-12-15T00:35:00.000Z",
  "total": 8,
  "data": [
    {
      "id": "ss-itpln-2026-01",
      "kode": "SS01",
      "alias": "",
      "kodeLengkap": "SS01",
      "nama": "Terwujudnya pendidikan bermutu dan relevan yang menghasilkan lulusan kompeten dan berdaya saing nasional serta internasional dibidang energi.",
      "sasaranJangkaPanjang": "Academic Excellence",
      "sasaranJangkaMenengah": "Terwujudnya pendidikan bermutu dan relevan yang menghasilkan lulusan kompeten dan berdaya saing nasional serta internasional dibidang energi.",
      "deskripsi": "Academic Excellence",
      "aktif": true,
      "updatedAt": "2026-12-15T00:35:00.000Z"
    },
    {
      "id": "ss-itpln-2026-06",
      "kode": "SS06",
      "alias": "6a",
      "kodeLengkap": "SS06 (6a)",
      "nama": "Terwujudnya tata kelola institusi yang adaptif, terintegrasi, berbasis data, risiko, mutu, dan teknologi digital.",
      "sasaranJangkaPanjang": "Good University Governance",
      "sasaranJangkaMenengah": "Terwujudnya tata kelola institusi yang adaptif, terintegrasi, berbasis data, risiko, mutu, dan teknologi digital.",
      "deskripsi": "Good University Governance",
      "aktif": true,
      "updatedAt": "2026-12-15T00:35:00.000Z"
    }
  ]
}
```

### Endpoint 2: Sasaran Kinerja Tahunan (RKA)
`GET /api/v1/integration/sasaran-kinerja`
- Query opsional:
  - `year=2026` : filter tahun pelaporan
  - `unit=PRODI S1-TI` : cocok dengan `kodeUnit`, `kodeResmi`, `namaUnit`, atau `unitInduk`
  - `role=pimpinan` atau `role=unit` : pisahkan dokumen Pimpinan vs Unit Kerja/Prodi
  - `status=Sudah Sesuai` : filter status (jika kebijakan Admin `approved_only`, server selalu mengunci hanya `Sudah Sesuai`)
- Contoh respons `200 OK`:
```json
{
  "ok": true,
  "source": "SIPETRI ITPLN",
  "dataset": "sasaran_kinerja",
  "policy": "approved_only",
  "version": 14,
  "updatedAt": "2026-12-15T00:35:00.000Z",
  "filters": {
    "year": "2026",
    "unit": "all",
    "role": "all",
    "status": "Sudah Sesuai"
  },
  "total": 1,
  "data": [
    {
      "id": "SK-2026-PRODI S1-TI-FTEN:c1:s1:p1:t1",
      "recordId": "SK-2026-PRODI S1-TI-FTEN",
      "tahun": "2026",
      "unit": {
        "kodeUnit": "PRODI S1-TI",
        "kodeResmi": "A091",
        "namaUnit": "Program Studi S1 Teknik Informatika",
        "unitInduk": "FTEN",
        "bidang": "Rektor",
        "tingkat": 3,
        "kategoriUnit": "Unit Kerja",
        "isPimpinan": false
      },
      "pengisi": "PRODI S1-TI",
      "statusDokumen": "Disetujui",
      "statusLabel": "Sudah Sesuai",
      "sudahDisetujuiAdmin": true,
      "sasaranStrategis": {
        "id": "ss-itpln-2026-01",
        "kode": "SS01",
        "alias": "",
        "nama": "Terwujudnya pendidikan bermutu dan relevan yang menghasilkan lulusan kompeten dan berdaya saing nasional serta internasional dibidang energi.",
        "sasaranJangkaPanjang": "Academic Excellence"
      },
      "programKerja": {
        "id": "p1",
        "nama": "Akreditasi Internasional Prodi"
      },
      "sasaranKinerja": {
        "id": "t1",
        "uraian": "Penyelesaian dokumen LED dan LKPS 100%",
        "bulanMulai": "2026-01",
        "bulanSelesai": "2026-12",
        "keterangan": "Prioritas tahunan"
      },
      "waktuInput": "2026-12-15T00:30:00.000Z",
      "updatedAt": "2026-12-15T00:35:00.000Z"
    }
  ]
}
```

### Endpoint 3: Snapshot Gabungan (1 Panggilan untuk 2 Dataset)
`GET /api/v1/integration/snapshot?year=2026`
- Mengembalikan `datasets.sasaranStrategis` dan `datasets.sasaranKinerja` sekaligus dalam 1 respons JSON sesuai kebijakan Admin.

### Endpoint 4: Realtime Stream (Server-Sent Events / SSE)
`GET /api/v1/integration/stream`
- Query opsional: `include_data=true` (menyertakan langsung array `datasets` terbaru di dalam payload event), `year=2026`, `unit=...`, `role=pimpinan|unit`.
- Nama event yang dikirim:
  - `connected`: terkirim segera saat koneksi terbuka (berisi `version`, `updatedAt`, dan status dataset aktif).
  - `strategic_goals.updated`: terkirim realtime saat Master Sasaran Strategis berubah.
  - `sasaran_kinerja.updated`: terkirim realtime saat Sasaran Kinerja unit/pimpinan berubah atau disahkan Admin.
- Keepalive comment (`: keepalive ...`) terkirim setiap 25 detik agar proxy tidak memutus koneksi.

### Webhook Push & Verifikasi Tanda Tangan HMAC-SHA256
Header yang dikirim SIPETRI pada setiap `POST` ke URL Webhook Manajemen Risiko:
- `X-SIPETRI-Event`: `strategic_goals.updated` | `sasaran_kinerja.updated` | `integration.snapshot` | `integration.test`
- `X-SIPETRI-Delivery`: UUID unik pengiriman
- `X-SIPETRI-Timestamp`: timestamp ISO-8601 UTC
- `X-SIPETRI-Signature`: `sha256=<HMAC_SHA256(timestamp + "." + rawBody, WEBHOOK_SECRET)>`

Contoh verifikasi di Node.js / Express:
```js
import crypto from "node:crypto"

function verifySipetriWebhook(rawBody, timestamp, signature, secret) {
  const expected =
    "sha256=" +
    crypto
      .createHmac("sha256", secret)
      .update(`${timestamp}.${rawBody}`, "utf8")
      .digest("hex")
  const a = Buffer.from(expected, "utf8")
  const b = Buffer.from(signature || "", "utf8")
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}
```

### Kode Status HTTP
- `200 OK`: Data berhasil diambil.
- `401 Unauthorized`: Header `X-API-Key` hilang, tidak valid, atau API Key belum dibuat oleh Admin.
- `403 Forbidden`: Dataset yang diminta sedang dinonaktifkan oleh Admin SIPETRI.
- `429 Too Many Requests`: Melebihi batas permintaan per menit (`Retry-After` disertakan).
- `503 Service Unavailable`: Layanan Integrasi dimatikan Admin atau database PostgreSQL sedang tidak tersedia.

---

## 5. Checklist Uji Terima (UAT) Sebelum Go-Live BPTI

1. [ ] File `.env` produksi terisi lengkap (`DB_PASSWORD`, `AUTH_SESSION_SECRET`, `ADMIN_PASSWORD`, `DEFAULT_USER_PASSWORD`, `COOKIE_SECURE=true`, `REQUIRE_AUTH_FOR_STATE_WRITE=true`).
2. [ ] `GET /api/health` mengembalikan `{ "ok": true, "connected": true }`.
3. [ ] Admin SIPETRI berhasil login, membuka menu **Integrasi API**, membuat API Key baru, dan mengaktifkan `Wajibkan Header X-API-Key`.
4. [ ] Permintaan tanpa `X-API-Key` ke `/api/v1/integration/sasaran-kinerja` ditolak dengan `401`.
5. [ ] Permintaan dengan `X-API-Key` valid ke `/api/v1/integration/strategic-goals` dan `/api/v1/integration/sasaran-kinerja` mengembalikan `200 OK` beserta data PostgreSQL terbaru.
6. [ ] Koneksi SSE `/api/v1/integration/stream` menerima event `strategic_goals.updated` dalam < 1 detik saat Admin menambah/mengubah Sasaran Strategis.
7. [ ] Koneksi SSE `/api/v1/integration/stream` menerima event `sasaran_kinerja.updated` dalam < 1 detik saat Admin menandai Sasaran Kinerja unit sebagai **Sudah Sesuai**.
8. [ ] (Jika memakai Webhook) Tombol **Uji Kirim Webhook** tercatat `HTTP 200` pada tabel Riwayat Pengiriman Webhook dan tanda tangan `X-SIPETRI-Signature` valid di server Manajemen Risiko.
