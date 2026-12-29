# MANUAL BOOK SIPETRI ITPLN (USER & ADMIN)

**Sistem Pelaporan Triwulan (SIPETRI) Institut Teknologi PLN**
Kode Dokumen: `MB-SIPETRI-2026-V2`
Status Naskah: **Siap Tinjau Kesesuaian Bahasa oleh Satuan Pengawasan Internal (SPI)**
Zona Waktu Sistem: **Asia/Jakarta (WIB, UTC+07:00)**

---

## DAFTAR ISI

1. [Gambaran Umum Sistem & Peran Pengguna](#1-gambaran-umum-sistem--peran-pengguna)
2. [Bagian I: Panduan User (Unit Pelapor & Pimpinan)](#2-bagian-i-panduan-user-unit-pelapor--pimpinan)
   - [2.1 Masuk Sistem, URL Menu, & Ganti Kata Sandi Mandiri](#21-masuk-sistem-url-menu--ganti-kata-sandi-mandiri)
   - [2.2 Membaca Dashboard & 6 Aturan Status Laporan](#22-membaca-dashboard--6-aturan-status-laporan)
   - [2.3 Menyusun Sasaran Kinerja Tahunan (RKA / SS01-SS08)](#23-menyusun-sasaran-kinerja-tahunan-rka--ss01-ss08)
   - [2.4 Mengisi Laporan Realisasi Triwulan (TW I sampai TW IV) & Eviden](#24-mengisi-laporan-realisasi-triwulan-tw-i-sampai-tw-iv--eviden)
   - [2.5 Menindaklanjuti Revisi, Batal Validasi, & Pengingat Admin](#25-menindaklanjuti-revisi-batal-validasi--pengingat-admin)
   - [2.6 Monitoring Keterlambatan & Cetak PDF/Excel](#26-monitoring-keterlambatan--cetak-pdfexcel)
   - [2.7 Panduan Khusus Akun Pimpinan (Rektor & Wakil Rektor I)](#27-panduan-khusus-akun-pimpinan-rektor--wakil-rektor-i)
3. [Bagian II: Panduan Admin](#3-bagian-ii-panduan-admin)
   - [3.1 Masuk Panel Admin & Dashboard Monitoring 80 Unit](#31-masuk-panel-admin--dashboard-monitoring-80-unit)
   - [3.2 Mengelola Master Sasaran Strategis](#32-mengelola-master-sasaran-strategis)
   - [3.3 Mengatur Tahun, Periode, & Tenggat Waktu (Aturan 1 Triwulan Aktif)](#33-mengatur-tahun-periode--tenggat-waktu-aturan-1-triwulan-aktif)
   - [3.4 Verifikasi Sasaran Kinerja, Verifikasi Laporan Triwulan, & Batal Validasi](#34-verifikasi-sasaran-kinerja-verifikasi-laporan-triwulan--batal-validasi)
   - [3.5 Siaran Pengingat 80 Unit & Status Baca Per Unit](#35-siaran-pengingat-80-unit--status-baca-per-unit)
   - [3.6 Arsip Dokumen Resmi, Arsip Eviden, & Unduh Rekap Master](#36-arsip-dokumen-resmi-arsip-eviden--unduh-rekap-master)
   - [3.7 Manajemen Akun Pengguna (Tambah, Ubah, Reset Sandi, Hapus) & Log Audit](#37-manajemen-akun-pengguna-tambah-ubah-reset-sandi-hapus--log-audit)
   - [3.8 Integrasi API Realtime untuk Manajemen Risiko & BPTI](#38-integrasi-api-realtime-untuk-manajemen-risiko--bpti)
4. [Lampiran: Standar Kode Dokumen, 6 Aturan Status, & Pemecahan Kendala](#4-lampiran-standar-kode-dokumen-6-aturan-status--pemecahan-kendala)

---

## 1. Gambaran Umum Sistem & Peran Pengguna

SIPETRI (Sistem Pelaporan Triwulan) adalah aplikasi pelaporan kinerja resmi Institut Teknologi PLN yang menghubungkan 80 unit pelapor (Pimpinan, Fakultas/Sekolah, Program Studi, Laboratorium, Biro, Pusat, dan Lembaga) dengan Admin verifikator secara terpusat berbasis server database PostgreSQL.

| Peran | Ruang Lingkup Hak Akses |
| :--- | :--- |
| **Unit Pelapor (`staff`)** | Mengelola Sasaran Kinerja Tahunan (RKA) dan Laporan Realisasi Triwulan I-IV untuk unit kerjanya sendiri, mengunggah atau menautkan bukti eviden, memantau Monitoring Keterlambatan, mencetak PDF/Excel, serta mengganti kata sandi secara mandiri. |
| **Pimpinan (`pimpinan`)** | Memiliki seluruh fitur Unit Pelapor untuk unitnya sendiri sekaligus tab **Pantauan Unit Naungan** (mode baca-saja) bagi pimpinan yang memiliki unit bawahan. **Rektor** melihat seluruh 80 unit pelapor (79 unit bawahan ditambah unit Rektor sendiri); **WR I** melihat 10 unit di bawah koordinasinya (`LPPM`, `PKA`, `Perpustakaan`, `BAA`, `BPAK`, `BPP`, `BPM`, `BPUB`, `BKAN`, `BKAI`). |
| **Admin (`admin`)** | Mengelola Master Sasaran Strategis, membuka/mengunci Periode & Tenggat Waktu, memverifikasi dokumen unit (baca-saja, tanpa tombol edit data unit), memberi catatan revisi per baris, melakukan Batal Validasi, menyiarkan pengingat ke 80 unit, mengelola Arsip Dokumen & Arsip Eviden resmi (Sudah Dilaporkan), mengelola seluruh akun pengguna (termasuk buat/hapus/reset sandi), memantau Log Audit, dan mengatur Integrasi API. |

---

## 2. Bagian I: Panduan User (Unit Pelapor & Pimpinan)

### 2.1 Masuk Sistem, URL Menu, & Ganti Kata Sandi Mandiri

1. Buka halaman utama Portal SIPETRI. Untuk melihat daftar 80 unit pelapor, klik **Daftar 80 Unit** dan gunakan kolom pencarian direktori.
2. Klik tombol **Masuk Aplikasi** (URL berubah ke `/login`).
3. Masukkan **Username Akun / Kode Unit** (huruf kecil tanpa spasi, contoh: `bpti`, `bpk`, `baum`, `s1-ti`, `wr1`, `rektor`) dan **Kata Sandi**, lalu klik **Masuk**.
4. Setelah berhasil masuk, URL peramban otomatis mengikuti menu aktif (`/dashboard`, `/sasaran-kinerja`, `/laporan-triwulan`, `/monitoring-keterlambatan`, `/riwayat`) sehingga tombol kembali/maju peramban berfungsi normal.
5. **Mengganti Kata Sandi Secara Mandiri:**
   - Klik menu profil akun di pojok kiri bawah sidebar.
   - Pilih **Info Akun**.
   - Pada bagian **Keamanan Akun & Kata Sandi**, klik tombol **Ganti Kata Sandi**.
   - Masukkan **Kata Sandi Saat Ini**, **Kata Sandi Baru** (minimal 6 karakter), dan **Konfirmasi Kata Sandi Baru**.
   - Klik **Simpan Kata Sandi Baru**. Perubahan langsung tersimpan di server database dan berlaku pada sesi login berikutnya.

### 2.2 Membaca Dashboard & 6 Aturan Status Laporan

Dashboard menampilkan ringkasan kinerja **khusus untuk Tahun aktif** (data dan draf tahun lain tidak tercampur):

- **Kartu Batas Pengumpulan:** Menampilkan tanggal tenggat resmi dalam zona waktu WIB (`23:59:59 WIB`). Jika Admin belum menentukan tanggal tenggat, tampil label default **Belum Dijadwalkan**.
- **KPI Ringkasan:**
  - *Program Kerja RKA*: jumlah program kerja tahun berjalan beserta status verifikasi RKA.
  - *Capaian TW [Aktif]*: dihitung menggunakan rumus resmi `(Sasaran 1 + Sasaran 2 + ... + Sasaran N) / Jumlah Sasaran`.
  - *Pekerjaan Tidak Terselesaikan*: jumlah item aktif yang memerlukan tindak lanjut.
  - *Arsip Dokumen [Tahun]*: jumlah dokumen milik unit pada tahun aktif.
- **Alur & Status Dokumen:**
  - Dokumen yang telah disahkan Admin tampil dengan status **Sudah Dilaporkan**.
  - Di bawah tiap kartu Triwulan ditampilkan **kondisi nyata per sasaran** (contoh: `1 selesai, 3 belum selesai` atau `1 selesai, 1 terlambat`).
- **Diagram Batang Capaian Program Kerja:**
  - Menampilkan persentase riil (%) di atas tiap batang dengan pelabelan kode Sasaran Strategis (`SS01-1`, `SS01-2`, `SS02-1`, dst.).

#### 6 Aturan Baku Pengambilan Status Laporan

| No | Kondisi Capaian & Waktu | Status Resmi di Sistem |
| :---: | :--- | :--- |
| 1 | Capaian `100%` dan batas waktu belum terlewat | **Selesai** |
| 2 | Capaian `< 100%` (mis. `70%`) dan batas waktu belum terlewat | **Belum Selesai** *(lengkap: Belum Selesai dan Belum Terlewat)* |
| 3 | Capaian `< 100%` dan batas waktu sudah terlewat | **Belum Selesai dan Terlewat** |
| 4 | Capaian `100%` tetapi melewati batas waktu target | **Selesai Terlambat** *(status terlambat didahulukan)* |
| 5 | Belum selesai (`< 100%`) hingga akhir Triwulan IV | **Tidak Terselesaikan** |
| 6 | Unit tidak melapor sampai periode ditutup oleh Admin (termasuk saat pergantian personel) | **Tidak Melaporkan / Tidak Terlaporkan** |

### 2.3 Menyusun Sasaran Kinerja Tahunan (RKA / SS01-SS08)

1. Buka menu **Isi Sasaran Kinerja** (`/sasaran-kinerja`).
2. Pastikan Tahun RKA yang dipilih berstatus **[Dibuka]**. Identitas Unit Pelapor terkunci otomatis sesuai akun yang login.
3. Klik **+ Tambah Program / Sasaran**.
4. Pilih **Sasaran Strategis** dari 8 daftar master aktif resmi yang dikelola Admin (`SS01` sampai `SS08`, dengan alias lama `6a`/`6b`/`6c` pada `SS06`-`SS08`). Master yang sudah dihapus Admin tidak lagi tersedia di dropdown.
5. Lengkapi **Program Kerja**, **Sasaran Kinerja**, **Bulan Mulai**, **Bulan Selesai**, serta **Keterangan** (opsional). Perhatikan penghitung karakter pada kolom teks panjang.
6. Untuk menambah beberapa Sasaran Kinerja dalam satu Program Kerja yang sama, klik tombol **+ Tambah Sasaran** pada baris program tersebut agar kolom *No*, *Sasaran Strategis*, dan *Program Kerja* otomatis menyatu (*merge cell*).
7. Klik **Simpan Draf** untuk menyimpan ke server secara bertahap.
8. Klik **Pratinjau** untuk memeriksa dokumen berkop resmi ITPLN, lalu klik **Kirim Sasaran** dan konfirmasi pengiriman.
9. Setelah Admin memvalidasi Sasaran Kinerja menjadi **Sudah Sesuai**, menu **Isi Laporan Triwulan** otomatis terbuka dan seluruh daftar program kerja RKA tertarik ke lembar triwulan.

### 2.4 Mengisi Laporan Realisasi Triwulan (TW I sampai TW IV) & Eviden

1. Buka menu **Isi Laporan Triwulan** (`/laporan-triwulan`). Periode triwulan yang dikerjakan otomatis terkunci mengikuti triwulan yang sedang dibuka Admin.
2. Saat periode triwulan baru dibuka (misalnya TW II), tabel utama dimulai kosong untuk pengisian baru. Riwayat capaian triwulan sebelumnya dapat dilihat di dalam pop-up isian sebagai referensi visual.
3. Klik tombol **Isi Progres** pada baris kegiatan yang akan diisi:
   - **Waktu Pelaksanaan Program Kerja (Wajib):** Ketik manual sesuai rentang waktu kegiatan (contoh: `Minggu 2 Februari`, `5 s.d. 7 Maret`, atau `Januari s.d. Maret 2026`).
   - **Tahap Pelaksanaan (Uraian) & Realisasi Pelaksanaan (Uraian):** Isi uraian kegiatan yang telah dikerjakan.
   - **Realisasi Pelaksanaan (%):** Ketik angka bebas dari `0` sampai `100` sesuai progres riil terakhir (sistem tidak menjumlahkan capaian antartriwulan; nilai negatif seperti `-5` atau di atas `100` ditolak di klien maupun server).
   - **Kendala, Rencana Penyelesaian Kendala, & Waktu Penyelesaian Kendala:** Wajib diisi jika realisasi `< 100%`. Apabila realisasi mencapai `100%`, seluruh kolom kendala otomatis dikosongkan dan tidak perlu diisi.
   - **Bukti Capaian / Eviden (Wajib pada setiap progres):**
     - **Opsi 1 (Tautan Cloud):** Tempelkan tautan Google Drive, OneDrive, atau penyimpanan awan lain berawalan `https://` pada kolom **Link Evidence**.
     - **Opsi 2 (Unggah Berkas):** Klik **Unggah Berkas**, pilih dokumen (PDF, JPG, PNG, WEBP, DOC/DOCX, XLS/XLSX, maksimal **2 MB**). Setelah terunggah, Anda dapat klik **Pratinjau**, **Ganti**, atau **Hapus** berkas.
4. **Penguncian Otomatis Capaian 100% & Laporan Akhir Tahun TW IV:**
   - Program kerja yang sudah mencapai `100%` pada suatu triwulan otomatis terkunci pada triwulan berikutnya dengan label **Selesai di Triwulan [X]** (misalnya `Selesai di Triwulan II`).
   - Pada **Triwulan IV**, seluruh program kerja (baik yang selesai lebih awal maupun yang baru tuntas di TW IV) tampil lengkap sebagai **Laporan Akhir Tahun**.
5. **Validasi Tabel Kosong Sebelum Submit:**
   - Apabila baris program kerja masih kosong/belum dilengkapi, tombol **Kirim Laporan** otomatis dinonaktifkan agar unit tidak mengirim laporan kosong.
6. Klik **Simpan Draf** untuk menyimpan ke server secara bertahap, atau klik **Pratinjau** -> **Kirim Laporan** untuk mengirim ke antrean Admin.

### 2.5 Menindaklanjuti Revisi, Batal Validasi, & Pengingat Admin

1. Ketika Admin mengembalikan dokumen dengan status **Revisi** atau menjalankan **Batal Validasi**, notifikasi otomatis masuk ke ikon lonceng dan kotak pengingat di Dashboard.
2. Buka menu **Riwayat** (`/riwayat`), pilih dokumen berstatus **Revisi**, lalu klik **Perbaiki**.
3. Baca catatan revisi dari Admin pada baris yang ditandai, ubah isian yang diperlukan, lalu klik **Kirim Perbaikan**.
4. Satu kali pengiriman ulang otomatis memindahkan dokumen ke status **Menunggu** di antrean Admin serta membersihkan draf pendampingnya (tidak pernah tertinggal sebagai Draf).
5. Bila terdapat banner pengingat **Mendesak** (merah) atau **Penting** (kuning) dari Admin, klik tombol pintas menu atau klik **Tandai dibaca** setelah instruksi selesai dibaca.

### 2.6 Monitoring Keterlambatan & Cetak PDF/Excel

- **Monitoring Keterlambatan (`/monitoring-keterlambatan`):**
  - Menampilkan 3 kartu KPI: **Tidak Terlaporkan**, **Tidak Terselesaikan**, dan **Terlambat**.
  - Menampilkan narasi tindak lanjut di bawah kartu KPI (contoh: `1 item tidak terselesaikan butuh tindak lanjut.`).
  - Dilengkapi pencarian serta filter Tahun, Triwulan, dan Status (`Tidak Terlaporkan`, `Tidak Terselesaikan`, `Terlambat`). Jika kata kunci tidak ditemukan, sistem menampilkan pesan pencarian kosong beserta tombol **Reset Pencarian & Filter**.
- **Riwayat Dokumen & Eviden (`/riwayat`):**
  - Menampilkan tab **Semua**, **Laporan Triwulan**, dan **Sasaran Kinerja**. Seluruh tautan cloud dan berkas bukti eviden tetap melekat pada dokumen Laporan Triwulan dan dapat dibuka melalui tombol **Lihat Detail**.
- **Cetak PDF & Ekspor Excel:**
  - Klik **Lihat Detail** -> **Pratinjau & Cetak PDF** untuk membuka lembar resmi A4 Landscape berkop ITPLN.
  - Format tanda tangan resmi mencantumkan:
    - Kiri: **Mengetahui,** diikuti jabatan/unit atasan langsung (Penanggung Jawab unit).
    - Kanan: **Jakarta, [Tanggal Cetak]** diikuti label **Pembuat Laporan**.
    - Catatan kaki: Kode dokumen baku serta teks **Dicetak melalui Sistem Pelaporan Triwulan ITPLN** lengkap dengan tanggal dan jam cetak WIB.
  - Klik **Unduh Excel (.xlsx)** untuk menyimpan versi spreadsheet dengan penggabungan sel (*merge cell*) sesuai format resmi.

### 2.7 Panduan Khusus Akun Pimpinan (Rektor & Wakil Rektor I)

- Pada Dashboard, Pimpinan memiliki tab **Kinerja Saya** (untuk melaporkan kinerja unit pimpinan sendiri) dan **Pantauan Unit Naungan** (mode baca-saja untuk memantau kepatuhan unit di bawah koordinasinya).
- **Rektor** dapat melihat grafik status pelaporan dan matriks seluruh 80 unit kerja ITPLN (79 unit bawahan ditambah unit Rektor sendiri).
- **Wakil Rektor I (WR I)** hanya melihat 10 unit kerja di bawah koordinasinya (`LPPM`, `PKA`, `Perpustakaan`, `BAA`, `BPAK`, `BPP`, `BPM`, `BPUB`, `BKAN`, `BKAI`).
- Pada level Fakultas/Direktorat, pelaporan triwulan dilaksanakan di tingkat Program Studi/Kaprodi (penyesuaian struktur kompilasi Dekan/Direktur mengikuti kesepakatan pimpinan).

---

## 3. Bagian II: Panduan Admin

### 3.1 Masuk Panel Admin & Dashboard Monitoring 80 Unit

1. Masuk pada halaman `/login` menggunakan username `admin` dan kata sandi Admin.
2. Pada **Dashboard Monitoring** (`/admin`), pantau 4 KPI utama yang disaring ketat per Tahun:
   - **Cakupan Pelaporan Unit** (`X / 80` unit melapor pada triwulan terpilih).
   - **Antrean Verifikasi** (dokumen SK & TW berstatus `Menunggu`).
   - **Dokumen Sudah Sesuai**.
   - **Revisi & Tidak Terselesaikan**.
3. Gunakan grafik **Status Pelaporan per Induk Unit**, panel **Perlu Tindak Lanjut**, **Matriks Kepatuhan Pelaporan**, dan tombol **Unduh Ringkasan (CSV)**.

### 3.2 Mengelola Master Sasaran Strategis

1. Buka menu **Master Sasaran Strategis** (`/admin/master-sasaran`). Secara baku tersedia 8 Sasaran Strategis resmi (`SS01` sampai `SS08`, termasuk alias lama `6a`/`6b`/`6c` pada `SS06`-`SS08`) lengkap dengan judul Jangka Panjang (2026-2040) dan rumusan Jangka Menengah (2026-2030).
2. Klik **+ Sasaran Strategis** untuk menambahkan kode baru (`SS09`, dst.), atau gunakan ikon ubah/nonaktifkan/hapus pada baris yang ada.
3. Setiap penghapusan master mencatat *tombstone* di database server sehingga master terhapus tidak akan muncul lagi di dropdown unit maupun hidup kembali setelah muat ulang, sekaligus terekam di Log Audit.

### 3.3 Mengatur Tahun, Periode, & Tenggat Waktu (Aturan 1 Triwulan Aktif)

1. Buka menu **Periode dan Tenggat Waktu** (`/admin/periode`).
2. **Menambah / Menghapus Tahun:**
   - Klik **+ Tambah Tahun** untuk membuat 5 slot jadwal tahun baru (`Sasaran Kinerja Tahunan` + `Triwulan I-IV`).
   - Untuk tahun nonaktif yang tidak memiliki dokumen arsip resmi, tersedia tombol **Hapus Tahun** dengan konfirmasi dan pencatatan Log Audit.
3. **Aturan Tunggal Pembukaan Triwulan:**
   - Sistem hanya mengizinkan **1 periode Triwulan aktif dibuka** dalam satu waktu.
   - Untuk berpindah dari TW I ke TW II: matikan sakelar **Triwulan I** terlebih dahulu, lalu nyalakan sakelar **Triwulan II**.
   - Membuka TW II tidak akan membuat 80 dokumen `Menunggu` palsu; seluruh unit berstatus awal **Belum Melapor** dan dokumen hanya dibuat saat unit mulai mengisi.
4. **Mengatur Tanggal Mulai & Tenggat:**
   - Isi **Mulai Pengisian (00:00 WIB)** dan **Tenggat Waktu (23:59 WIB)** lalu klik **Simpan Jadwal**.
   - Gunakan **Tampilkan di Unit** untuk mengarahkan tampilan utama beranda unit, atau **Reset Jadwal** untuk mengosongkan tanggal dan mengunci kembali slot.

### 3.4 Verifikasi Sasaran Kinerja, Verifikasi Laporan Triwulan, & Batal Validasi

1. Buka **Verifikasi Sasaran Kinerja** (`/admin/verifikasi-sk`) atau **Verifikasi Laporan Triwulan** (`/admin/verifikasi-tw`).
2. Klik ikon mata -> **Periksa & Verifikasi**. Meja pemeriksaan bersifat **baca-saja** (tombol Edit data unit dihapus total karena Admin bertugas memeriksa, memberi catatan revisi, atau memvalidasi).
3. **Memeriksa Bukti Eviden:** Klik tautan cloud atau tombol berkas terunggah untuk membuka **Pratinjau Bukti**. Untuk berkas terunggah, Admin dapat menekan tombol **Tandai Terverifikasi Peninjau** yang langsung tersimpan di server.
4. **Meminta Revisi Per Baris:** Klik tombol **Beri Catatan** di ujung kanan baris kegiatan, tuliskan catatan perbaikan (maksimal 500 karakter), klik **Selesai**, lalu klik **Kirim Revisi (...)**.
5. **Mengesahkan Dokumen:** Klik **Validasi (Sudah Sesuai)**. Sistem menunggu konfirmasi transaksi dari server PostgreSQL sebelum menampilkan pesan sukses. Status akan tetap konsisten setelah reload, keluar-masuk akun, maupun pada perangkat kedua.
6. **Batal Validasi (Undo Validation):**
   - Jika terjadi kesalahan validasi, klik tombol **Batal Validasi** (pada detail dokumen, meja pemeriksaan, atau baris di Arsip dan Rekapitulasi).
   - Isi alasan pembatalan (opsional) lalu klik **Ya, Batalkan Validasi**.
   - Status dokumen langsung kembali dari `Sudah Sesuai` menjadi `Revisi`, formulir unit otomatis terbuka kembali (walau periode sudah tutup), 1 notifikasi terkirim ke unit terkait, dan peristiwa dicatat ke Log Audit.

### 3.5 Siaran Pengingat 80 Unit & Status Baca Per Unit

1. Klik tombol siaran pengingat di bilah atas Admin.
2. Pilih penerima (`Semua Unit (80 Unit Pelapor)`, `Unit Belum Melapor`, `Unit Status Revisi`, atau `Pilih Unit Tertentu`), prioritas (`Mendesak`, `Penting`, `Informasi Umum`), pintasan menu, dan batas berlaku (opsional).
3. Klik **Kirim Pengingat Realtime**.
4. Pantau progres baca di daftar riwayat siaran (`X/80 unit membaca`). Pelacakan baca disimpan terpisah per unit di server sehingga 1 unit yang menandai dibaca tidak akan mengubah status baca 79 unit lainnya.

### 3.6 Arsip Dokumen Resmi, Arsip Eviden, & Unduh Rekap Master

Buka menu **Arsip dan Rekapitulasi** (`/admin/arsip`). Halaman ini khusus menampilkan arsip resmi final berstatus **Sudah Dilaporkan** (dokumen dalam proses verifikasi dikelola di menu Verifikasi, sedangkan draf tetap menjadi ruang kerja privat masing-masing unit):

- **Tab Arsip Dokumen:** Menampilkan dokumen Sasaran Kinerja dan Laporan Triwulan berstatus `Sudah Dilaporkan` lintas tahun dengan filter Pencarian, Tahun, Periode, Unit, dan Jenis Dokumen, serta aksi **Lihat Detail**, **Batal Validasi**, **Unduh Excel (.xlsx)**, dan **Pratinjau & Cetak PDF**.
- **Tab Arsip Eviden:** Menghimpun otomatis seluruh tautan cloud dan berkas bukti dari Laporan Triwulan berstatus `Sudah Dilaporkan`, menampilkan ringkasan `X tautan · Y berkas`, menyediakan pratinjau/verifikasi berkas, serta tombol **Unduh Daftar Eviden (CSV)**.
- **Tombol Unduh Rekap Master:** Menyediakan 4 format ekspor khusus data `Sudah Dilaporkan` sesuai filter aktif:
  1. **Rekap Keseluruhan PDF (`.pdf`)**
  2. **Rekap Master Excel multi-sheet (`.xlsx`)**
  3. **Arsip Paket Unit (`.zip`)**
  4. **Ringkasan Daftar Dokumen (`.xlsx`)**

### 3.7 Manajemen Akun Pengguna (Tambah, Ubah, Reset Sandi, Hapus) & Log Audit

Buka menu **Manajemen Akun** (`/admin/manajemen-akun`):

- **Tab Daftar Akun:**
  - Cari dan saring seluruh akun berdasarkan peran (`Unit Pelapor`, `Pimpinan`, `Admin`) dan status (`Aktif` / `Nonaktif`).
  - **Tambah Akun Baru / Buat Ulang Unit:** Klik **+ Tambah Akun Unit / Admin**. Tersedia pilihan *Isi cepat dari struktur unit ITPLN* untuk mengisi otomatis data unit baku (sangat praktis saat membuat ulang akun unit dengan kata sandi baru).
  - **Ubah Data & Reset Kata Sandi:** Klik ikon pensil pada baris akun, ubah nama tampilan/unit atau isi **Reset Kata Sandi Baru** (min. 6 karakter), lalu simpan.
  - **Nonaktifkan / Aktifkan Akun:** Klik ikon kunci/centang untuk menangguhkan atau memulihkan akses masuk akun.
  - **Hapus Akun Permanen:** Klik ikon tempat sampah dan konfirmasi. Akun dihapus permanen dari database server (tidak akan muncul kembali saat server dimulai ulang) dan tidak lagi dapat login, sedangkan arsip dokumen pelaporan sebelumnya tetap utuh.
- **Tab Log Audit Aktivitas:**
  - Menampilkan seluruh catatan audit transaksional dari server (waktu, pelaku, peran, jenis aksi, target, dan ringkasan), dapat dicari dan disaring berdasarkan jenis aktivitas.

### 3.8 Integrasi API Realtime untuk Manajemen Risiko & BPTI

Buka menu **Integrasi API** (`/admin/integrasi-api`) untuk mengaktifkan dan mengelola pertukaran data realtime 2 dataset (**Sasaran Strategis** dan **Sasaran Kinerja**) ke sistem Manajemen Risiko / BPTI melalui REST API, SSE Realtime Stream, dan Webhook ber-HMAC. Gunakan tombol **Unduh Panduan Integrasi API BPTI (.md)** untuk menyerahkan dokumentasi teknis kepada tim IT BPTI.

---

## 4. Lampiran: Standar Kode Dokumen, 6 Aturan Status, & Pemecahan Kendala

### A. Standar Kode Dokumen Resmi

| Jenis Dokumen | Format Baku | Contoh |
| :--- | :--- | :--- |
| Sasaran Kinerja Tahunan | `SK-[Tahun]-[Unit]-[Induk]` | `SK-2026-PRODI S1-TI-FTEN` |
| Laporan Triwulan | `LTW-[Periode]-[Tahun]-[Unit]-[Induk]` | `LTW-I-2026-PRODI S1-TI-FTEN` |
| Draf Laporan Triwulan | `DRAF-LTW-[Periode]-[Tahun]-[Unit]-[Induk]` | `DRAF-LTW-II-2026-BPTI-PMA` |

### B. Ringkasan Pemecahan Kendala Cepat

| Kendala | Solusi |
| :--- | :--- |
| Muncul pita merah **Gagal menyimpan perubahan ke server** | Periksa koneksi internet lalu tekan tombol **Coba Simpan Ulang**. Jangan tutup halaman sampai konfirmasi simpan berhasil. |
| Angka persentase `-5` atau `120` ditolak | Masukkan angka riil dalam rentang `0` sampai `100` tanpa tanda minus. |
| Tombol **Kirim Laporan** tidak aktif | Pastikan seluruh baris sasaran sudah diisi progresnya (tahap, realisasi, persen 0-100%, bukti eviden, dan kolom kendala bila `< 100%`). |
| Gagal mengaktifkan Triwulan II di menu Admin | Matikan (OFF) sakelar Triwulan I terlebih dahulu sesuai aturan 1 triwulan aktif, lalu hidupkan (ON) Triwulan II. |
| Lupa kata sandi akun unit | Hubungi Admin untuk melakukan reset kata sandi pada menu **Manajemen Akun**. |

---

*Dokumen ini disusun sebagai acuan operasional resmi pengguna dan administrator SIPETRI ITPLN serta siap ditinjau kesesuaian bahasanya oleh Satuan Pengawasan Internal (SPI).*
