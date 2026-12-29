# Panduan Deploy Publik Sementara SIPETRI ITPLN di Vercel + Cloud PostgreSQL

Panduan ini menjelaskan cara mempublikasikan aplikasi **SIPETRI ITPLN** (Frontend + Backend API + Database PostgreSQL) secara penuh di **Vercel** dalam satu domain (misalnya `https://sipetri.vercel.app`), tanpa perlu menyewa VPS terpisah. Ketika nanti siap dipindahkan ke domain resmi **BPTI ITPLN**, kode backend yang sama juga langsung bisa dijalankan di server Node.js mandiri tanpa perubahan kode.

---

## 1. Arsitektur & Struktur Folder Backend

Backend SIPETRI sudah disusun modular agar berjalan identik di dua lingkungan: **Vercel Serverless** (preview/publik sementara) dan **Server Produksi BPTI** (Node.js standalone).

```text
sipetri/
|-- vercel.json                       # Routing /api/* -> api/index.mjs & SPA fallback -> index.html
|-- api/
|   `-- index.mjs                     # Bundle pure-ESM Vercel Serverless Function (hasil server/buildApi.mjs)
|-- server/
|   |-- app.ts                        # Router pusat, singleton DB pool, cold-start bootstrap & error handler
|   |-- vercelEntry.ts                # Entry TypeScript sumber untuk bundle Vercel Serverless
|   |-- buildApi.mjs                  # Script Rolldown untuk build api/index.mjs (npm run build:api)
|   |-- index.ts                      # Entry point server Node.js mandiri (lokal & server BPTI)
|   |-- config.ts                     # Konfigurasi env (DATABASE_URL/Neon/Supabase & DB lokal/BPTI)
|   |-- db.ts                         # Pool PostgreSQL (SSL otomatis), skema 7 tabel, transaksi & seeding
|   |-- auth.ts                       # Hash sandi scrypt & token sesi HttpOnly (HMAC-SHA256)
|   |-- integration.ts                # API Key SHA-256, Webhook HMAC-SHA256, rate limiter & SSE hub
|   |-- stateMerge.ts                 # Penggabungan state otomatis jika 2 pengguna menyimpan bersamaan
|   |-- initDb.ts                     # Script CLI inisialisasi database (npm run db:init)
|   |-- runFullDev.ts                 # Script dev lokal (Vite + API sekaligus: npm run dev:full)
|   |-- middleware/
|   |   `-- http.ts                   # Security headers, CORS, JSON responder, body & URL parser Vercel/Node
|   |-- services/
|   |   `-- integrationService.ts     # Filter dataset kebijakan Admin & broadcast/webhook Manajemen Risiko
|   `-- routes/
|       |-- types.ts                  # Kontrak konteks bersama antar route
|       |-- healthRoutes.ts           # GET /api/health
|       |-- authRoutes.ts             # POST /api/auth/login, GET /api/auth/me, POST /api/auth/logout
|       |-- stateRoutes.ts            # GET/PUT /api/state (?meta_only=1) & GET /api/events
|       |-- adminIntegrationRoutes.ts # Pengaturan, rotasi key/secret, test webhook & preview Admin
|       `-- riskIntegrationRoutes.ts  # API publik /api/v1/integration/* (Sasaran Strategis & Sasaran Kinerja)
`-- src/                              # Frontend React 19 + Vite + TypeScript
```

> **Auto-Bootstrap Database:** Anda **tidak perlu** mengimpor file SQL manual ke database cloud. Begitu aplikasi pertama kali menerima request di Vercel (misalnya membuka `/api/health` atau halaman login), backend otomatis membuat tabel PostgreSQL, 81 akun (80 akun unit/pimpinan + 1 Admin), dan Master Sasaran Strategis awal.

---

## 2. Pilihan Database PostgreSQL Gratis untuk Vercel

Vercel tidak menyimpan database di dalam file proyek, sehingga backend membutuhkan PostgreSQL cloud. Pilih salah satu opsi gratis berikut:

| Opsi | Layanan | Keunggulan | Rekomendasi |
| :--- | :--- | :--- | :--- |
| **Opsi A (Paling Mudah)** | **Neon Postgres (langsung dari Tab Storage Vercel)** | Terintegrasi resmi di Dashboard Vercel, 1 klik langsung mengisi `DATABASE_URL` dan `POSTGRES_URL` otomatis. | **Sangat Disarankan** |
| **Opsi B (Alternatif)** | **Supabase PostgreSQL** | Gratis, ada dashboard tabel visual, tinggal tempel Connection String (URI) ke `DATABASE_URL`. | Cocok jika sudah punya akun Supabase |

---

## 3. Langkah Upload ke Vercel (Sesuai Layar New Project Anda)

### Langkah 1: Pastikan Kode Terbaru Sudah di-Push ke GitHub
Sebelum klik **Deploy** di Vercel, pastikan seluruh perubahan terbaru (`api/index.mjs`, `vercel.json`, folder `server/` modular) sudah masuk ke branch `main` di repositori GitHub `nadila035/sipetri`.

### Langkah 2: Atur Proyek di Layar "New Project" Vercel
Pada halaman **New Project** Vercel (saat mengimpor `nadila035/sipetri`):
1. **Project Name**: `sipetri` (atau nama sesuai keinginan).
2. **Root Directory**: biarkan `./`.
3. **Application Preset**: pilih **`Vite`**.
4. **Build and Output Settings**: biarkan default (sudah otomatis terbaca dari `vercel.json`):
   - Build Command: `npm run build`
   - Output Directory: `dist`
   - Install Command: `npm install`

### Langkah 3: Isi Environment Variables
Buka bagian **Environment Variables** (centang *Production and Preview*), lalu masukkan variabel berikut satu per satu dengan tombol **+ Add More**:

| Key | Petunjuk Pengisian Value | Wajib? | Keterangan |
| :--- | :--- | :--- | :--- |
| `AUTH_SESSION_SECRET` | *(isi secret acak minimal 32 karakter)* | **Ya** | Kunci penandatanganan sesi login (buat acak dengan `crypto.randomBytes(32).toString('hex')`). |
| `ADMIN_PASSWORD` | *(isi password kuat pilihan Anda)* | **Ya** | Kata sandi awal akun `admin`; wajib diisi di produksi sebelum inisialisasi akun awal. |
| `DEFAULT_USER_PASSWORD` | *(isi password awal kuat pilihan Anda untuk unit)* | **Ya** | Kata sandi awal untuk 80 akun Pimpinan/Unit/Prodi/Laboratorium; wajib diisi di produksi sebelum inisialisasi akun awal. |
| `COOKIE_SECURE` | `true` | Opsional | Otomatis `true` di Vercel (HTTPS). |
| `DATABASE_URL` | *(isi connection string PostgreSQL dari Supabase, atau kosongkan bila menghubungkan Neon lewat Tab Storage Vercel)* | **Ya (salah satu)** | Connection string PostgreSQL cloud. |

> **Tips:** Jika ingin memakai **Opsi A (Neon via Vercel Storage)**, Anda boleh klik **Deploy** terlebih dahulu tanpa `DATABASE_URL`, lalu langsung lanjut ke Langkah 4 untuk menghubungkan Neon dan Redeploy.

### Langkah 4: Hubungkan Database PostgreSQL Cloud

#### Cara A: Menggunakan Neon Postgres di Dalam Vercel (Paling Cepat)
1. Setelah proyek `sipetri` selesai dibuat di Vercel, buka halaman proyek **`sipetri`**.
2. Klik tab **Storage** di menu atas proyek.
3. Klik **Create Database** -> pilih **Neon** (*Serverless Postgres*) -> klik **Continue**.
4. Pilih region terdekat dengan Indonesia: **Singapore (`sin1`)** agar akses cepat.
5. Beri nama database (misal `sipetri-db`) -> klik **Create**.
6. Pilih **Connect Project** -> pilih `sipetri` (centang *Production* dan *Preview*) -> klik **Connect**.
   - Vercel otomatis menambahkan `DATABASE_URL` dan `POSTGRES_URL` ke Environment Variables proyek Anda.
7. Buka tab **Deployments** -> klik ikon titik tiga (`...`) pada deployment paling atas -> klik **Redeploy** agar deployment membaca `DATABASE_URL` baru tersebut.

#### Cara B: Menggunakan Supabase (Jika Memilih Supabase)
1. Masuk ke [supabase.com](https://supabase.com) -> buat proyek baru (region **Singapore**).
2. Di proyek Supabase, klik tombol **Connect** di bagian atas -> tab **Connection String** -> pilih **Transaction pooler** (port `6543`) atau **Session pooler** (port `5432`).
3. Salin Connection String URI dari dashboard Supabase lalu ganti placeholder password dengan kata sandi database Anda sendiri.
4. Di Vercel -> buka proyek `sipetri` -> **Settings** -> **Environment Variables** -> tambahkan `DATABASE_URL` dengan nilai URI tersebut -> **Save**.
5. Buka tab **Deployments** -> **Redeploy**.

---

## 4. Verifikasi Web & API Sudah Aktif Tanpa Error

Setelah status deployment **Ready**, lakukan 4 pengecekan cepat berikut:

1. **Cek Kesehatan Backend & Database:**
   Buka di browser:
   ```text
   https://<domain-anda>.vercel.app/api/health
   ```
   Hasil sukses harus menampilkan JSON:
   ```json
   {
     "ok": true,
     "connected": true,
     "service": "SIPETRI ITPLN API",
     "runtime": "vercel-serverless",
     "cloudDatabase": true
   }
   ```
2. **Cek Login & Penyimpanan Database:**
   - Buka `https://<domain-anda>.vercel.app`, klik **Masuk Aplikasi**.
   - Login menggunakan username `admin` dan password sesuai `ADMIN_PASSWORD` yang Anda atur di Vercel.
   - Coba refresh browser (`F5`) di halaman dalam aplikasi: sesi harus tetap login dan tidak muncul error `404`.
3. **Cek API Integrasi Manajemen Risiko (Live):**
   - Di menu Admin -> klik tab **Integrasi API** -> klik **Buat / Rotasi API Key** dan simpan kuncinya.
   - Uji endpoint snapshot langsung dari terminal atau Postman:
     ```bash
     curl -H "X-API-Key: <API_KEY_DARI_ADMIN_SIPETRI>" \
       "https://<domain-anda>.vercel.app/api/v1/integration/snapshot?year=2026"
     ```
4. **Cek Sinkronisasi Antar-Perangkat:**
   - Pada Vercel Serverless, SIPETRI otomatis beralih dari persistent SSE ke mode **Hybrid Poll ringan** (`GET /api/state?meta_only=1` tiap 5 detik saat tab aktif) sehingga perubahan antar-perangkat tetap tersinkronisasi tanpa menyebabkan error `504 Gateway Timeout`.

---

## 5. Daftar Endpoint Backend SIPETRI

| Endpoint | Method | Akses | Fungsi |
| :--- | :--- | :--- | :--- |
| `/api/health` | `GET` | Publik | Cek status runtime & koneksi PostgreSQL |
| `/api/auth/login` | `POST` | Publik | Login dan menerbitkan cookie sesi `HttpOnly` |
| `/api/auth/me` | `GET` | Login | Verifikasi sesi aktif |
| `/api/auth/logout` | `POST` | Login | Hapus cookie sesi |
| `/api/state` | `GET` | Publik/App | Ambil state aplikasi (tambah `?meta_only=1` untuk cek versi ringan) |
| `/api/state` | `PUT` | Login | Simpan state + sinkronisasi tabel relasional + kirim webhook |
| `/api/events` | `GET` | App | Stream SSE (BPTI) atau snapshot mode serverless (Vercel) |
| `/api/admin/integration/*` | `GET`/`PUT`/`POST` | Admin PRP | Kelola kebijakan API, rotasi API Key & Webhook Secret, test webhook |
| `/api/v1/integration/strategic-goals` | `GET` | API Key | Tarik Master Sasaran Strategis |
| `/api/v1/integration/sasaran-kinerja` | `GET` | API Key | Tarik Sasaran Kinerja unit (filter `year`, `unit`, `role`) |
| `/api/v1/integration/snapshot` | `GET` | API Key | Tarik gabungan Sasaran Strategis + Sasaran Kinerja |
| `/api/v1/integration/units` | `GET` | API Key | Daftar 80 unit organisasi resmi ITPLN |
| `/api/v1/integration/stream` | `GET` | API Key | Stream realtime SSE (penuh di BPTI; snapshot di Vercel) |

---

## 6. Troubleshooting Cepat

| Gejala | Penyebab | Solusi |
| :--- | :--- | :--- |
| `/api/health` mengembalikan `503` dengan detail `DATABASE_URL belum dikonfigurasi` | Database Neon/Supabase belum disambungkan atau belum di-redeploy | Hubungkan Neon di tab **Storage** (atau isi `DATABASE_URL` di Settings) lalu klik **Redeploy**. |
| `503` timeout hanya pada klik pertama setelah lama tidak dibuka | Database Neon gratis sedang *wake up* dari mode tidur | Tunggu 2-3 detik lalu muat ulang halaman. Backend sudah mengatur timeout koneksi cloud 15 detik agar aman. |
| Login berhasil lalu langsung keluar saat refresh | `AUTH_SESSION_SECRET` belum diisi dan tidak ada `DATABASE_URL` | Isi `AUTH_SESSION_SECRET` minimal 32 karakter di Environment Variables Vercel lalu **Redeploy**. |
| Aplikasi Manajemen Risiko terkena blokir CORS | Domain aplikasi Manajemen Risiko belum didaftarkan | Masuk ke Admin SIPETRI -> **Integrasi API** -> tambahkan URL origin aplikasi Manajemen Risiko di kolom **Origin CORS**, lalu simpan. |

---

## 7. Transisi ke Server Produksi BPTI Nanti

Ketika tim IT BPTI sudah siap memindahkan SIPETRI ke server kampus (`sipetri.itpln.ac.id`):
1. Tidak perlu mengubah struktur kode.
2. Cukup salin repositori ini ke server BPTI, isi `.env` dengan PostgreSQL BPTI (`DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`), jalankan `npm run build` dan `npm run server` (menggunakan `server/index.ts` di balik PM2/Nginx).
3. Mode realtime SSE persistent (`/api/events` dan `/api/v1/integration/stream`) otomatis aktif penuh pada server Node.js mandiri BPTI.
