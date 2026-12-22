// Fungsi Vercel tunggal untuk seluruh API. vercel.json mengarahkan semua path ke sini.
// Kode aplikasi dibangun dulu oleh `npm run build` (tsc → dist/), lalu dibundel Vercel bersama dependensinya.
export { default } from '../dist/vercel.js';
