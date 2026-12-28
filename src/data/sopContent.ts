export type SopRole = "staff" | "admin"

export type SopStatusRow = {
  status: "Draf" | "Menunggu" | "Revisi" | "Sudah Dilaporkan"
  badgeTone: "draf" | "menunggu" | "revisi" | "disetujui"
  meaning: string
  action: string
}

export type SopExportRow = {
  label: string
  extension: string
  purpose: string
  contents: string
}

export type SopQuickFix = {
  issue: string
  fix: string
}

export type SopChapter = {
  id: string
  number: string
  menuRef: string
  title: string
  purpose: string
  steps: string[]
  mandatoryTitle: string
  mandatoryRules: string[]
  quickFixes: SopQuickFix[]
  statusTable?: SopStatusRow[]
  exportTable?: SopExportRow[]
}

export type SopDocumentSpec = {
  role: SopRole
  docCode: string
  shortLabel: string
  roleBadge: string
  title: string
  subtitle: string
  audience: string
  scopeSummary: string
  chapters: SopChapter[]
}

export const SOP_STAFF_DOC: SopDocumentSpec = {
  role: "staff",
  docCode: "MB-SIPETRI-USER-01",
  shortLabel: "Manual Book User (Unit & Pimpinan)",
  roleBadge: "Unit Pelapor & Pimpinan (80 Unit Kerja)",
  title: "Manual Book & Panduan Operasional User SIPETRI",
  subtitle:
    "Panduan lengkap mulai dari masuk sistem, ganti kata sandi mandiri, penyusunan Sasaran Kinerja Tahunan (RKA), pelaporan realisasi Triwulan I sampai IV beserta bukti dukung, pemahaman 6 aturan status laporan, perbaikan revisi, monitoring keterlambatan, hingga cetak PDF/Excel resmi.",
  audience: "Pembuat Laporan, Staf Unit Kerja, Prodi, dan Pimpinan ITPLN",
  scopeSummary: "5 Bab Operasional · Acuan Waktu Asia/Jakarta (WIB)",
  chapters: [
    {
      id: "staf-bab-1-login-beranda",
      number: "Bab 1",
      menuRef: "Portal -> Login -> Dashboard & Informasi Akun",
      title: "Masuk Sistem, Ganti Kata Sandi, & Membaca Dashboard",
      purpose:
        "Memastikan pengguna Unit dan Pimpinan berhasil masuk ke ruang kerja terverifikasi server, menjaga keamanan kata sandi secara mandiri, memahami 6 aturan status laporan, serta membaca pengingat dan batas waktu WIB.",
      steps: [
        'Buka halaman depan Portal SIPETRI, klik tombol "Masuk Aplikasi", lalu masukkan "Username Akun / Kode Unit" (contoh Unit/Prodi: "bpti", "bpk", "baum", "s1-ti"; contoh Pimpinan: "rektor", "wr1", "fket") dan "Kata Sandi", kemudian klik "Masuk". Sistem memverifikasi akun ke server database dan mengunci identitas unit secara otomatis.',
        'Untuk mengganti kata sandi secara mandiri: klik menu profil akun di pojok kiri bawah sidebar -> pilih "Info Akun" -> klik tombol "Ganti Kata Sandi" -> masukkan Kata Sandi Saat Ini, Kata Sandi Baru (minimal 6 karakter), dan Konfirmasi Kata Sandi Baru -> klik "Simpan Kata Sandi Baru".',
        'Pada menu "Dashboard", baca kartu sambutan untuk melihat periode aktif (Tahun dan Triwulan) serta kartu "Batas pengumpulan" di sisi kanan atas. Jika Admin belum menjadwalkan tanggal tenggat, sistem menampilkan label "Belum Dijadwalkan".',
        'Periksa bagian "Alur & Status Dokumen" pada Dashboard: status laporan yang telah disahkan tampil sebagai "Sudah Dilaporkan", disertai kondisi nyata per sasaran (contoh: "1 selesai, 3 belum selesai" atau "1 selesai, 1 terlambat").',
        'Khusus akun Pimpinan (Rektor, Wakil Rektor, Dekan/Direktur): gunakan 2 tab di atas Dashboard untuk berpindah antara "Kinerja Saya" dan "Pantauan Unit Naungan". Rektor memantau seluruh 80 unit pelapor (79 unit bawahan dan unit Rektor sendiri), sedangkan Wakil Rektor I memantau 10 unit di bawah koordinasinya (antara lain BPM, LPPM, PKA, BAA, BPAK, BPP, BPUB, BKAN, BKAI, dan Perpustakaan).',
        'Jika muncul banner "Pengingat Mendesak" (merah) atau "Pengingat Penting" (kuning) dari Admin, klik tombol pintas menu tujuan untuk segera menindaklanjuti atau klik "Tandai dibaca" setelah instruksi dipahami. Status baca dicatat per masing-masing unit di server.',
      ],
      mandatoryTitle: "Aturan Keamanan Akun, Waktu WIB, & 6 Status Laporan",
      mandatoryRules: [
        "Seluruh jadwal mulai dan tenggat akhir menggunakan zona waktu Asia/Jakarta (WIB, UTC+07:00) hingga pukul 23:59:59 WIB pada tanggal tenggat.",
        "Aturan 6 status kondisi sasaran: (1) 100% & waktu belum lewat -> Selesai; (2) < 100% & waktu belum lewat -> Belum Selesai (Belum Selesai dan Belum Terlewat); (3) < 100% & waktu sudah lewat -> Belum Selesai dan Terlewat; (4) 100% tetapi melewati batas waktu -> Selesai Terlambat (status terlambat didahulukan); (5) belum selesai hingga akhir TW IV -> Tidak Terselesaikan; (6) unit tidak melapor sampai periode ditutup -> Tidak Melaporkan / Tidak Terlaporkan.",
        "Penggantian kata sandi langsung tersimpan aman di server database. Jika lupa kata sandi, hubungi Admin untuk melakukan reset kata sandi melalui menu Manajemen Akun.",
      ],
      quickFixes: [
        {
          issue: 'Muncul pesan "Username atau kata sandi tidak sesuai" atau akun dinonaktifkan',
          fix: "Periksa penulisan username huruf kecil tanpa spasi dan pastikan tidak ada kesalahan huruf kapital pada kata sandi. Bila akun telah diubah atau baru dibuat ulang oleh Admin, gunakan kata sandi terbaru dari Admin.",
        },
        {
          issue: "Halaman login sempat berhenti saat memeriksa sesi",
          fix: "Sistem dilengkapi batas waktu koneksi 12 detik dengan pesan bahasa Indonesia yang jelas. Periksa koneksi internet Anda lalu klik Masuk kembali.",
        },
      ],
    },
    {
      id: "staf-bab-2-sasaran-kinerja",
      number: "Bab 2",
      menuRef: "Menu: Isi Sasaran Kinerja",
      title: "Menyusun Sasaran Kinerja Tahunan (RKA Unit)",
      purpose:
        "Menyusun rencana program kerja dan sasaran kinerja tahunan (merujuk 8 Sasaran Strategis resmi SS01 sampai SS08, termasuk alias lama 6a/6b/6c pada SS06-SS08) sebagai prasyarat utama sebelum lembar Laporan Triwulan I sampai IV terbuka otomatis.",
      steps: [
        'Klik menu "Isi Sasaran Kinerja" pada sidebar kiri. Identitas Unit Pelapor terkunci otomatis sesuai akun yang sedang masuk.',
        'Pilih tahun pelaporan pada dropdown "Tahun RKA / Sasaran" yang berstatus "[Dibuka]".',
        'Klik "+ Tambah Program / Sasaran" untuk membuka formulir input baris pada tabel resmi 6 kolom berheader hijau.',
        'Pilih "Sasaran Strategis" dari 8 daftar master aktif resmi yang dikelola Admin (kode SS01 sampai SS08, termasuk alias 6a/6b/6c pada SS06-SS08). Master yang sudah dihapus Admin tidak lagi muncul pada pilihan dropdown.',
        'Isi nama "Program Kerja", uraian "Sasaran Kinerja", "Bulan Mulai", "Bulan Selesai", serta "Keterangan" (opsional). Pada tahap penyusunan RKA/Sasaran Kinerja, lampiran bukti eviden tidak diwajibkan (bukti eviden wajib dilampirkan saat pelaporan realisasi Triwulan).',
        'Untuk menambahkan sasaran kinerja kedua pada Program Kerja yang sama, klik tombol tambah sasaran pada baris program terkait agar kolom No, Sasaran Strategis, dan Program Kerja otomatis tergabung (merge cell). Duplikat persis (SS + Program + Sasaran + Keterangan sama) otomatis ditolak sistem.',
        'Klik "Simpan Draf" untuk menyimpan progres ke server, cek tampilan berkop ITPLN lewat tombol "Pratinjau", lalu klik "Kirim Sasaran" setelah seluruh isian lengkap. Begitu berstatus "Sudah Dilaporkan" dari Admin, menu "Isi Laporan Triwulan" otomatis terbuka dan terisi dari data RKA ini.',
      ],
      mandatoryTitle: "Aturan Prasyarat RKA & Validasi Server",
      mandatoryRules: [
        "Menu Isi Laporan Triwulan terkunci otomatis selama Sasaran Kinerja tahun berjalan belum dikirim dan belum berstatus Sudah Dilaporkan dari Admin.",
        "Bukti eviden tidak diwajibkan pada tahap penyusunan Sasaran Kinerja Tahunan (RKA); bukti eviden wajib diunggah atau ditautkan pada tahap Laporan Realisasi Triwulan.",
        "Seluruh Sasaran Strategis yang dikirim divalidasi di sisi server terhadap daftar master aktif. Jika ada baris yang masih menggunakan master nonaktif/terhapus, perbarui ke Sasaran Strategis aktif sebelum mengirim.",
        "Setiap penyimpanan draf dan pengiriman menunggu konfirmasi server database. Jika koneksi terputus, pesan kesalahan akan tampil bersama tombol Coba Simpan Ulang.",
      ],
      quickFixes: [
        {
          issue: "Muncul peringatan Sasaran Strategis sudah dihapus atau nonaktif saat mengirim",
          fix: "Buka kembali baris yang ditandai, pilih Sasaran Strategis aktif yang sesuai dari dropdown terbaru, simpan baris, lalu tekan Kirim Sasaran kembali.",
        },
        {
          issue: "Menu Isi Laporan Triwulan masih menampilkan status terkunci",
          fix: "Periksa menu Riwayat dan pastikan dokumen Sasaran Kinerja tahun aktif Anda sudah berstatus Sudah Dilaporkan dari Admin (bukan masih Draf, Menunggu, atau Revisi).",
        },
      ],
    },
    {
      id: "staf-bab-3-laporan-triwulan",
      number: "Bab 3",
      menuRef: "Menu: Isi Laporan Triwulan",
      title: "Mengisi Laporan Realisasi Triwulan (TW I sampai IV) & Bukti Eviden",
      purpose:
        "Melaporkan progres riil terakhir tiap sasaran kinerja per triwulan, melampirkan tautan cloud atau unggahan berkas bukti (evidence), serta mengisi kendala dan rencana penyelesaian bila capaian di bawah 100%.",
      steps: [
        'Buka menu "Isi Laporan Triwulan". Periode triwulan yang dikerjakan otomatis mengikuti jadwal aktif yang dibuka Admin, dengan format kode dokumen baku LTW-[Periode]-[Tahun]-[Unit]-[Induk].',
        'Saat triwulan baru dibuka (misalnya TW II), tabel utama dimulai kosong untuk isian baru, sementara riwayat capaian triwulan sebelumnya tampil sebagai referensi di dalam pop-up pengisian. Apabila tabel masih kosong atau belum terisi lengkap, tombol Kirim Laporan otomatis dinonaktifkan.',
        'Klik tombol "Isi Progres" pada baris kegiatan untuk membuka pop-up pengisian 13 kolom.',
        'Isi "Waktu Pelaksanaan Program Kerja" secara manual sesuai rentang waktu kegiatan (contoh: "Januari s.d. Maret 2026" atau "Minggu 2 Februari"), lalu isi "Tahap Pelaksanaan (Uraian)", "Realisasi Pelaksanaan (Uraian)", dan angka "Realisasi Pelaksanaan (%)" pada rentang 0 sampai 100 sesuai capaian riil terakhir (tidak dijumlahkan antar-triwulan; angka negatif seperti -5 otomatis ditolak).',
        'Jika realisasi di bawah 100%, lengkapi kolom wajib "Kendala", "Rencana Penyelesaian Kendala", dan "Waktu Penyelesaian Kendala". Jika realisasi mencapai 100%, kolom kendala otomatis bersih dan tidak perlu diisi.',
        'Lampirkan bukti capaian (wajib pada setiap progres, bukan hanya saat 100%): Anda dapat menempelkan tautan penyimpanan awan (Google Drive/OneDrive diawali https://) pada kolom "Link Evidence" ATAU mengunggah berkas langsung (PDF, JPG, PNG, DOCX, XLSX maksimal 2 MB) menggunakan tombol "Unggah Berkas", lalu klik "Pratinjau" untuk memastikan berkas terbaca.',
        'Program kerja yang telah mencapai 100% pada triwulan sebelumnya otomatis terkunci pada triwulan berikutnya dengan keterangan "Selesai di Triwulan [X]". Pada Triwulan IV, seluruh program kerja tetap tampil lengkap sebagai Laporan Akhir Tahun.',
        'Klik "Simpan Draf" untuk menyimpan ke server secara bertahap, atau klik "Pratinjau" -> "Kirim Laporan" untuk mengirim ke antrean verifikasi Admin.',
      ],
      mandatoryTitle: "Aturan Wajib Persentase 0-100%, Bukti Eviden, & Validasi Tabel",
      mandatoryRules: [
        "Nilai persentase capaian wajib berada pada rentang 0 sampai 100 dan divalidasi di sisi klien maupun server (angka negatif seperti -5 atau di atas 100 selalu ditolak).",
        "Bukti capaian (tautan cloud atau unggahan berkas maksimal 2 MB) bersifat wajib di setiap progres realisasi.",
        "Jika unit belum mengisi baris program kerja atau tabel masih kosong, tombol Kirim Laporan disembunyikan/dinonaktifkan hingga seluruh baris wajib dilengkapi.",
      ],
      quickFixes: [
        {
          issue: "Unggah berkas bukti ditolak oleh sistem",
          fix: "Pastikan ukuran berkas maksimal 2 MB dan formatnya termasuk PDF, PNG, JPG/JPEG, WEBP, DOC/DOCX, atau XLS/XLSX. Untuk berkas lebih besar, unggah ke Google Drive lalu tempelkan tautan https:// di kolom Link Evidence.",
        },
        {
          issue: "Angka persentase menampilkan peringatan merah dan tidak bisa disimpan",
          fix: "Hapus tanda minus atau karakter huruf; masukkan hanya angka riil antara 0 sampai 100 (misalnya 10, 70, atau 100).",
        },
      ],
    },
    {
      id: "staf-bab-4-riwayat-revisi-unduh",
      number: "Bab 4",
      menuRef: "Menu: Riwayat & Monitoring Keterlambatan",
      title: "Perbaikan Revisi, Monitoring Keterlambatan, Arsip Eviden, & Cetak PDF",
      purpose:
        "Menindaklanjuti catatan revisi per baris maupun pembatalan validasi dari Admin, memantau item tidak terselesaikan atau terlambat, serta mencetak laporan PDF resmi dan berkas Excel.",
      steps: [
        'Buka menu "Riwayat" (otomatis disaring pada Tahun aktif agar dokumen dan lencana draf tahun lain tidak tercampur). Gunakan tab "Semua", "Laporan Triwulan", "Sasaran Kinerja", atau "Arsip Eviden" (menghitung akurat jumlah tautan dan berkas terunggah).',
        'Untuk memperbaiki dokumen berstatus "Revisi" (baik dari catatan baris maupun hasil "Batal Validasi" Admin): klik tombol "Perbaiki", baca catatan verifikator, ubah isian yang diminta, lalu klik "Kirim Perbaikan". Satu kali kirim ulang langsung mengembalikan dokumen ke antrean Admin berstatus "Menunggu" dan menghapus draf pendamping.',
        'Buka menu "Monitoring Keterlambatan" untuk melihat 4 kartu ringkasan: "Tidak Terlaporkan", "Tidak Terselesaikan", "Terlambat", dan "Ketuntasan" (total keseluruhan sasaran dipantau) beserta narasi tindak lanjut.',
        'Untuk mencetak laporan PDF resmi: klik "Lihat Detail" -> "Pratinjau & Cetak PDF" -> klik "Cetak / Simpan PDF". Pastikan orientasi kertas A4 Landscape; blok tanda tangan otomatis menampilkan "Pembuat Laporan", "Mengetahui" (atasan langsung unit), dan catatan kaki "Dicetak melalui Sistem Pelaporan Triwulan ITPLN" lengkap dengan tanggal serta jam cetak WIB.',
        'Untuk mengunduh data tabel spreadsheet, klik tombol "Unduh Excel (.xlsx)" pada detail dokumen.',
      ],
      mandatoryTitle: "Aturan Revisi, Batal Validasi, & Pengarsipan",
      mandatoryRules: [
        "Dokumen berstatus Menunggu maupun Sudah Dilaporkan bersifat baca-saja, kecuali Admin menjalankan Batal Validasi yang otomatis membuka kembali formulir perbaikan unit.",
        "Pengiriman ulang revisi wajib terkonfirmasi server sebelum menampilkan pesan sukses; status dokumen dan pesan konfirmasi selalu konsisten.",
        "Arsip Eviden otomatis mengumpulkan seluruh tautan cloud dan berkas bukti dari Laporan Triwulan yang telah disahkan berstatus Sudah Dilaporkan.",
      ],
      statusTable: [
        {
          status: "Draf",
          badgeTone: "draf",
          meaning:
            "Dokumen tersimpan di server sebagai draf unit dan belum dikirim ke antrean verifikasi Admin.",
          action: 'Klik "Lanjut Isi" untuk melengkapi dan mengirim, atau "Hapus" untuk membuang draf kosong.',
        },
        {
          status: "Menunggu",
          badgeTone: "menunggu",
          meaning:
            "Dokumen telah dikirim unit (termasuk hasil kirim ulang revisi) dan sedang dalam antrean pemeriksaan Admin.",
          action: 'Klik "Lihat Detail" untuk memantau atau mencetak pratinjau.',
        },
        {
          status: "Revisi",
          badgeTone: "revisi",
          meaning:
            "Admin meminta perbaikan per baris kegiatan atau membatalkan validasi sebelumnya agar unit memperbaiki data.",
          action: 'Klik "Perbaiki", sesuaikan isian yang ditandai, lalu klik "Kirim Perbaikan".',
        },
        {
          status: "Sudah Dilaporkan",
          badgeTone: "disetujui",
          meaning:
            "Dokumen telah disahkan Admin dan masuk ke Arsip Eviden resmi.",
          action: 'Klik "Lihat Detail" untuk mencetak PDF A4 Landscape atau mengunduh Excel.',
        },
      ],
      quickFixes: [
        {
          issue: "Pencarian pada Monitoring Keterlambatan tidak menampilkan baris apa pun",
          fix: 'Periksa pesan "Tidak ada hasil pencarian" di area tabel lalu klik "Reset Pencarian & Filter" untuk menampilkan kembali seluruh item yang dipantau.',
        },
        {
          issue: "Tampilan tabel PDF terpotong saat dicetak",
          fix: 'Pada jendela cetak browser, pilih ukuran kertas "A4", orientasi "Landscape", dan aktifkan opsi "Background graphics".',
        },
      ],
    },
    {
      id: "staf-bab-5-kendala-umum",
      number: "Bab 5",
      menuRef: "Troubleshooting & Pemulihan Sinkronisasi",
      title: "Panduan Mengatasi Kendala Umum & Sinkronisasi Server",
      purpose:
        "Menjadi rujukan cepat bagi Unit Pelapor dan Pimpinan saat menghadapi gangguan koneksi penyimpanan server, periode terkunci, atau pertanyaan struktur pelaporan.",
      steps: [
        "Jika muncul pita peringatan merah di bagian atas layar yang menyatakan penyimpanan ke server gagal, periksa koneksi jaringan lalu klik tombol 'Coba Simpan Ulang' agar perubahan tidak hilang.",
        "Gunakan fitur pencarian cepat Ctrl+K di bilah atas untuk langsung melompat ke menu, unit, atau kode dokumen tertentu.",
        "Apabila terjadi pergantian petugas atau penanggung jawab di unit, segera perbarui kata sandi melalui Informasi Akun -> Ganti Kata Sandi atau koordinasikan dengan Admin.",
      ],
      mandatoryTitle: "Ketentuan Persistensi Data & Pergantian Petugas",
      mandatoryRules: [
        "Seluruh draf, pengiriman, revisi, dan berkas eviden disimpan di database server PostgreSQL sehingga tetap konsisten saat halaman dimuat ulang, keluar-masuk akun, atau dibuka dari perangkat berbeda.",
        "Apabila unit tidak melapor hingga periode triwulan ditutup oleh Admin (termasuk saat terjadi pergantian personel), periode tersebut tetap tercatat sebagai Tidak Melaporkan / Tidak Terlaporkan.",
        "Jangan membagikan kata sandi akun unit kepada pihak di luar unit kerja Anda.",
      ],
      quickFixes: [
        {
          issue: 'Muncul pita merah "Gagal menyimpan perubahan ke server"',
          fix: 'Jangan menutup tab sebelum menekan tombol "Coba Simpan Ulang". Jika sesi login telah kedaluwarsa, masuk kembali lalu simpan ulang perubahan.',
        },
        {
          issue: "Tombol Kirim Laporan nonaktif padahal periode sedang dibuka",
          fix: "Pastikan minimal seluruh baris program kerja pada tabel sudah diisi progresnya (persentase 0-100%, uraian tahap/realisasi, bukti eviden, dan kolom kendala bila capaian < 100%).",
        },
        {
          issue: "Periode pelaporan sudah ditutup sebelum unit sempat mengirim",
          fix: "Hubungi Admin dengan menyebutkan nama unit, tahun, dan triwulan terkait jika memerlukan pembukaan kembali jadwal.",
        },
      ],
    },
  ],
}

export const SOP_ADMIN_DOC: SopDocumentSpec = {
  role: "admin",
  docCode: "MB-SIPETRI-ADMIN-02",
  shortLabel: "Manual Book Admin",
  roleBadge: "Admin SIPETRI",
  title: "Manual Book & Panduan Operasional Admin SIPETRI",
  subtitle:
    "Panduan resmi pengelolaan Master Sasaran Strategis, jadwal periode WIB (aturan 1 triwulan aktif), verifikasi dokumen & Batal Validasi, siaran pengingat 80 unit, manajemen akun & log audit, arsip eviden, rekap master, serta integrasi API BPTI.",
  audience: "Admin Sistem Pelaporan Triwulan ITPLN",
  scopeSummary: "6 Bab Operasional · Kendali 80 Unit Kerja & Prodi ITPLN",
  chapters: [
    {
      id: "admin-bab-1-periode-tenggat",
      number: "Bab 1",
      menuRef: "Menu: Periode dan Tenggat Waktu & Master Sasaran Strategis",
      title: "Mengelola Master Sasaran Strategis, Tahun, & Jadwal Periode WIB",
      purpose:
        "Mengelola daftar resmi Sasaran Strategis, membuka/mengunci siklus tahun dan triwulan secara terkendali, serta memastikan hanya satu triwulan yang aktif dibuka dalam satu waktu tanpa membuat antrean palsu.",
      steps: [
        'Masuk menggunakan akun "admin" dan kata sandi Anda (Anda juga dapat mengganti kata sandi Admin secara mandiri melalui menu profil -> Informasi Akun -> Ganti Kata Sandi).',
        'Buka menu "Master Sasaran Strategis" untuk menambah, mengubah, mengaktifkan, atau menghapus 8 kode Sasaran Strategis resmi (SS01 sampai SS08, termasuk alias lama 6a/6b/6c pada SS06-SS08 beserta rumusan jangka panjang 2026-2040 dan jangka menengah 2026-2030). Master yang dihapus otomatis hilang dari dropdown SK unit dan tidak akan muncul kembali setelah muat ulang.',
        'Buka menu "Periode dan Tenggat Waktu" untuk mengelola tahun pelaporan. Klik "+ Tambah Tahun" untuk membuat slot baru (Sasaran Kinerja + Triwulan I-IV), atau klik "Hapus Tahun" pada tahun nonaktif yang belum memiliki dokumen arsip resmi.',
        'Aturan 1 Triwulan Aktif: hanya 1 periode Triwulan yang boleh berstatus dibuka dalam satu waktu. Untuk berpindah dari Triwulan I ke Triwulan II, matikan sakelar Triwulan I terlebih dahulu, lalu nyalakan sakelar Triwulan II.',
        'Isi tanggal "Mulai Pengisian (00:00 WIB)" dan "Tenggat Waktu (23:59 WIB)" lalu klik "Simpan Jadwal". Membuka Triwulan baru tidak akan membuat 80 dokumen Menunggu palsu; seluruh unit otomatis dimulai berstatus "Belum Melapor" hingga unit mengisi laporannya.',
        'Gunakan tombol "Tampilkan di Unit" untuk mengarahkan tampilan utama beranda unit ke triwulan tertentu, atau "Reset Jadwal" untuk mengosongkan tanggal dan mengunci kembali slot.',
      ],
      mandatoryTitle: "Aturan Penjadwalan WIB & Penghapusan Terkontrol",
      mandatoryRules: [
        "Hanya 1 periode Triwulan yang boleh aktif dibuka pada satu waktu. Mematikan triwulan aktif terlebih dahulu adalah syarat wajib sebelum membuka triwulan berikutnya.",
        "Membuka atau menjadwalkan triwulan baru tidak membuat dokumen Menunggu otomatis; dokumen baru tercipta ketika unit menyimpan atau mengirim laporannya.",
        "Penghapusan tahun kosong, reset jadwal, serta perubahan Master Sasaran Strategis langsung disimpan transaksional di server database dan dicatat pada Log Audit Aktivitas.",
      ],
      quickFixes: [
        {
          issue: "Tidak dapat menyalakan sakelar Triwulan II karena muncul peringatan periode lain masih aktif",
          fix: "Matikan (OFF) sakelar Triwulan I terlebih dahulu, tunggu konfirmasi tersimpan dari server, lalu nyalakan (ON) sakelar Triwulan II.",
        },
        {
          issue: "Tahun tertentu tidak bisa dihapus lewat tombol Hapus Tahun",
          fix: "Tahun yang sedang aktif di unit atau sudah memiliki dokumen arsip terkirim dilindungi dari penghapusan agar jejak audit dan arsip institusi tetap aman.",
        },
      ],
    },
    {
      id: "admin-bab-2-dashboard-monitoring",
      number: "Bab 2",
      menuRef: "Menu: Dashboard Monitoring & Monitoring Keterlambatan",
      title: "Memantau Kepatuhan 80 Unit & Monitoring Keterlambatan",
      purpose:
        "Memantau tingkat kepatuhan pelaporan lintas 80 unit kerja per tahun dan triwulan, menganalisis tren antartriwulan, serta mengawasi pekerjaan tidak terselesaikan dan terlambat.",
      steps: [
        'Buka menu "Dashboard Monitoring" untuk melihat Cakupan Pelaporan Unit, Antrean Verifikasi, Dokumen Sudah Dilaporkan, serta Revisi & Tidak Terselesaikan yang dipisah ketat berdasarkan tahun aktif.',
        'Periksa grafik "Status Pelaporan per Induk Unit", panel "Perlu Tindak Lanjut" (tab Belum, Menunggu, Revisi), dan "Matriks Kepatuhan Pelaporan" sepanjang tahun (SK serta TW I sampai TW IV).',
        'Klik tombol "Unduh Ringkasan (CSV)" untuk mengunduh tabel kepatuhan 80 unit secara cepat.',
        'Buka menu "Monitoring Keterlambatan" untuk memantau 2 pemicu resmi: (1) unit tidak melapor hingga periode ditutup (Tidak Terlaporkan) dan (2) program kerja melewati target waktu dengan capaian < 100% (Tidak Terselesaikan) atau selesai 100% melewati batas waktu (Terlambat).',
        'Amati 4 kartu KPI ("Tidak Terlaporkan", "Tidak Terselesaikan", "Terlambat", dan "Ketuntasan" yang menampilkan total keseluruhan sasaran) serta pita narasi tindak lanjut di bawah kartu KPI.',
      ],
      mandatoryTitle: "Aturan Pemisahan Tahun & Status Matriks",
      mandatoryRules: [
        "Seluruh hitungan KPI Dashboard Monitoring, Arsip, dan Matriks Kepatuhan disaring ketat sesuai Tahun yang dipilih agar data atau draf tahun lain tidak tercampur.",
        "Unit yang belum mengirim laporan pada triwulan yang masih terbuka tercatat Belum Melapor; apabila triwulan sudah ditutup tanpa kiriman, matriks dan monitoring mencatatnya sebagai Tidak Terlaporkan.",
        "Pencarian pada Monitoring Keterlambatan yang tidak menemukan kecocokan menampilkan pesan pencarian kosong beserta tombol Reset Pencarian & Filter.",
      ],
      quickFixes: [
        {
          issue: "Daftar pada Monitoring Keterlambatan kosong setelah mengetik nama unit",
          fix: 'Periksa pesan "Tidak ada hasil pencarian" lalu klik "Reset Pencarian & Filter" atau ubah pilihan Tahun dan Triwulan.',
        },
        {
          issue: "Ingin mengingatkan seluruh unit yang masih memiliki item Tidak Terselesaikan",
          fix: 'Klik tombol "Ingatkan Unit Belum Selesai" di kanan atas Monitoring Keterlambatan untuk membuka jendela Siaran Pengingat dengan penerima otomatis terfilter.',
        },
      ],
    },
    {
      id: "admin-bab-3-verifikasi-revisi",
      number: "Bab 3",
      menuRef: "Verifikasi Sasaran Kinerja & Verifikasi Laporan Triwulan",
      title: "Verifikasi Dokumen, Catatan Revisi per Baris, Verifikasi Berkas, & Batal Validasi",
      purpose:
        "Memeriksa kiriman Sasaran Kinerja dan Laporan Triwulan secara baca-saja tanpa mengubah data unit, memverifikasi berkas/tautan bukti eviden, meminta revisi per baris kegiatan, mengesahkan Sudah Dilaporkan, atau membatalkan validasi.",
      steps: [
        'Buka menu "Verifikasi Sasaran Kinerja" atau "Verifikasi Laporan Triwulan", lalu saring status "Menunggu".',
        'Klik ikon mata pada baris dokumen untuk melihat detail, lalu klik "Periksa & Verifikasi" untuk membuka meja pemeriksaan baca-saja (Admin tidak memiliki tombol Edit atas isian unit).',
        'Periksa kesesuaian Sasaran Strategis, Program Kerja, Sasaran Kinerja, Realisasi (%), Kendala/Rencana Penyelesaian (untuk capaian < 100%), serta klik tautan atau tombol pratinjau berkas pada kolom "Link Evidence".',
        'Khusus bukti berupa berkas terunggah (PDF/gambar/dokumen), buka jendela Pratinjau Bukti lalu klik "Tandai Terverifikasi Peninjau" untuk mencatat status verifikasi berkas di server.',
        'Jika terdapat baris yang perlu diperbaiki unit: klik tombol "Beri Catatan" di ujung kanan baris kegiatan, tuliskan catatan revisi (maksimal 500 karakter), klik "Selesai", lalu klik "Kirim Revisi (...)".',
        'Jika seluruh isian dan bukti sudah benar, klik "Validasi (Sudah Dilaporkan)". Pesan sukses hanya tampil setelah server mengonfirmasi data tersimpan permanen di database.',
        'Apabila ditemukan kekeliruan setelah dokumen disahkan, klik tombol "Batal Validasi" (tersedia pada meja detail, verifikasi, maupun baris Arsip), isi alasan pembatalan, lalu konfirmasi. Status dokumen langsung berubah dari Sudah Dilaporkan menjadi Revisi, formulir unit terbuka kembali, satu notifikasi terkirim ke unit, dan peristiwa tercatat di Log Audit.',
      ],
      mandatoryTitle: "Prinsip Pemisahan Tugas Verifikator & Persistensi Transaksional",
      mandatoryRules: [
        "Admin dilarang mengubah langsung angka atau teks laporan unit; seluruh perbaikan dilakukan oleh unit melalui mekanisme Revisi atau Batal Validasi.",
        "Setiap keputusan Validasi, Kirim Revisi, maupun Batal Validasi disimpan secara transaksional di server PostgreSQL sehingga tetap persisten setelah muat ulang halaman, keluar-masuk akun, maupun dibuka dari perangkat kedua.",
        "Seluruh aksi verifikasi dan pembatalan validasi otomatis direkam ke Log Audit Aktivitas lengkap dengan waktu, pelaku, dan ID dokumen.",
      ],
      quickFixes: [
        {
          issue: "Keputusan validasi gagal disimpan karena koneksi terputus",
          fix: "Sistem akan menampilkan pesan error tanpa menutup jendela pemeriksaan. Periksa koneksi jaringan Anda lalu klik tombol Validasi kembali hingga pesan konfirmasi tersimpan di server muncul.",
        },
        {
          issue: "Salah mengesahkan dokumen unit menjadi Sudah Dilaporkan",
          fix: 'Buka dokumen tersebut di menu Verifikasi atau Arsip dan Rekapitulasi, lalu klik ikon "Batal Validasi" untuk mengembalikannya ke status Revisi.',
        },
      ],
    },
    {
      id: "admin-bab-4-siaran-pengingat",
      number: "Bab 4",
      menuRef: "Tombol Siaran Pengingat di Header Atas",
      title: "Mengirim Siaran Pengingat 80 Unit & Memantau Status Baca Akurat",
      purpose:
        "Menyiarkan instruksi atau pengingat tenggat 1 arah kepada seluruh 80 unit, unit belum melapor, unit revisi, atau unit spesifik dengan pelacakan status baca per unit yang akurat di server.",
      steps: [
        'Klik tombol siaran pengingat di bilah atas halaman Admin.',
        'Pilih "Template Cepat (1-Klik)" bila diperlukan, lalu tentukan "Tujuan Penerima": "Semua Unit (80 Unit Pelapor)", "Unit Belum Melapor", "Unit Status Revisi", atau "Pilih Unit Tertentu".',
        'Tentukan "Tingkat Prioritas" ("Mendesak" untuk banner merah, "Penting" untuk banner kuning, atau "Informasi Umum" untuk lonceng notifikasi), "Pintasan Menu Tujuan", dan tanggal "Berlaku Hingga" (opsional, s.d. 23:59:59 WIB).',
        'Periksa judul serta isi pesan pengingat lalu klik "Kirim Pengingat Realtime". Sistem menunggu konfirmasi server sebelum menampilkan notifikasi sukses.',
        'Pantau progres baca pada tab "Daftar Pengingat & Status Baca": hitungan seperti "12/80 unit membaca" dihitung berdasarkan catatan baca individual tiap unit di server (1 unit membaca tidak akan menandai baca bagi 79 unit lainnya).',
        'Gunakan tombol "Arsipkan" untuk menghentikan tampilan banner pengingat di layar unit atau "Hapus" untuk menghapus riwayat pengingat.',
      ],
      mandatoryTitle: "Aturan Pelacakan Baca Per Unit",
      mandatoryRules: [
        "Pengingat siaran tersimpan di database server sehingga benar-benar diterima pada lonceng dan banner setiap akun unit tujuan, lintas perangkat maupun browser.",
        "Status baca dicatat per masing-masing kode unit (readByUnits) sehingga angka progres X/80 selalu akurat.",
        "Gunakan prioritas Mendesak secara terukur hanya untuk tenggat kritis atau instruksi mendesak pimpinan.",
      ],
      quickFixes: [
        {
          issue: "Pengingat siaran gagal dikirim",
          fix: "Pastikan judul dan isi pesan terisi, minimal 1 unit terpilih bila memakai mode Pilih Unit Tertentu, serta koneksi server aktif.",
        },
        {
          issue: "Banner merah masih tampil di unit setelah periode selesai",
          fix: 'Buka jendela Siaran Pengingat -> tab "Aktif" -> klik tombol "Arsipkan" pada siaran terkait.',
        },
      ],
    },
    {
      id: "admin-bab-5-arsip-rekap-master",
      number: "Bab 5",
      menuRef: "Menu: Arsip dan Rekapitulasi",
      title: "Arsip Dokumen, Arsip Eviden, Penghapusan Draf, & Unduh Rekap Master",
      purpose:
        "Mengelola arsip resmi dokumen lintas tahun, meninjau dan memverifikasi seluruh tautan/berkas eviden dari dokumen Sudah Dilaporkan, membersihkan draf unit secara terkontrol, serta mengunduh paket rekap master.",
      steps: [
        'Buka menu "Arsip dan Rekapitulasi". Pilih salah satu dari 3 mode tab: "Arsip Dokumen", "Arsip Eviden", atau "Draf Unit".',
        'Pada tab "Arsip Dokumen", gunakan filter Tahun, Triwulan, Unit, Status, dan Jenis Dokumen. Setiap baris menyediakan aksi Lihat Detail, Batal Validasi (untuk dokumen Sudah Dilaporkan), Unduh Excel (.xlsx), dan Pratinjau/Cetak PDF.',
        'Pada tab "Arsip Eviden", lihat ringkasan akurat jumlah tautan cloud dan berkas terunggah (contoh: "14 bukti (10 tautan · 4 berkas)"). Klik ikon mata untuk membuka Pratinjau & Verifikasi Bukti, atau klik "Unduh Daftar Eviden (CSV)".',
        'Pada tab "Draf Unit", Admin dapat meninjau dan menghapus draf usang unit secara terkontrol melalui ikon hapus; setiap penghapusan dicatat pada Log Audit.',
        'Klik tombol "Unduh Rekap Master" di kanan atas untuk mengunduh laporan konsolidasi dalam format PDF, Excel multi-sheet (.xlsx), Paket ZIP per unit (.zip), atau Ringkasan Excel (.xlsx) yang nilainya selalu sama persis dengan data terkonfirmasi di layar.',
      ],
      mandatoryTitle: "Aturan Konsistensi Ekspor & Arsip Eviden",
      mandatoryRules: [
        "Hasil ekspor PDF, Excel, dan ZIP selalu mencerminkan status terkonfirmasi server yang tampil di layar sesuai filter aktif.",
        "Arsip Eviden otomatis menarik seluruh tautan dan berkas bukti dari Laporan Triwulan berstatus Sudah Dilaporkan tanpa menduplikasi item carry-over yang telah tuntas di triwulan sebelumnya.",
        "Penghapusan draf melalui tab Draf Unit mencatat tombstone di server sehingga draf terhapus tidak muncul kembali setelah muat ulang.",
      ],
      exportTable: [
        {
          label: "Rekap Keseluruhan PDF",
          extension: ".pdf",
          purpose: "Dokumen cetak rekapitulasi keseluruhan Admin",
          contents:
            "Rekapitulasi A4 Landscape berkop resmi ITPLN tanpa kolom tanda tangan, mencantumkan tanggal/waktu cetak WIB serta nama pencetak.",
        },
        {
          label: "Rekap Master Excel",
          extension: ".xlsx",
          purpose: "Olah data komprehensif & evaluasi pimpinan",
          contents:
            "Workbook Excel multi-sheet berisi Ringkasan Kepatuhan 80 Unit, Daftar Dokumen Terfilter, Rincian Laporan Triwulan (13 kolom), dan Rincian Sasaran Kinerja/RKA (6 kolom).",
        },
        {
          label: "Arsip Paket Unit",
          extension: ".zip",
          purpose: "Penyimpanan arsip terstruktur per folder unit kerja",
          contents:
            "Paket ZIP berisi berkas indeks ringkasan arsip serta folder terpisah untuk setiap unit kerja yang memuat rincian tabel masing-masing dokumen.",
        },
        {
          label: "Ringkasan Daftar Dokumen",
          extension: ".xlsx",
          purpose: "Pengecekan cepat daftar status & waktu pengiriman",
          contents:
            "Tabel Excel ringkas 1 lembar (ID Dokumen, Jenis, Judul, Periode, Unit, Pembuat Laporan, Waktu Kirim, Status, dan Kelengkapan).",
        },
      ],
      quickFixes: [
        {
          issue: 'Tombol "Unduh Rekap Master" nonaktif',
          fix: "Tabel Arsip Dokumen kosong untuk kombinasi filter saat ini. Ubah filter Tahun, Triwulan, Unit, atau Status ke pilihan Semua.",
        },
        {
          issue: "Eviden suatu unit belum muncul pada tab Arsip Eviden",
          fix: "Pastikan Laporan Triwulan unit tersebut sudah divalidasi menjadi Sudah Dilaporkan oleh Admin; dokumen berstatus Menunggu atau Revisi belum masuk ke Arsip Eviden.",
        },
      ],
    },
    {
      id: "admin-bab-6-kendala-umum",
      number: "Bab 6",
      menuRef: "Menu: Manajemen Akun & Integrasi API",
      title: "Manajemen Akun Pengguna, Log Audit, & Integrasi API BPTI",
      purpose:
        "Mengelola seluruh akun Unit, Pimpinan, dan Admin secara langsung di database (tambah, ubah, reset sandi, nonaktifkan, hapus), memantau Log Audit Aktivitas, serta mengatur API realtime untuk Manajemen Risiko dan BPTI.",
      steps: [
        'Buka menu "Manajemen Akun" di sidebar kiri untuk melihat seluruh akun terdaftar di server PostgreSQL.',
        'Untuk membuat akun baru (atau membuat ulang akun unit dengan kata sandi baru): klik "+ Tambah Akun Unit / Admin", gunakan pilihan "Isi cepat dari struktur unit ITPLN (opsional)" bila ingin membuat ulang unit baku, isi Username, Nama Resmi, Peran, Unit/Induk, dan Kata Sandi Awal (min. 6 karakter), lalu klik "Buat Akun".',
        'Untuk mengubah data unit atau mereset kata sandi pengguna yang lupa sandi: klik ikon ubah (pensil) pada baris akun, isi kolom "Reset Kata Sandi Baru", lalu klik "Simpan Perubahan".',
        'Untuk menonaktifkan sementara atau menghapus akun permanen: klik ikon kunci (Nonaktifkan) atau ikon tempat sampah (Hapus Akun). Akun yang dihapus tidak lagi dapat masuk ke sistem, sementara riwayat dokumen pelaporannya tetap aman.',
        'Buka tab "Log Audit Aktivitas" di dalam menu Manajemen Akun untuk menelusuri seluruh rekam jejak aksi (validasi, revisi, batal validasi, perubahan periode, hapus tahun/draf, hapus master SS, dan perubahan akun/sandi).',
        'Buka menu "Integrasi API" bila perlu mengelola kunci API, endpoint REST/SSE realtime, atau webhook HMAC untuk menarik data Sasaran Strategis dan Sasaran Kinerja ke aplikasi Manajemen Risiko / BPTI.',
      ],
      mandatoryTitle: "Aturan Keamanan Akun, Audit, & Integrasi Server",
      mandatoryRules: [
        "Admin tidak dapat menonaktifkan atau menghapus akunnya sendiri yang sedang aktif digunakan.",
        "Seluruh perubahan akun, kata sandi, validasi, penghapusan, dan pengaturan jadwal dicatat permanen di tabel Log Audit server.",
        "Pengaturan API untuk Manajemen Risiko hanya membuka 2 dataset (Sasaran Strategis dan Sasaran Kinerja) dan dilindungi kunci API serta tanda tangan HMAC.",
      ],
      quickFixes: [
        {
          issue: "Unit melaporkan gagal login setelah akun dihapus dan dibuat ulang",
          fix: "Pastikan status akun baru di Manajemen Akun adalah Aktif, username ditulis huruf kecil sesuai yang didaftarkan, dan unit menggunakan kata sandi baru yang telah ditetapkan Admin.",
        },
        {
          issue: "Tim BPTI membutuhkan panduan teknis integrasi API Manajemen Risiko",
          fix: 'Buka menu "Integrasi API", klik "Unduh Panduan Integrasi API BPTI (.md)", dan serahkan kunci API melalui kanal komunikasi terpisah yang aman.',
        },
      ],
    },
  ],
}

export function getSopSpec(role: SopRole): SopDocumentSpec {
  return role === "admin" ? SOP_ADMIN_DOC : SOP_STAFF_DOC
}

export function getAllowedWorkspaceSopRoles(
  sessionRole: SopRole | "pimpinan",
): SopRole[] {
  return [sessionRole === "admin" ? "admin" : "staff"]
}

export function filterSopChapters(
  chapters: SopChapter[],
  rawQuery: string,
): SopChapter[] {
  const query = rawQuery.trim().toLowerCase()
  if (!query) return chapters

  return chapters.filter((chapter) => {
    const haystacks: string[] = [
      chapter.number,
      chapter.menuRef,
      chapter.title,
      chapter.purpose,
      ...chapter.steps,
      chapter.mandatoryTitle,
      ...chapter.mandatoryRules,
      ...chapter.quickFixes.flatMap((item) => [item.issue, item.fix]),
      ...(chapter.statusTable?.flatMap((row) => [
        row.status,
        row.meaning,
        row.action,
      ]) ?? []),
      ...(chapter.exportTable?.flatMap((row) => [
        row.label,
        row.extension,
        row.purpose,
        row.contents,
      ]) ?? []),
    ]
    return haystacks.some((text) => text.toLowerCase().includes(query))
  })
}
