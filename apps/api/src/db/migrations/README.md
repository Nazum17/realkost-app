# Migrasi database

Skema awal **adalah** isi `FINALKOST.sql`, dipulihkan ke database lokal baru lewat `npm run db:setup -- --yes`.
Folder ini hanya berisi perubahan setelah itu, berurutan dan berversi.

## Aturan

1. Nama file: `NNNN_deskripsi.ts` (contoh `0001_id_sequences.ts`), berisi `up()` dan `down()`.
2. Setiap migrasi diajukan dulu dengan: script lengkap, pemeriksaan dampak pada data yang ada, dan rollback.
3. Baru dijalankan (`npm run db:migrate`) setelah disetujui pemilik produk.
4. Nama tabel/kolom asli tidak pernah diganti atau dihapus. Hanya menambah.

## Rencana (lihat docs/phase-1/LAPORAN-FASE-1.md §5)

| # | Isi | Dibutuhkan oleh |
|---|---|---|
| M01 | Sequence ID `varchar(10)` otomatis | Auth, booking |
| M02 | FK NOT NULL + CASCADE → RESTRICT pada data transaksi | Booking, pembayaran |
| M03 | `created_at` / `updated_at` / `deleted_at` | Semua CRUD |
| M04 | Akun: email unik lintas peran, admin, sesi, token | Auth |
| M05 | Listing: status moderasi, audit log, kamar, fasilitas umum, foto | Listing, moderasi |
| M06 | Booking (state machine, anti double-booking), pembayaran, notifikasi | Booking, pembayaran |
| M07 | Ulasan: syarat, balasan pemilik, laporan, moderasi | Ulasan |
| M08+ | Koordinat/peta, interaksi, data sensitif | Milestone berikutnya |

Status saat ini: **M01–M07 diterapkan ke realkost_dev (12-12-2026, masing-masing setelah backup)**. M01–M04 disetujui satu per satu; M05–M07 diterapkan dalam mode eksekusi otonom yang disetujui pemilik produk, dengan uji up/down dalam transaksi ROLLBACK lebih dulu. Dokumen: [docs/phase-2/MIGRASI-M01-M04.md](../../../../../docs/phase-2/MIGRASI-M01-M04.md), [docs/decisions/0003-listing-booking-pembayaran.md](../../../../../docs/decisions/0003-listing-booking-pembayaran.md).
detail kos) berjalan di atas skema asli tanpa perubahan.
