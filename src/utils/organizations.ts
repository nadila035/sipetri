import type { HistoryRecord, OrgTier } from "../types/index.ts"

export type OrgNode = {
  id: string
  username: string
  aliases?: string[]
  name: string
  officialCode: string
  tier: OrgTier
  tierLabel: "Pimpinan" | "Manajemen Atas" | "Unit Kerja"
  positionTitle: string
  parentId: string | null
  bidangId: string
}

// Official 3-tier ITPLN structure per Peraturan YPK PLN No. 002.P & 003.P / 2026
// and Nota Dinas 05 Juni 2026 (Lampiran I-III).
export const ORGANIZATION_NODES: OrgNode[] = [
  // Tingkat 1: Pimpinan (5 unit)
  {
    id: "Rektor",
    username: "rektor",
    name: "Rektor Institut Teknologi PLN",
    officialCode: "A0",
    tier: 1,
    tierLabel: "Pimpinan",
    positionTitle: "Rektor",
    parentId: null,
    bidangId: "Rektor",
  },
  {
    id: "WR I",
    username: "wr1",
    aliases: ["wr-i", "bidang akademik", "bidang-akademik"],
    name: "Wakil Rektor I Bidang Akademik",
    officialCode: "B0",
    tier: 1,
    tierLabel: "Pimpinan",
    positionTitle: "Wakil Rektor I",
    parentId: "Rektor",
    bidangId: "WR I",
  },
  {
    id: "WR II",
    username: "wr2",
    aliases: ["wr-ii", "bidang sumber daya", "bidang-sumber-daya"],
    name: "Wakil Rektor II Bidang Sumber Daya",
    officialCode: "C0",
    tier: 1,
    tierLabel: "Pimpinan",
    positionTitle: "Wakil Rektor II",
    parentId: "Rektor",
    bidangId: "WR II",
  },
  {
    id: "WR III",
    username: "wr3",
    aliases: ["wr-iii", "bidang kemahasiswaan", "bidang-kemahasiswaan"],
    name: "Wakil Rektor III Bidang Kemahasiswaan",
    officialCode: "D0",
    tier: 1,
    tierLabel: "Pimpinan",
    positionTitle: "Wakil Rektor III",
    parentId: "Rektor",
    bidangId: "WR III",
  },
  {
    id: "WR IV",
    username: "wr4",
    aliases: [
      "wr-iv",
      "bidang kerjasama",
      "bidang-kerjasama",
      "bidang pengembangan usaha strategis",
    ],
    name: "Wakil Rektor IV Bidang Kerjasama",
    officialCode: "E0",
    tier: 1,
    tierLabel: "Pimpinan",
    positionTitle: "Wakil Rektor IV",
    parentId: "Rektor",
    bidangId: "WR IV",
  },

  // Tingkat 2: Manajemen Atas di bawah Rektor (10 unit)
  {
    id: "Rektorat",
    username: "rektorat",
    name: "Rektorat",
    officialCode: "A01",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "SPI",
    username: "spi",
    name: "Satuan Pengawasan Internal",
    officialCode: "A02",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Kepala",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "PJM",
    username: "pjm",
    name: "Pusat Penjaminan Mutu",
    officialCode: "A03",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "PRP",
    username: "prp",
    name: "Pusat Perencanaan dan Pengembangan",
    officialCode: "A05",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "FKET",
    username: "fket",
    name: "Fakultas Ketenagalistrikan dan Energi Terbarukan",
    officialCode: "A06",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Dekan",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "FTBE",
    username: "ftbe",
    name: "Fakultas Teknologi dan Bisnis Energi",
    officialCode: "A07",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Dekan",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "FTIK",
    username: "ftik",
    name: "Fakultas Teknologi dan Infrastruktur Kewilayahan",
    officialCode: "A08",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Dekan",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "FTEN",
    username: "ften",
    name: "Fakultas Telematika Energi",
    officialCode: "A09",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Dekan",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "SPS",
    username: "sps",
    aliases: ["pascasarjana"],
    name: "Sekolah Pascasarjana",
    officialCode: "A10",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "Rektor",
    bidangId: "Rektor",
  },
  {
    id: "SVK",
    username: "svk",
    aliases: ["vokasi"],
    name: "Sekolah Vokasi",
    officialCode: "A11",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "Rektor",
    bidangId: "Rektor",
  },

  // Tingkat 2: Manajemen Atas di bawah WR I-IV (8 unit)
  {
    id: "LPPM",
    username: "lppm",
    name: "Lembaga Penelitian dan Pengabdian kepada Masyarakat",
    officialCode: "B08",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "WR I",
    bidangId: "WR I",
  },
  {
    id: "PKA",
    username: "pka",
    name: "Pusat Kerjasama Akademik",
    officialCode: "-",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "WR I",
    bidangId: "WR I",
  },
  {
    id: "Perpustakaan",
    username: "perpustakaan",
    name: "Perpustakaan",
    officialCode: "B04",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Kepala",
    parentId: "WR I",
    bidangId: "WR I",
  },
  {
    id: "PMA",
    username: "pma",
    name: "Pusat Manajemen Aset",
    officialCode: "-",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "WR II",
    bidangId: "WR II",
  },
  {
    id: "PPA",
    username: "ppa",
    name: "Pusat Pemasaran dan Admisi",
    officialCode: "-",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "WR III",
    bidangId: "WR III",
  },
  {
    id: "PPK",
    username: "ppk",
    name: "Pusat Pengembangan Karir Mahasiswa",
    officialCode: "-",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "WR III",
    bidangId: "WR III",
  },
  {
    id: "LEMTERA",
    username: "lemtera",
    name: "Lembaga Terapan",
    officialCode: "E03",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "WR IV",
    bidangId: "WR IV",
  },
  {
    id: "TCC",
    username: "tcc",
    name: "Pusat Pelatihan dan Konsultasi (Training and Consulting Center)",
    officialCode: "E05",
    tier: 2,
    tierLabel: "Manajemen Atas",
    positionTitle: "Direktur",
    parentId: "WR IV",
    bidangId: "WR IV",
  },

  // Tingkat 3: Unit Kerja - Bagian di bawah Rektorat (4)
  {
    id: "BAUM",
    username: "baum",
    name: "Bagian Administrasi dan Umum",
    officialCode: "A011",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "Rektorat",
    bidangId: "Rektor",
  },
  {
    id: "BHSE",
    username: "bhse",
    name: "Bagian Health, Safety, Security and Environment",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "Rektorat",
    bidangId: "Rektor",
  },
  {
    id: "BHMS",
    username: "bhms",
    name: "Bagian Hubungan Masyarakat dan Stakeholders",
    officialCode: "A012",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "Rektorat",
    bidangId: "Rektor",
  },
  {
    id: "BHM",
    username: "bhm",
    name: "Bagian Hukum dan Manajemen",
    officialCode: "A013",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "Rektorat",
    bidangId: "Rektor",
  },

  // Tingkat 3: Unit Kerja - Bagian di bawah PRP (3)
  {
    id: "BPSR",
    username: "bpsr",
    name: "Bagian Perencanaan Strategis dan Manajemen Risiko",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PRP",
    bidangId: "Rektor",
  },
  {
    id: "BPK",
    username: "bpk",
    name: "Bagian Pengendalian Kinerja",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PRP",
    bidangId: "Rektor",
  },
  {
    id: "BPI",
    username: "bpi",
    name: "Bagian Pengembangan Institusi",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PRP",
    bidangId: "Rektor",
  },

  // Tingkat 3: Unit Kerja di bawah WR I, LPPM, PKA (7)
  {
    id: "BAA",
    username: "baa",
    name: "Bagian Administrasi Akademik",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "WR I",
    bidangId: "WR I",
  },
  {
    id: "BPAK",
    username: "bpak",
    name: "Bagian Pengembangan Akademik",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "WR I",
    bidangId: "WR I",
  },
  {
    id: "BPP",
    username: "bpp",
    name: "Bagian Pengembangan Penelitian",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "LPPM",
    bidangId: "WR I",
  },
  {
    id: "BPM",
    username: "bpm",
    name: "Bagian Pengembangan PM, HKI, Inkubasi",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "LPPM",
    bidangId: "WR I",
  },
  {
    id: "BPUB",
    username: "bpub",
    name: "Bagian Pengembangan Publikasi dan Penerbitan",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "LPPM",
    bidangId: "WR I",
  },
  {
    id: "BKAN",
    username: "bkan",
    name: "Bagian Kerjasama Akademik Nasional",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PKA",
    bidangId: "WR I",
  },
  {
    id: "BKAI",
    username: "bkai",
    name: "Bagian Kerjasama Akademik Internasional",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PKA",
    bidangId: "WR I",
  },

  // Tingkat 3: Unit Kerja di bawah WR II dan PMA (7)
  {
    id: "BSDM",
    username: "bsdm",
    name: "Bagian Manajemen Sumber Daya Manusia",
    officialCode: "C03",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "WR II",
    bidangId: "WR II",
  },
  {
    id: "BANG",
    username: "bang",
    aliases: ["bag"],
    name: "Bagian Anggaran",
    officialCode: "C02",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "WR II",
    bidangId: "WR II",
  },
  {
    id: "BKU",
    username: "bku",
    name: "Bagian Keuangan",
    officialCode: "C01",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "WR II",
    bidangId: "WR II",
  },
  {
    id: "BAKT",
    username: "bakt",
    name: "Bagian Akuntansi",
    officialCode: "C04",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "WR II",
    bidangId: "WR II",
  },
  {
    id: "BPAA",
    username: "bpaa",
    name: "Bagian Perencanaan dan Administrasi Aset",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PMA",
    bidangId: "WR II",
  },
  {
    id: "BPTI",
    username: "bpti",
    name: "Bagian Pengembangan Teknologi Informasi",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PMA",
    bidangId: "WR II",
  },
  {
    id: "BPAS",
    username: "bpas",
    name: "Bagian Pengelolaan dan Pendayagunaan Aset",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PMA",
    bidangId: "WR II",
  },

  // Tingkat 3: Unit Kerja di bawah WR III, PPA, PPK (6)
  {
    id: "BKK",
    username: "bkk",
    name: "Bagian Kemahasiswaan dan Konseling",
    officialCode: "D01",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "WR III",
    bidangId: "WR III",
  },
  {
    id: "BSAR",
    username: "bsar",
    name: "Bagian Pemasaran",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PPA",
    bidangId: "WR III",
  },
  {
    id: "BPAD",
    username: "bpad",
    name: "Bagian Pelayanan Admisi",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PPA",
    bidangId: "WR III",
  },
  {
    id: "BKM",
    username: "bkm",
    name: "Bagian Pengembangan Kemitraan",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PPK",
    bidangId: "WR III",
  },
  {
    id: "BPIK",
    username: "bpik",
    name: "Bagian Pengelolaan Ikatan Kerja",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PPK",
    bidangId: "WR III",
  },
  {
    id: "BPKA",
    username: "bpka",
    name: "Bagian Pengembangan Karir dan Alumni",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "PPK",
    bidangId: "WR III",
  },

  // Tingkat 3: Unit Kerja di bawah WR IV, LEMTERA, TCC (6)
  {
    id: "BPKL",
    username: "bpkl",
    aliases: ["bpku"],
    name: "Bagian Pengembangan Kerjasama Kelembagaan",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "WR IV",
    bidangId: "WR IV",
  },
  {
    id: "BPTT",
    username: "bptt",
    name: "Bagian Pengembangan Kerjasama Teknologi Terapan",
    officialCode: "E031",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "LEMTERA",
    bidangId: "WR IV",
  },
  {
    id: "BOPT",
    username: "bopt",
    name: "Bagian Operasi Teknologi Terapan",
    officialCode: "E032",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "LEMTERA",
    bidangId: "WR IV",
  },
  {
    id: "BPTC",
    username: "bptc",
    name: "Bagian Perencanaan dan Pemasaran Training and Consulting",
    officialCode: "E051",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "TCC",
    bidangId: "WR IV",
  },
  {
    id: "BOTC",
    username: "botc",
    name: "Bagian Operasi Training and Consulting",
    officialCode: "E052",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer Bagian",
    parentId: "TCC",
    bidangId: "WR IV",
  },
  {
    id: "LDC",
    username: "ldc",
    name: "Language Development Center",
    officialCode: "E053",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Manajer",
    parentId: "TCC",
    bidangId: "WR IV",
  },

  // Tingkat 3: Program Studi di bawah Fakultas & Sekolah (19)
  {
    id: "PRODI S1-TE",
    username: "s1-te",
    aliases: ["prodi-s1-te", "prodi s1-te"],
    name: "Program Studi Sarjana Teknik Elektro",
    officialCode: "A062",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FKET",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-TTL",
    username: "s1-ttl",
    aliases: ["prodi-s1-ttl", "prodi s1-ttl"],
    name: "Program Studi Sarjana Teknik Tenaga Listrik",
    officialCode: "A064",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FKET",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-TSE",
    username: "s1-tse",
    aliases: ["prodi-s1-tse", "prodi s1-tse"],
    name: "Program Studi Sarjana Teknik Sistem Energi",
    officialCode: "A065",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FKET",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-TM",
    username: "s1-tm",
    aliases: ["prodi-s1-tm", "prodi s1-tm"],
    name: "Program Studi Sarjana Teknik Mesin",
    officialCode: "A071",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTBE",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-TIN",
    username: "s1-tin",
    aliases: ["prodi-s1-tin", "prodi s1-tin"],
    name: "Program Studi Sarjana Teknik Industri",
    officialCode: "A074",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTBE",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-KWU",
    username: "s1-kwu",
    aliases: ["prodi-s1-kwu", "prodi s1-kwu"],
    name: "Program Studi Sarjana Kewirausahaan",
    officialCode: "A073",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTBE",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-TS",
    username: "s1-ts",
    aliases: ["prodi-s1-ts", "prodi s1-ts"],
    name: "Program Studi Sarjana Teknik Sipil",
    officialCode: "A081",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTIK",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-TG",
    username: "s1-tg",
    aliases: ["prodi-s1-tg", "prodi s1-tg"],
    name: "Program Studi Sarjana Teknik Geografi",
    officialCode: "A082",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTIK",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-TL",
    username: "s1-tl",
    aliases: ["prodi-s1-tl", "prodi s1-tl"],
    name: "Program Studi Sarjana Teknik Lingkungan",
    officialCode: "A083",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTIK",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-TI",
    username: "s1-ti",
    aliases: ["prodi-s1-ti", "prodi s1-ti"],
    name: "Program Studi Sarjana Teknik Informatika",
    officialCode: "A091",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTEN",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-SI",
    username: "s1-si",
    aliases: ["prodi-s1-si", "prodi s1-si"],
    name: "Program Studi Sarjana Sistem Informasi",
    officialCode: "A092",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTEN",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S1-SD",
    username: "s1-sd",
    aliases: ["prodi-s1-sd", "prodi s1-sd"],
    name: "Program Studi Sarjana Sains Data",
    officialCode: "A094",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "FTEN",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S2-TE",
    username: "s2-te",
    aliases: ["prodi-s2-te", "prodi s2-te"],
    name: "Program Studi Magister Teknik Elektro",
    officialCode: "A101",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "SPS",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S2-ILKOM",
    username: "s2-ilkom",
    aliases: ["prodi-s2-ilkom", "prodi s2-ilkom"],
    name: "Program Studi Magister Ilmu Komputer",
    officialCode: "A102",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "SPS",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S2-TS",
    username: "s2-ts",
    aliases: ["prodi-s2-ts", "prodi s2-ts"],
    name: "Program Studi Magister Teknik Sipil",
    officialCode: "A103",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "SPS",
    bidangId: "Rektor",
  },
  {
    id: "PRODI S2-TM",
    username: "s2-tm",
    aliases: ["prodi-s2-tm", "prodi s2-tm"],
    name: "Program Studi Magister Teknik Mesin",
    officialCode: "A104",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "SPS",
    bidangId: "Rektor",
  },
  {
    id: "PSPPI",
    username: "psppi",
    name: "Program Profesi Insinyur",
    officialCode: "A015",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "SPS",
    bidangId: "Rektor",
  },
  {
    id: "PRODI D3-TL",
    username: "d3-tl",
    aliases: ["prodi-d3-tl", "prodi d3-tl"],
    name: "Program Studi Diploma Teknologi Listrik",
    officialCode: "A111",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "SVK",
    bidangId: "Rektor",
  },
  {
    id: "PRODI D3-TM",
    username: "d3-tm",
    aliases: ["prodi-d3-tm", "prodi d3-tm"],
    name: "Program Studi Diploma Teknik Mesin",
    officialCode: "A112",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Program Studi",
    parentId: "SVK",
    bidangId: "Rektor",
  },

  // Tingkat 3: Laboratorium di bawah Fakultas & Sekolah Vokasi (5)
  {
    id: "LAB FKET",
    username: "lab-fket",
    aliases: ["laboratorium-fket", "laboratorium fket", "laboraturium fket"],
    name: "Laboratorium FKET",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Laboratorium",
    parentId: "FKET",
    bidangId: "Rektor",
  },
  {
    id: "LAB FTBE",
    username: "lab-ftbe",
    aliases: ["laboratorium-ftbe", "laboratorium ftbe", "laboraturium ftbe"],
    name: "Laboratorium FTBE",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Laboratorium",
    parentId: "FTBE",
    bidangId: "Rektor",
  },
  {
    id: "LAB FTIK",
    username: "lab-ftik",
    aliases: ["laboratorium-ftik", "laboratorium ftik", "laboraturium ftik"],
    name: "Laboratorium FTIK",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Laboratorium",
    parentId: "FTIK",
    bidangId: "Rektor",
  },
  {
    id: "LAB FTEN",
    username: "lab-ften",
    aliases: ["laboratorium-ften", "laboratorium ften", "laboraturium ften"],
    name: "Laboratorium FTEN",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Laboratorium",
    parentId: "FTEN",
    bidangId: "Rektor",
  },
  {
    id: "LAB SVK",
    username: "lab-svk",
    aliases: [
      "lab-vokasi",
      "laboratorium-svk",
      "laboratorium svk",
      "laboratorium-vokasi",
      "laboratorium sekolah vokasi",
      "laboraturium sekolah vokasi",
    ],
    name: "Laboratorium Sekolah Vokasi",
    officialCode: "-",
    tier: 3,
    tierLabel: "Unit Kerja",
    positionTitle: "Kepala Laboratorium",
    parentId: "SVK",
    bidangId: "Rektor",
  },
]

const BASE_ORGANIZATION_NODES: readonly OrgNode[] = ORGANIZATION_NODES.map(
  (node) => ({ ...node, ...(node.aliases ? { aliases: [...node.aliases] } : {}) }),
)

const NODE_BY_ID = new Map<string, OrgNode>()
const NODE_BY_LOOKUP = new Map<string, OrgNode>()
const CHILDREN_BY_PARENT = new Map<string, OrgNode[]>()

function rebuildOrganizationIndexes() {
  NODE_BY_ID.clear()
  NODE_BY_LOOKUP.clear()
  CHILDREN_BY_PARENT.clear()
  for (const node of ORGANIZATION_NODES) {
    NODE_BY_ID.set(node.id, node)
    NODE_BY_LOOKUP.set(node.id.toLowerCase(), node)
    if (node.username) {
      NODE_BY_LOOKUP.set(node.username.toLowerCase(), node)
    }
    for (const alias of node.aliases ?? []) {
      NODE_BY_LOOKUP.set(alias.toLowerCase(), node)
    }
    if (node.parentId) {
      const list = CHILDREN_BY_PARENT.get(node.parentId) ?? []
      list.push(node)
      CHILDREN_BY_PARENT.set(node.parentId, list)
    }
  }
}

rebuildOrganizationIndexes()

export function getOrganizationNode(idOrAlias?: string | null): OrgNode | undefined {
  if (!idOrAlias) return undefined
  return NODE_BY_LOOKUP.get(idOrAlias.trim().toLowerCase())
}

export function getDirectChildUnitIds(unitId: string): string[] {
  const node = getOrganizationNode(unitId)
  if (!node) return []
  return (CHILDREN_BY_PARENT.get(node.id) ?? []).map((child) => child.id)
}

export function getDescendantUnitIds(unitId: string): string[] {
  const root = getOrganizationNode(unitId)
  if (!root) return []
  const result: string[] = []
  const visited = new Set<string>([root.id])
  const queue: string[] = [root.id]

  while (queue.length > 0) {
    const currentId = queue.shift()!
    for (const child of CHILDREN_BY_PARENT.get(currentId) ?? []) {
      if (visited.has(child.id)) continue
      visited.add(child.id)
      result.push(child.id)
      queue.push(child.id)
    }
  }
  return result
}

export function getHierarchyPath(unitId: string): string[] {
  const node = getOrganizationNode(unitId)
  if (!node) return []
  const path: string[] = []
  let current: OrgNode | undefined = node
  const seen = new Set<string>()
  while (current && !seen.has(current.id)) {
    seen.add(current.id)
    path.unshift(current.id)
    current = current.parentId ? NODE_BY_ID.get(current.parentId) : undefined
  }
  return path
}

/**
 * Menandakan apakah unit memiliki unit bawahan langsung (layak menjadi induk
 * koordinasi di dropdown pemetaan akun dan filter "Semua Subunit").
 */
export function hasSubordinateUnits(unitId: string): boolean {
  return getDirectChildUnitIds(unitId).length > 0
}

/**
 * Peran pimpinan ditentukan berdasarkan tingkat struktur (Tier 1 dan Tier 2 = pimpinan,
 * mencakup Rektor, WR I-IV, dan 18 kepala unit induk termasuk SPI, PJM, dan Perpustakaan).
 */
export function isLeaderUnit(unitId: string): boolean {
  const node = getOrganizationNode(unitId)
  return Boolean(node && node.tier <= 2)
}

export const unitOptions: Record<string, string[]> = Object.fromEntries(
  ORGANIZATION_NODES.filter(
    (node) =>
      node.tier <= 2 &&
      (node.id !== "Rektor" || getDirectChildUnitIds(node.id).length > 0),
  ).map((node) => [
    node.id,
    getDirectChildUnitIds(node.id),
  ]),
)

export type OrgBidangGroup = {
  bidangId: string
  label: string
  units: OrgNode[]
}

const BIDANG_GROUP_META: Array<{ bidangId: string; label: string }> = [
  { bidangId: "Rektor", label: "Rektor, Fakultas, Sekolah & Organ Langsung" },
  { bidangId: "WR I", label: "WR I · Bidang Akademik" },
  { bidangId: "WR II", label: "WR II · Bidang Sumber Daya" },
  { bidangId: "WR III", label: "WR III · Bidang Kemahasiswaan" },
  { bidangId: "WR IV", label: "WR IV · Bidang Kerjasama" },
]

export type DynamicOrgAccountInput = {
  username: string
  displayName: string
  role: "staff" | "pimpinan" | "admin"
  parentUnit?: string
  subUnit?: string
  unitCode?: string
  tier?: OrgTier
  tierLabel?: string
  positionTitle?: string
  active?: boolean
}

export function getBidangSelectGroups(): OrgBidangGroup[] {
  return BIDANG_GROUP_META.map(({ bidangId, label }) => {
    const root = NODE_BY_ID.get(bidangId)
    const ordered: OrgNode[] = []
    const visited = new Set<string>()

    const visit = (node: OrgNode) => {
      if (visited.has(node.id)) return
      if (node.bidangId !== bidangId) return
      visited.add(node.id)
      ordered.push(node)
      for (const child of CHILDREN_BY_PARENT.get(node.id) ?? []) {
        if (child.bidangId === bidangId) {
          visit(child)
        }
      }
    }

    if (root) visit(root)
    return { bidangId, label, units: ordered }
  })
}

export type UniqueUnitFilterGroup = {
  label: string
  options: Array<{ value: string; label: string; isLeader: boolean; tier: OrgTier }>
}

/**
 * Daftar unit untuk dropdown filter Admin/Monitoring tanpa duplikat
 * (menghilangkan duplikasi SPI, PJM, Perpustakaan, WR, dan Fakultas).
 */
export function getUniqueUnitFilterGroups(): UniqueUnitFilterGroup[] {
  const seen = new Set<string>()
  return getBidangSelectGroups()
    .map((group) => {
      const options: UniqueUnitFilterGroup["options"] = []
      for (const node of group.units) {
        const key = node.id.toLowerCase()
        if (seen.has(key)) continue
        seen.add(key)
        const leader = isLeaderUnit(node.id)
        const hasChildren = hasSubordinateUnits(node.id)
        const indent = node.tier === 3 ? "  " : node.tier === 2 ? " " : ""
        options.push({
          value: node.id,
          label: `${indent}${node.id}${hasChildren ? " (Semua Subunit)" : ""}`,
          isLeader: leader,
          tier: node.tier,
        })
      }
      return { label: group.label, options }
    })
    .filter((group) => group.options.length > 0)
}

/**
 * Daftar induk unit / atasan yang valid untuk pemetaan akun baru (hanya unit yang
 * benar-benar memiliki bawahan, mengecualikan leaf Tier 2 seperti SPI/PJM/Perpustakaan).
 */
export function getValidParentUnitOptions(): OrgNode[] {
  return ORGANIZATION_NODES.filter((node) => hasSubordinateUnits(node.id))
}

export type MonitoredUnitSelectOption = {
  value: string
  label: string
}

export type MonitoredUnitSelectGroup = {
  label: string
  filterValue: string
  options: MonitoredUnitSelectOption[]
}

export function matchesScopedUnitFilter(
  unitCode: string,
  filterValue: string,
  parentFallback?: string,
): boolean {
  if (!filterValue || filterValue === "Semua") return true
  const canonicalEntry = (getOrganizationNode(unitCode)?.id ?? unitCode).trim()
  const canonicalLower = canonicalEntry.toLowerCase()

  if (filterValue.startsWith("unit:")) {
    const targetId = filterValue.slice(5)
    const canonicalTarget = (
      getOrganizationNode(targetId)?.id ?? targetId
    ).trim()
    return canonicalLower === canonicalTarget.toLowerCase()
  }

  if (filterValue.startsWith("scope:")) {
    const scopeId = filterValue.slice(6)
    const canonicalScope = (
      getOrganizationNode(scopeId)?.id ?? scopeId
    ).trim()
    const descendants = new Set(
      [canonicalScope, ...getDescendantUnitIds(canonicalScope)].map((id) =>
        id.toLowerCase(),
      ),
    )
    if (descendants.has(canonicalLower)) return true
    if (parentFallback) {
      const canonicalParent = (
        getOrganizationNode(parentFallback)?.id ?? parentFallback
      )
        .trim()
        .toLowerCase()
      return descendants.has(canonicalParent)
    }
    return false
  }

  if (filterValue.startsWith("direct:")) {
    const ownerId = filterValue.slice(7)
    const canonicalOwner = (
      getOrganizationNode(ownerId)?.id ?? ownerId
    ).trim()
    const node = getOrganizationNode(canonicalEntry)
    if (node) {
      return (
        node.parentId === canonicalOwner &&
        getDirectChildUnitIds(canonicalEntry).length === 0
      )
    }
    return (
      Boolean(parentFallback) &&
      (getOrganizationNode(parentFallback!)?.id ?? parentFallback!).trim() ===
        canonicalOwner
    )
  }

  const canonicalFilter = (
    getOrganizationNode(filterValue)?.id ?? filterValue
  ).trim()
  if (canonicalLower === canonicalFilter.toLowerCase()) return true
  if (parentFallback === filterValue || unitCode === filterValue) return true
  const filterDescendants = getDescendantUnitIds(canonicalFilter)
  if (filterDescendants.some((d) => d.toLowerCase() === canonicalLower)) {
    return true
  }
  if (parentFallback) {
    const canonicalParent = (
      getOrganizationNode(parentFallback)?.id ?? parentFallback
    ).trim()
    if (
      canonicalParent.toLowerCase() === canonicalFilter.toLowerCase() ||
      filterDescendants.some(
        (d) => d.toLowerCase() === canonicalParent.toLowerCase(),
      )
    ) {
      return true
    }
  }
  return false
}

export function getGroupedMonitoredUnitOptions(
  ownerSubUnit: string,
  monitoredSubUnits: string[],
): MonitoredUnitSelectGroup[] {
  const canonicalOwner = getOrganizationNode(ownerSubUnit)?.id ?? ownerSubUnit
  const monitoredSet = new Set(
    monitoredSubUnits.map((id) => getOrganizationNode(id)?.id ?? id),
  )
  if (monitoredSet.size === 0) return []

  const hasSubGroup = ORGANIZATION_NODES.some(
    (node) =>
      monitoredSet.has(node.id) &&
      getDirectChildUnitIds(node.id).some((childId) => monitoredSet.has(childId)),
  )

  if (!hasSubGroup) {
    return [
      {
        label: canonicalOwner,
        filterValue: `scope:${canonicalOwner}`,
        options: ORGANIZATION_NODES.filter((node) => monitoredSet.has(node.id)).map(
          (node) => ({
            value: `unit:${node.id}`,
            label: node.id,
          }),
        ),
      },
    ]
  }

  const groups: MonitoredUnitSelectGroup[] = []

  const directLeaves = (CHILDREN_BY_PARENT.get(canonicalOwner) ?? []).filter(
    (child) =>
      monitoredSet.has(child.id) &&
      !getDirectChildUnitIds(child.id).some((grandChild) =>
        monitoredSet.has(grandChild),
      ),
  )
  if (directLeaves.length > 0) {
    groups.push({
      label: `Langsung di bawah ${canonicalOwner}`,
      filterValue: `direct:${canonicalOwner}`,
      options: directLeaves.map((child) => ({
        value: `unit:${child.id}`,
        label: child.id,
      })),
    })
  }

  for (const node of ORGANIZATION_NODES) {
    if (!monitoredSet.has(node.id)) continue
    const childNodes = (CHILDREN_BY_PARENT.get(node.id) ?? []).filter((child) =>
      monitoredSet.has(child.id),
    )
    if (childNodes.length === 0) continue

    const subGroupDirectLeaves = childNodes.filter(
      (child) =>
        !getDirectChildUnitIds(child.id).some((grandChild) =>
          monitoredSet.has(grandChild),
        ),
    )
    const options: MonitoredUnitSelectOption[] = [
      {
        value: `scope:${node.id}`,
        label: `${node.id} (Semua Subunit)`,
      },
      {
        value: `unit:${node.id}`,
        label: `${node.id} (Induk)`,
      },
      ...subGroupDirectLeaves.map((child) => ({
        value: `unit:${child.id}`,
        label: child.id,
      })),
    ]
    groups.push({
      label: node.id,
      filterValue: `scope:${node.id}`,
      options,
    })
  }

  const emittedIds = new Set<string>(
    groups.flatMap((g) =>
      g.options
        .filter((o) => o.value.startsWith("unit:"))
        .map((o) => o.value.slice(5).toLowerCase()),
    ),
  )
  const extraUnlisted = Array.from(monitoredSet).filter(
    (id) => !emittedIds.has(id.toLowerCase()),
  )
  if (extraUnlisted.length > 0) {
    groups.push({
      label: `Unit Tambahan (${canonicalOwner})`,
      filterValue: `scope:${canonicalOwner}`,
      options: extraUnlisted.map((id) => ({
        value: `unit:${id}`,
        label: id,
      })),
    })
  }

  return groups
}

export type ReportingUnitEntry = {
  parentUnit: string
  subUnit: string
  tier: OrgTier
  tierLabel: OrgNode["tierLabel"]
  name: string
  officialCode: string
  bidangId: string
  isLeader: boolean
}

export const reportingUnits: ReportingUnitEntry[] = ORGANIZATION_NODES.map(
  (node) => ({
    parentUnit: node.parentId ?? node.id,
    subUnit: node.id,
    tier: node.tier,
    tierLabel: node.tierLabel,
    name: node.name,
    officialCode: node.officialCode,
    bidangId: node.bidangId,
    isLeader: isLeaderUnit(node.id),
  }),
)

const REPORTING_BY_SUBUNIT = new Map<string, ReportingUnitEntry>(
  reportingUnits.map((entry) => [entry.subUnit, entry]),
)

function rebuildDerivedOrgCollections() {
  const nextReporting: ReportingUnitEntry[] = ORGANIZATION_NODES.map(
    (node) => ({
      parentUnit: node.parentId ?? node.id,
      subUnit: node.id,
      tier: node.tier,
      tierLabel: node.tierLabel,
      name: node.name,
      officialCode: node.officialCode,
      bidangId: node.bidangId,
      isLeader: isLeaderUnit(node.id),
    }),
  )
  reportingUnits.splice(0, reportingUnits.length, ...nextReporting)
  REPORTING_BY_SUBUNIT.clear()
  for (const entry of reportingUnits) {
    REPORTING_BY_SUBUNIT.set(entry.subUnit, entry)
  }
  const existingKeys = Object.keys(unitOptions)
  for (const k of existingKeys) {
    delete unitOptions[k]
  }
  for (const node of ORGANIZATION_NODES) {
    if (
      node.tier <= 2 &&
      (node.id !== "Rektor" || getDirectChildUnitIds(node.id).length > 0)
    ) {
      unitOptions[node.id] = getDirectChildUnitIds(node.id)
    }
  }
}

/**
 * Menyinkronkan akun unit/pimpinan tambahan dari database server ke graf organisasi
 * secara idempoten agar Dashboard, Monitoring, Pantauan Pimpinan/Rektor, Riwayat,
 * dan Reminder otomatis mencakup akun baru yang sudah dipetakan ke induknya.
 */
export function syncDynamicOrganizationNodes(
  accounts: DynamicOrgAccountInput[],
): number {
  const nextNodes: OrgNode[] = BASE_ORGANIZATION_NODES.map((node) => ({
    ...node,
    ...(node.aliases ? { aliases: [...node.aliases] } : {}),
  }))
  const knownLower = new Set<string>(nextNodes.map((n) => n.id.toLowerCase()))
  const nodeMap = new Map<string, OrgNode>(
    nextNodes.map((n) => [n.id.toLowerCase(), n]),
  )
  for (const n of nextNodes) {
    for (const alias of n.aliases ?? []) {
      nodeMap.set(alias.toLowerCase(), n)
    }
  }

  let added = 0
  const pending = accounts.filter(
    (acc) => acc.role !== "admin" && acc.active !== false && Boolean(acc.subUnit?.trim()),
  )
  // Two passes allow a custom unit nested beneath another custom unit
  for (let pass = 0; pass < 2; pass += 1) {
    for (const acc of pending) {
      const sub = (acc.subUnit ?? "").trim()
      if (!sub || knownLower.has(sub.toLowerCase())) continue
      const existingAlias = nodeMap.get(sub.toLowerCase())
      if (existingAlias) {
        knownLower.add(sub.toLowerCase())
        continue
      }
      const rawParent = (acc.parentUnit ?? "").trim()
      const parentNode = rawParent ? nodeMap.get(rawParent.toLowerCase()) : undefined
      if (!parentNode && pass === 0) continue
      const resolvedParentId = parentNode?.id ?? (rawParent || "Rektor")
      const resolvedBidangId = parentNode?.bidangId ?? "Rektor"
      const tier: OrgTier =
        acc.tier ??
        (acc.role === "pimpinan" ? 2 : parentNode ? (Math.min(3, parentNode.tier + 1) as OrgTier) : 3)
      const created: OrgNode = {
        id: sub,
        username: acc.username.trim().toLowerCase(),
        name: acc.displayName.trim() || sub,
        officialCode: (acc.unitCode ?? "").trim() || "-",
        tier,
        tierLabel:
          tier === 1 ? "Pimpinan" : tier === 2 ? "Manajemen Atas" : "Unit Kerja",
        positionTitle:
          acc.positionTitle?.trim() ||
          (acc.role === "pimpinan" ? "Pimpinan" : "Kepala"),
        parentId: resolvedParentId,
        bidangId: resolvedBidangId,
      }
      nextNodes.push(created)
      knownLower.add(sub.toLowerCase())
      nodeMap.set(sub.toLowerCase(), created)
      added += 1
    }
  }

  ORGANIZATION_NODES.splice(0, ORGANIZATION_NODES.length, ...nextNodes)
  rebuildOrganizationIndexes()
  rebuildDerivedOrgCollections()
  return added
}

export function resolveOrganization(
  record: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit">,
): ReportingUnitEntry | undefined {
  if (record.parentUnit || record.subUnit) {
    const subNode = getOrganizationNode(record.subUnit || record.unit)
    if (!subNode) return undefined
    const baseEntry = REPORTING_BY_SUBUNIT.get(subNode.id)
    if (!baseEntry) return undefined
    if (record.parentUnit) {
      const parentNode = getOrganizationNode(record.parentUnit)
      if (!parentNode) return undefined
      const ancestors = getHierarchyPath(subNode.id)
      const isDirectOrSame =
        parentNode.id === subNode.id ||
        parentNode.id === subNode.parentId ||
        ancestors.includes(parentNode.id)
      if (!isDirectOrSame) return undefined
      if (parentNode.id === subNode.id) {
        return { ...baseEntry, parentUnit: subNode.id }
      }
    }
    return baseEntry
  }

  const node = getOrganizationNode(record.unit)
  return node ? REPORTING_BY_SUBUNIT.get(node.id) : undefined
}

export function resolveInitialUnit(
  record?: Pick<HistoryRecord, "unit" | "parentUnit" | "subUnit">,
): { unit: string; subUnit: string } {
  if (!record) return { unit: "", subUnit: "" }
  const resolved = resolveOrganization(record)
  if (!resolved) return { unit: "", subUnit: "" }
  return {
    unit: resolved.parentUnit,
    subUnit: resolved.subUnit,
  }
}

export function matchesOrganization(record: HistoryRecord, selection: string) {
  if (!selection) return true
  const organization = resolveOrganization(record)
  const selectedNode = getOrganizationNode(selection)
  if (!organization || !selectedNode) {
    if (record.unit === selection || record.subUnit === selection) return true
    if (selectedNode && record.parentUnit) {
      const parentNode = getOrganizationNode(record.parentUnit)
      if (parentNode) {
        if (parentNode.id === selectedNode.id) return true
        return getDescendantUnitIds(selectedNode.id).includes(parentNode.id)
      }
      return record.parentUnit.trim().toLowerCase() === selectedNode.id.toLowerCase()
    }
    return false
  }
  if (organization.subUnit === selectedNode.id) return true
  const descendants = getDescendantUnitIds(selectedNode.id)
  return descendants.includes(organization.subUnit)
}

const monthNumbers: Record<string, number> = {
  januari: 0,
  februari: 1,
  maret: 2,
  april: 3,
  mei: 4,
  may: 4,
  juni: 5,
  june: 5,
  juli: 6,
  july: 6,
  agustus: 7,
  august: 7,
  september: 8,
  oktober: 9,
  october: 9,
  november: 10,
  desember: 11,
  december: 11,
  january: 0,
  february: 1,
  march: 2,
  jan: 0,
  feb: 1,
  mar: 2,
  apr: 3,
  jun: 5,
  jul: 6,
  agu: 7,
  agt: 7,
  aug: 7,
  sep: 8,
  sept: 8,
  okt: 9,
  oct: 9,
  nov: 10,
  des: 11,
  dec: 11,
}

function resolveJakartaTzOffsetHours(raw: string): number {
  const upper = raw.toUpperCase()
  if (/\bWIT\b/.test(upper)) return 9
  if (/\bWITA\b/.test(upper)) return 8
  return 7
}

export function parseSentAtTimestamp(value: string): number {
  const trimmed = (value ?? "").trim()
  if (!trimmed) return 0
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const parsed = Date.parse(trimmed)
    return Number.isFinite(parsed) ? parsed : 0
  }
  const offsetMs = resolveJakartaTzOffsetHours(trimmed) * 3600_000
  const noWeekday = trimmed.replace(
    /^(?:senin|selasa|rabu|kamis|jum['’]?at|jum|sabtu|minggu|mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+/i,
    "",
  )
  const isoSpace = noWeekday.match(
    /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:[,\s·]+(?:pukul\s+)?(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?)?/,
  )
  if (isoSpace) {
    const y = +isoSpace[1]
    const m = +isoSpace[2]
    const d = +isoSpace[3]
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return (
        Date.UTC(y, m - 1, d, +(isoSpace[4] || 0), +(isoSpace[5] || 0), +(isoSpace[6] || 0)) -
        offsetMs
      )
    }
    return 0
  }
  const numeric = noWeekday.match(
    /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})(?:[,\s·]*(?:pukul\s+)?(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?\s*(AM|PM)?)?/i,
  )
  if (numeric) {
    let day = +numeric[1]
    let month = +numeric[2]
    const rawYear = +numeric[3]
    const year = numeric[3].length === 2 ? (rawYear >= 70 ? 1900 + rawYear : 2000 + rawYear) : rawYear
    const ampm = numeric[7]?.toUpperCase()
    // Swap DD/MM <-> MM/DD only when month > 12 (unambiguous US format like 12/18/2026);
    // never swap when day > 12 (keeps Indonesian 18/12/2026, 11.36.25 PM valid!).
    if (month > 12 && day <= 12) {
      const tmp = day
      day = month
      month = tmp
    }
    if (month < 1 || month > 12 || day < 1 || day > 31) return 0
    let hour = +(numeric[4] || 0)
    if (ampm === "PM" && hour < 12) hour += 12
    if (ampm === "AM" && hour === 12) hour = 0
    return (
      Date.UTC(year, month - 1, day, hour, +(numeric[5] || 0), +(numeric[6] || 0)) -
      offsetMs
    )
  }
  const named = noWeekday.match(
    /^(\d{1,2})\s+([A-Za-z]+)\.?\s+(\d{4})(?:[,\s·]*(?:pukul\s+)?(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?\s*(AM|PM)?)?/i,
  )
  if (named) {
    const month = monthNumbers[named[2].toLowerCase()]
    const day = +named[1]
    if (month !== undefined && day >= 1 && day <= 31) {
      let hour = +(named[4] || 0)
      const ampm = named[7]?.toUpperCase()
      if (ampm === "PM" && hour < 12) hour += 12
      if (ampm === "AM" && hour === 12) hour = 0
      return (
        Date.UTC(+named[3], month, day, hour, +(named[5] || 0), +(named[6] || 0)) -
        offsetMs
      )
    }
  }
  const mdyNamed = noWeekday.match(
    /^([A-Za-z]+)\.?\s+(\d{1,2}),?\s+(\d{4})(?:[,\s·]*(?:pukul\s+)?(\d{1,2})[.:](\d{2})(?:[.:](\d{2}))?\s*(AM|PM)?)?/i,
  )
  if (mdyNamed) {
    const month = monthNumbers[mdyNamed[1].toLowerCase()]
    const day = +mdyNamed[2]
    if (month !== undefined && day >= 1 && day <= 31) {
      let hour = +(mdyNamed[4] || 0)
      const ampm = mdyNamed[7]?.toUpperCase()
      if (ampm === "PM" && hour < 12) hour += 12
      if (ampm === "AM" && hour === 12) hour = 0
      return (
        Date.UTC(+mdyNamed[3], month, day, hour, +(mdyNamed[5] || 0), +(mdyNamed[6] || 0)) -
        offsetMs
      )
    }
  }
  return 0
}

export function reportingCoverage(
  records: HistoryRecord[],
  year: string,
  quarter: string,
  selection = "",
) {
  let expected: ReportingUnitEntry[]
  if (!selection) {
    expected = reportingUnits
  } else {
    const selectedNode = getOrganizationNode(selection)
    if (!selectedNode) {
      expected = []
    } else {
      const scoped = new Set<string>([
        selectedNode.id,
        ...getDescendantUnitIds(selectedNode.id),
      ])
      expected = reportingUnits.filter((u) => scoped.has(u.subUnit))
    }
  }

  const periodRecords = records.filter(
    (record) =>
      record.type === "Laporan Triwulan" &&
      !record.unsubmittedClosed &&
      record.period === `Triwulan ${quarter} · ${year}` &&
      record.status !== "Draf",
  )
  const latest = new Map<string, HistoryRecord>()
  // Equal or unparseable timestamps retain the newest-first storage order.
  for (const record of periodRecords) {
    const organization = resolveOrganization(record)
    if (!organization) continue
    const previous = latest.get(organization.subUnit)
    if (
      !previous ||
      parseSentAtTimestamp(record.sentAt) > parseSentAtTimestamp(previous.sentAt)
    ) {
      latest.set(organization.subUnit, record)
    }
  }
  const rows = expected.map((unit) => ({
    ...unit,
    record: latest.get(unit.subUnit),
  }))
  const submitted = rows.filter((row) => row.record).length
  return {
    rows,
    expected: rows.length,
    submitted,
    missing: rows.length - submitted,
    approved: rows.filter((row) => row.record?.status === "Disetujui").length,
    percent: rows.length ? (submitted / rows.length) * 100 : 0,
    unmapped: periodRecords.filter((record) => !resolveOrganization(record))
      .length,
  }
}
