#!/usr/bin/env node
/**
 * Skenario demo yang SALING TERHUBUNG di atas dataset tugas (kos contoh, akun @example.com):
 *
 *   node scripts/demo/seed-scenario.mjs http://localhost:5173              (database realkost_demo)
 *   node scripts/demo/seed-scenario.mjs https://preview.realkost.pages.dev (Neon branch preview)
 *
 * Produksi DITOLAK. Hampir semua langkah dijalankan lewat website sebagai pengguna yang bersangkutan,
 * sehingga trigger dan aturan bisnis berlaku seperti pemakaian sungguhan:
 *   1. Pesanan baru menunggu pemilik  : Melati (C010) → Kos Sukajadi Permai kamar A2 (pemilik Dewi).
 *   2. Pesanan menunggu pembayaran     : Putri (C012) → Kos Cendana Asri kamar A2, diterima pemilik Siti.
 *   3. Tunggakan                       : Intan (C006) menyewa Kos Melati Dinoyo kamar 101 (pemilik Hendra) sejak
 *                                        2 bulan lalu, membayar 2 bulan pertama (pembayaran simulasi), bulan ini
 *                                        lewat jatuh tempo. Sewa yang sudah berjalan tidak bisa dibuat lewat aplikasi
 *                                        (tanggal mulai harus ≥ hari ini), jadi HANYA baris booking ini dimasukkan
 *                                        langsung seperti impor riwayat seed-demo (trigger booking dinonaktifkan
 *                                        sementara di dalam satu transaksi); tagihan dibuat fungsi database biasa.
 *   4. Chat penyewa ↔ pemilik (3 percakapan).
 *   5. Pengaduan dengan status berbeda (baru, diproses & lewat tindak lanjut, menunggu konfirmasi, ditutup)
 *      + catatan mediasi admin.
 * Setiap langkah memeriksa dulu apakah sudah ada, jadi aman dijalankan ulang. Kamar 008 (skenario presentasi)
 * tidak disentuh. Tidak ada uang sungguhan: pembayaran memakai mode DEMO.
 */
import { openDb, resolveTarget, Session } from './lib.mjs';

const { front, target, base } = resolveTarget('seed-scenario.mjs');
const as = (email, area) => new Session(base, front).login(email, area);
const jakarta = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
const today = jakarta();
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const firstOfMonthsAgo = (n) => { const [y, m] = today.split('-').map(Number); const d = new Date(Date.UTC(y, m - 1 - n, 1)); return d.toISOString().slice(0, 10); };
const log = (s) => console.log(s);

const db = await openDb(target);
try {
  // Kos yang sudah diarsipkan (digantikan properti nyata) tidak menerima pesanan/chat baru: langkahnya dilewati.
  const archived = new Set((await db.query('select b_house_id from boardinghouse where archived_at is not null')).rows.map((r) => r.b_house_id));
  // ------------------------------------------------------------------ 1. pesanan menunggu pemilik
  const melati = await as('melati.anggraini@example.com');
  const melatiBookings = (await melati.ok('GET', '/customer/bookings')).bookings;
  if (archived.has('006')) log('• Kos Sukajadi Permai diarsipkan, pesanan Melati dilewati');
  else if (melatiBookings.some((b) => b.room.id === '013' && ['Pending', 'AwaitingPayment', 'Confirmed', 'Active'].includes(b.status))) log('• pesanan Melati → kamar A2 Sukajadi Permai sudah ada');
  else {
    await melati.ok('POST', '/customer/bookings', { roomId: '013', startDate: addDays(today, 7), months: 3, note: 'Saya mahasiswi semester 3, rencana tinggal sampai akhir semester. Boleh survei dulu hari Sabtu?' });
    log('✔ Melati mengajukan sewa kamar A2 Kos Sukajadi Permai (menunggu pemilik Dewi)');
  }

  // ------------------------------------------------------------------ 2. pesanan menunggu pembayaran
  const putri = await as('putri.maharani@example.com');
  let putriBooking = (await putri.ok('GET', '/customer/bookings')).bookings.find((b) => b.room.id === '007' && ['Pending', 'AwaitingPayment', 'Confirmed', 'Active'].includes(b.status));
  if (!putriBooking && archived.has('003')) { log('• Kos Cendana Asri diarsipkan, pesanan Putri dilewati'); putriBooking = { status: 'dilewati' }; }
  if (!putriBooking) {
    putriBooking = (await putri.ok('POST', '/customer/bookings', { roomId: '007', startDate: addDays(today, 10), months: 6, note: 'Kerja di daerah Gondokusuman, butuh kamar mulai akhir bulan.' })).booking;
    log('✔ Putri mengajukan sewa kamar A2 Kos Cendana Asri');
  }
  if (putriBooking.status === 'Pending') {
    const siti = await as('siti.rahmawati@example.com');
    await siti.ok('POST', `/owner/bookings/${putriBooking.id}/accept`, {});
    log('✔ Pemilik Siti menerima pesanan Putri → menunggu pembayaran');
  } else log(`• pesanan Putri sudah ${putriBooking.status}`);

  // ------------------------------------------------------------------ 3. sewa berjalan dengan tunggakan
  const start = firstOfMonthsAgo(2);
  let { rows: [arrears] } = await db.query("select booking_id from booking where cust_id = '006' and room_id = '004' and booking_status = 'Active'");
  if (!arrears) {
    arrears = await db.asSystem(async () => {
      await db.query('alter table booking disable trigger user');
      const { rows: [b] } = await db.query(
        `insert into booking (room_id, cust_id, booking_date, date_initiation, rent_duration, price_per_month, total_price, end_date,
                              booking_status, decided_at, decision_note, request_note, status_changed_at)
         select '004', '006', ($1::date - 9), $1::date, 6, r.monthly_price, r.monthly_price * 6, ($1::date + interval '6 months')::date,
                'Active', ($1::date - 8)::timestamptz, 'Diterima pemilik.', 'Butuh kamar dekat kampus Dinoyo.', $1::date::timestamptz
         from room r where r.room_id = '004' returning booking_id`, [start]);
      await db.query('alter table booking enable trigger user');
      await db.query('select realkost_create_invoices($1, 0)', [b.booking_id]);
      await db.query("update room set room_status = 'Occupied' where room_id = '004' and room_status <> 'Occupied'");
      return b;
    });
    log(`✔ Sewa berjalan Intan di Kos Melati Dinoyo kamar 101 sejak ${start} (booking ${arrears.booking_id})`);
  } else log('• sewa berjalan Intan sudah ada');
  const intan = await as('intan.permata@example.com');
  const intanInvoices = (await intan.ok('GET', `/customer/invoices?bookingId=${arrears.booking_id}`)).invoices.sort((a, b) => a.period - b.period);
  for (const inv of intanInvoices.slice(0, 2)) {
    if (inv.status === 'Unpaid') { await intan.ok('POST', `/customer/invoices/${inv.id}/pay-demo`, {}); log(`✔ Intan membayar tagihan bulan ke-${inv.period} (simulasi)`); }
  }

  // ------------------------------------------------------------------ 4. chat
  const chats = [
    { tenant: putri, listing: '003', owner: 'siti.rahmawati@example.com', lines: [
      ['t', 'Selamat siang Bu Siti, saya sudah ajukan kamar A2. Apakah listrik sudah termasuk harga sewa?'],
      ['o', 'Siang Mbak Putri. Listrik token per kamar ya, air dan Wi-Fi sudah termasuk. Silakan bayar tagihan pertama kalau sudah cocok.'],
      ['t', 'Baik Bu, terima kasih. Saya bayar hari ini.'],
    ] },
    { tenant: intan, listing: '002', owner: 'hendra.wijaya@example.com', lines: [
      ['o', 'Mbak Intan, tagihan sewa bulan ini sudah lewat jatuh tempo. Mohon dibayar lewat menu Tagihan ya.'],
      ['t', 'Maaf Pak, kiriman dari orang tua telat. Saya usahakan lunas hari Jumat.'],
    ] },
    { tenant: melati, listing: '006', owner: 'dewi.lestari@example.com', lines: [
      ['t', 'Halo Bu Dewi, saya baru mengajukan kamar A2. Boleh survei Sabtu pagi?'],
    ] },
  ];
  for (const c of chats) {
    if (archived.has(c.listing)) { log(`• chat kos ${c.listing} dilewati (diarsipkan)`); continue; }
    const { conversation } = await c.tenant.ok('POST', '/customer/conversations', { listingId: c.listing });
    const existing = (await c.tenant.ok('GET', `/customer/conversations/${conversation.id}/messages`)).messages;
    if (existing.length) { log(`• chat kos ${c.listing} sudah berisi pesan`); continue; }
    const owner = await as(c.owner);
    for (const [who, text] of c.lines) {
      if (who === 't') await c.tenant.ok('POST', `/customer/conversations/${conversation.id}/messages`, { body: text });
      else await owner.ok('POST', `/owner/conversations/${conversation.id}/messages`, { body: text });
    }
    log(`✔ chat kos ${c.listing}: ${c.lines.length} pesan`);
  }

  // ------------------------------------------------------------------ 5. pengaduan
  const complaints = [
    { tenant: 'rizky.pratama@example.com', booking: '011', owner: 'hendra.wijaya@example.com',
      body: { category: 'facility', priority: 'normal', title: 'Kran kamar mandi bocor terus', description: 'Sejak tiga hari lalu kran wastafel menetes terus walau sudah diputar penuh. Lantai kamar mandi jadi licin.' },
      steps: [['owner', { message: 'Terima kasih laporannya. Tukang saya jadwalkan datang untuk mengganti kran.', status: 'InProgress', followUpDate: addDays(today, -2) }],
              ['customer', { message: 'Pak, tukangnya belum datang sampai hari ini.' }],
              ['admin', { message: 'Tanggal tindak lanjut sudah lewat. Mohon pemilik mengabari jadwal baru kepada penghuni.' }]] },
    { tenant: 'fajar.nugroho@example.com', booking: '009', owner: 'hendra.wijaya@example.com',
      body: { category: 'internet', priority: 'high', title: 'Wi-Fi putus setiap malam', description: 'Mulai jam 8 malam Wi-Fi sering putus dan sangat lambat. Saya sedang ujian online minggu ini, mohon segera dicek.' },
      steps: [] },
    { tenant: 'dimas.saputra@example.com', booking: '006', owner: 'siti.rahmawati@example.com',
      body: { category: 'security', priority: 'normal', title: 'Lampu koridor lantai 2 mati', description: 'Lampu koridor depan kamar mati sejak Senin. Malam hari jadi gelap sekali dan rawan.' },
      steps: [['owner', { message: 'Sudah saya cek, besok pagi lampunya diganti.', status: 'InProgress', followUpDate: addDays(today, 1) }],
              ['owner', { message: 'Lampu sudah diganti dengan LED baru. Silakan dicek ya, Mas.', status: 'Resolved' }]] },
    { tenant: 'larasati.w@example.com', booking: '012', owner: 'dewi.lestari@example.com',
      body: { category: 'utility', priority: 'normal', title: 'Air kamar mandi keruh', description: 'Air dari keran berwarna kecokelatan sejak hujan deras kemarin.' },
      steps: [['owner', { message: 'Filter toren sudah dibersihkan dan diganti. Air seharusnya sudah jernih.', status: 'Resolved' }],
              ['customer', { message: 'Sudah jernih, terima kasih Bu.', status: 'Closed' }]] },
    { tenant: 'yoga.aditya@example.com', booking: '007', owner: 'bambang.prasetyo@example.com',
      body: { category: 'facility', priority: 'low', title: 'Kunci pintu kamar agak seret', description: 'Kunci pintu kamar susah diputar, kadang harus dicoba beberapa kali. Belum mendesak tapi mohon dicek.' },
      steps: [] },
  ];
  let admin = null;
  for (const c of complaints) {
    const tenant = await as(c.tenant);
    const mine = (await tenant.ok('GET', '/customer/complaints?page=1')).complaints;
    if (mine.some((x) => x.title === c.body.title)) { log(`• pengaduan "${c.body.title}" sudah ada`); continue; }
    const { complaint } = await tenant.ok('POST', '/customer/complaints', { bookingId: c.booking, ...c.body });
    const owner = c.steps.some(([s]) => s === 'owner') ? await as(c.owner) : null;
    for (const [side, body] of c.steps) {
      const who = side === 'owner' ? owner : side === 'customer' ? tenant : (admin ??= await as('admin.demo@example.com', '/admin'));
      await who.ok('POST', `/${side}/complaints/${complaint.id}/updates`, body);
    }
    log(`✔ pengaduan "${c.body.title}" (${c.steps.length} tindak lanjut)`);
  }
} finally {
  await db.end();
}
log('Skenario demo siap.');
