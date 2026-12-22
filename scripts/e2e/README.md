# E2E browser (mobile, tablet, desktop)

Menguji perjalanan tamu, pemilik, moderator, penyewa, ulasan (tulis → balas → laporkan → disembunyikan), dan Super Admin (tangguhkan/aktifkan, undang admin) lewat UI sungguhan (Chrome headless via DevTools Protocol, tanpa dependensi tambahan). API selalu diarahkan ke database uji **`realkost_test`**, tidak pernah `realkost_dev`.

```bash
npm run test:prepare -w apps/api          # siapkan realkost_test (jangan saat API E2E sedang berjalan)
npm run build -w apps/web
node scripts/e2e/e2e-api.mjs              # terminal 1: API di :4000 (PAYMENT_MODE=demo, unggahan ke var/e2e-uploads)
cd apps/web && npx vite preview --port 5173 --strictPort   # terminal 2: build produksi, /api diproxy ke :4000
node scripts/e2e/e2e-full.mjs /tmp/e2e-out                 # terminal 3: hasil + screenshot (default 390×844)
E2E_WIDTH=820 E2E_HEIGHT=1180 node scripts/e2e/e2e-full.mjs /tmp/e2e-820    # tablet
E2E_WIDTH=1440 E2E_HEIGHT=900 node scripts/e2e/e2e-full.mjs /tmp/e2e-1440   # desktop
```

Alur ulasan menyisipkan satu booking historis berstatus `Completed` langsung ke `realkost_test` (waktu tidak bisa dimajukan lewat UI; pola sama dengan fixture tes integrasi). Dialog `window.prompt` dijawab otomatis.

Butuh Node ≥ 22 dan Google Chrome (`CHROME_PATH` untuk lokasi lain). Email verifikasi dibaca dari `apps/api/var/outbox`. Setelah selesai, hapus `apps/api/var/e2e-uploads` dan berkas outbox untuk alamat `@realkost-e2e.invalid`.
