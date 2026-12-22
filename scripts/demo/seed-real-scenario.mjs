#!/usr/bin/env node
/**
 * Skenario demo di atas 7 PROPERTI NYATA (jalankan setelah seed-real-properties.mjs):
 *
 *   node scripts/demo/seed-real-scenario.mjs http://localhost:5173              (database realkost_demo)
 *   node scripts/demo/seed-real-scenario.mjs https://preview.realkost.pages.dev (Neon branch preview)
 *
 *   node scripts/demo/seed-real-scenario.mjs https://realkost.pages.dev --production     (HANYA dengan persetujuan pemilik proyek; disetujui 2026-12-20)
 *
 * Tanpa flag --production, produksi DITOLAK. Semua akun penyewa adalah akun demo @example.com; pembayaran memakai mode DEMO (simulasi,
 * tidak ada uang sungguhan). Hampir semua langkah lewat website sebagai pengguna yang bersangkutan, jadi trigger,
 * audit, dan aturan bisnis berlaku seperti pemakaian sungguhan. Satu-satunya pengecualian: sewa yang SUDAH
 * BERJALAN (tanggal mulai di masa lalu) tidak bisa dibuat lewat aplikasi, jadi baris booking-nya dimasukkan
 * langsung seperti impor riwayat (trigger booking dimatikan sementara dalam satu transaksi `system`); tagihannya
 * dibuat fungsi database biasa dan dibayar penyewa lewat website.
 *
 *   FNR Kost (Rina)          : Bagus menghuni kamar 4 sejak 2 bulan lalu — 2 tagihan lunas, bulan ini TERLAMBAT;
 *                              Andi mengajukan kamar 1 (menunggu pemilik); pengajuan Rizky untuk kamar 2 DITOLAK;
 *                              pengaduan Wi-Fi baru; chat pemilik ↔ penghuni soal tunggakan.
 *   University Village C8    : Hana menghuni C8-3 sejak 20 hari lalu — tagihan 1 lunas, tagihan 2 belum jatuh tempo;
 *     (Agus)                   Ayu diterima di C8-2 dan BELUM BAYAR; Melati sudah bayar C8-1 tetapi BELUM MASUK;
 *                              pengaduan lampu SELESAI; chat calon penyewa.
 *   Kos Puteri Qhouse (Dewi) : Putri menghuni B1, semua tagihan lunas; pengaduan air panas DIPROSES, tindak lanjut
 *                              lewat tanggal, admin memberi catatan mediasi.
 *   Griya Kost AA (Hendra)   : kamar 102 ditandai PERBAIKAN; Reza mengajukan kamar 201.
 *   The 10 Residence (Bambang): minimal sewa kamar 302 diubah 1 → 3 bulan (contoh audit sebelum/sesudah);
 *                              Larasati (kosnya yang lama diarsipkan) bertanya lewat chat.
 *   Kost Jogja Mami Siti     : Sekar menghuni 2A sejak 3 bulan lalu, semua tagihan lunas; chat penghuni.
 *   Kost Putri Nur Kholik    : Larasati (kos lamanya diarsipkan) mengajukan kamar 1 — menunggu jawaban Wulan;
 *     (Wulan)                  chat calon penyewa ↔ pemilik.
 *   Admin (bila Super Admin) : menangguhkan lalu mengaktifkan lagi akun demo Reza (contoh audit status akun).
 * Keadaan diperiksa lewat database dulu; login hanya bila ada langkah yang perlu dikerjakan (hemat rate limit).
 * Aman dijalankan ulang: setiap langkah memeriksa keadaan lebih dulu.
 * Penyegaran sebelum demo: pengajuan yang tidak dijawab 48 jam dan pesanan yang lewat batas bayar otomatis menjadi
 * Expired (aturan aplikasi). Menjalankan ulang skrip ini membuat pengajuan baru lewat website untuk langkah yang
 * kedaluwarsa; riwayat yang Expired tetap tersimpan.
 */
import { openDb, requireApi, resolveTarget, secret, Session } from './lib.mjs';

const { front, target, base } = resolveTarget('seed-real-scenario.mjs', { allowProduction: true });
const as = (email, area = '') => new Session(base, front).login(email, area);
const jakarta = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(d);
const today = jakarta();
const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const firstOfMonthsAgo = (n) => { const [y, m] = today.split('-').map(Number); return new Date(Date.UTC(y, m - 1 - n, 1)).toISOString().slice(0, 10); };
const log = (s) => console.log(s);
const OPEN = ['Pending', 'AwaitingPayment', 'Confirmed', 'Active'];

const NEW_TENANTS = [
  { email: 'andi.kurniawan@example.com', name: 'Andi Kurniawan', phone: '081300000201', gender: 'Laki-laki' },
  { email: 'hana.safitri@example.com', name: 'Hana Safitri', phone: '081300000202', gender: 'Perempuan' },
  { email: 'reza.firmansyah@example.com', name: 'Reza Firmansyah', phone: '081300000203', gender: 'Laki-laki' },
  { email: 'sekar.ayuningtyas@example.com', name: 'Sekar Ayuningtyas', phone: '081300000204', gender: 'Perempuan' },
];

const db = await openDb(target);
const sessions = new Map();
const login = async (email, area = '') => {
  if (!sessions.has(email)) sessions.set(email, await as(email, area));
  return sessions.get(email);
};

try {
  // ------------------------------------------------------------------ akun penyewa demo tambahan
  const { hash } = requireApi('@node-rs/argon2');
  for (const t of NEW_TENANTS) {
    const { rows } = await db.query('select 1 from customer where lower(cust_email) = lower($1)', [t.email]);
    if (rows.length) continue;
    const pw = await hash(secret('demo.env', 'DEMO_PASSWORD'), { memoryCost: 19456, timeCost: 2, parallelism: 1 });
    await db.asSystem(() => db.query(
      `insert into customer (cust_email, cust_name, cust_phone_num, cust_password, cust_gender, email_verified_at, password_changed_at)
       values ($1, $2, $3, $4, $5, now(), now())`, [t.email, t.name, t.phone, pw, t.gender]));
    log(`✔ penyewa demo ${t.name} dibuat`);
  }

  // ------------------------------------------------------------------ peta kos & kamar (berdasarkan nama)
  const house = async (name) => {
    const { rows: [h] } = await db.query(
      `select b_house_id id from boardinghouse where place_name = $1 and archived_at is null and deleted_at is null`, [name]);
    if (!h) throw new Error(`kos "${name}" belum ada — jalankan seed-real-properties.mjs dulu`);
    const { rows } = await db.query('select room_id, room_number from room where b_house_id = $1 and deleted_at is null', [h.id]);
    return { id: h.id, room: (no) => rows.find((r) => r.room_number === no)?.room_id ?? (() => { throw new Error(`kamar ${no} di ${name} tidak ada`); })() };
  };
  const fnr = await house('FNR Kost');
  const c8 = await house('University Village C8');
  const qh = await house('Kos Puteri Qhouse Pekanbaru');
  const aa = await house('Griya Kost AA');
  const ten = await house('The 10 Residence - Kost Exclusive Jakarta');
  const ms = await house('Kost Jogja Mami Siti');
  const nk = await house('Kost Putri Nur Kholik');
  const custId = async (email) => (await db.query('select cust_id from customer where lower(cust_email) = lower($1)', [email])).rows[0].cust_id;

  // ------------------------------------------------------------------ sewa yang sudah berjalan
  /** Sewa Active sejak `start`; `pay` = jumlah tagihan pertama yang dibayar penyewa (mode demo). */
  async function running({ email, roomId, start, months, note, pay, label }) {
    const cid = await custId(email);
    let { rows: [b] } = await db.query("select booking_id from booking where cust_id = $1 and room_id = $2 and booking_status = 'Active'", [cid, roomId]);
    if (!b) {
      b = await db.asSystem(async () => {
        await db.query('alter table booking disable trigger user');
        const { rows: [row] } = await db.query(
          `insert into booking (room_id, cust_id, booking_date, date_initiation, rent_duration, price_per_month, total_price, end_date,
                                booking_status, decided_at, decision_note, request_note, status_changed_at)
           select $1::varchar, $2::varchar, ($3::date - 7), $3::date, $4::int, r.monthly_price, r.monthly_price * $4::int, ($3::date + make_interval(months => $4::int))::date,
                  'Active', ($3::date - 6)::timestamptz, 'Diterima pemilik.', $5, $3::date::timestamptz
           from room r where r.room_id = $1::varchar returning booking_id`, [roomId, cid, start, months, note]);
        await db.query('alter table booking enable trigger user');
        await db.query('select realkost_create_invoices($1, 0)', [row.booking_id]);
        await db.query("update room set room_status = 'Occupied' where room_id = $1 and room_status <> 'Occupied'", [roomId]);
        return row;
      });
      log(`✔ ${label}: sewa berjalan sejak ${start} (booking ${b.booking_id})`);
    } else log(`• ${label}: sewa berjalan sudah ada`);
    const { rows: [due] } = await db.query("select count(*)::int n from rent_invoice where booking_id = $1 and period_no <= $2 and invoice_status = 'Unpaid'", [b.booking_id, pay]);
    if (!due.n) return b.booking_id;
    const s = await login(email);
    const invoices = (await s.ok('GET', `/customer/invoices?bookingId=${b.booking_id}`)).invoices.sort((x, y) => x.period - y.period);
    for (const inv of invoices.slice(0, pay)) {
      if (inv.status === 'Unpaid') { await s.ok('POST', `/customer/invoices/${inv.id}/pay-demo`, {}); log(`  ✔ tagihan bulan ke-${inv.period} dibayar (simulasi)`); }
    }
    return b.booking_id;
  }

  // ------------------------------------------------------------------ pengajuan lewat website
  /** Pengajuan sewa; `then` = 'accept' | 'pay' | { reject } untuk melanjutkan alurnya. */
  async function request({ email, roomId, start, months, note, owner, then, label }) {
    const { rows: [cur] } = await db.query(
      "select booking_id, booking_status from booking where cust_id = $1 and room_id = $2 and booking_status in ('Pending','AwaitingPayment','Confirmed','Active','Rejected') order by booking_id desc limit 1",
      [await custId(email), roomId]);
    const finished = cur && (then?.reject ? cur.booking_status === 'Rejected'
      : then === 'pay' ? ['Confirmed', 'Active'].includes(cur.booking_status)
      : then === 'accept' ? ['AwaitingPayment', 'Confirmed', 'Active'].includes(cur.booking_status)
      : cur.booking_status !== 'Rejected');
    if (finished) { log(`• ${label}: sudah ${cur.booking_status}`); return cur.booking_id; }
    const s = await login(email);
    const mine = (await s.ok('GET', '/customer/bookings')).bookings.filter((b) => b.room.id === roomId);
    let bk = mine.find((b) => OPEN.includes(b.status)) ?? (then?.reject ? mine.find((b) => b.status === 'Rejected') : null);
    if (!bk) {
      bk = (await s.ok('POST', '/customer/bookings', { roomId, startDate: start, months, note })).booking;
      log(`✔ ${label}: pengajuan dikirim`);
    }
    if (bk.status === 'Pending' && then) {
      const o = await login(owner);
      if (then.reject) { await o.ok('POST', `/owner/bookings/${bk.id}/reject`, { reason: then.reject }); log(`  ✔ ditolak pemilik`); return; }
      await o.ok('POST', `/owner/bookings/${bk.id}/accept`, {});
      bk.status = 'AwaitingPayment';
      log('  ✔ diterima pemilik → menunggu pembayaran');
    }
    if (bk.status === 'AwaitingPayment' && then === 'pay') {
      const first = (await s.ok('GET', `/customer/invoices?bookingId=${bk.id}`)).invoices.find((i) => i.period === 1);
      await s.ok('POST', `/customer/invoices/${first.id}/pay-demo`, {});
      log('  ✔ tagihan pertama dibayar (simulasi) → terkonfirmasi, belum masuk');
    }
    return bk.id;
  }

  const RINA = 'rina.kusuma@example.com', AGUS = 'agus.santoso@example.com', DEWI = 'dewi.lestari@example.com';
  const HENDRA = 'hendra.wijaya@example.com', BAMBANG = 'bambang.prasetyo@example.com', SITI = 'siti.rahmawati@example.com';
  const WULAN = 'wulan.sari@example.com';

  // FNR Kost
  const bagusBk = await running({ email: 'bagus.setiawan@example.com', roomId: fnr.room('4'), start: firstOfMonthsAgo(2), months: 6, pay: 2,
    note: 'Kerja di kawasan Pakis, butuh kamar ber-AC.', label: 'FNR Kost kamar 4 (Bagus)' });
  await request({ email: 'andi.kurniawan@example.com', roomId: fnr.room('1'), start: addDays(today, 5), months: 6, owner: RINA,
    note: 'Mahasiswa baru, rencana tinggal satu semester. Boleh lihat kamar hari Minggu?', label: 'FNR Kost kamar 1 (Andi)' });
  await request({ email: 'rizky.p.2003@example.com', roomId: fnr.room('2'), start: addDays(today, 3), months: 3, owner: RINA,
    then: { reject: 'Mohon maaf, kamar 2 sudah dijanjikan ke calon penghuni yang survei lebih dulu. Kamar 3 masih kosong bila berminat.' },
    note: 'Butuh kamar cepat, mulai minggu ini.', label: 'FNR Kost kamar 2 (Rizky)' });

  // University Village C8
  const hanaBk = await running({ email: 'hana.safitri@example.com', roomId: c8.room('C8-3'), start: addDays(today, -20), months: 6, pay: 1,
    note: 'Magang di daerah Pakis selama enam bulan.', label: 'University Village C8-3 (Hana)' });
  await request({ email: 'ayu.kartika@example.com', roomId: c8.room('C8-2'), start: addDays(today, 7), months: 6, owner: AGUS, then: 'accept',
    note: 'Saya kerja shift, apakah boleh pulang malam?', label: 'University Village C8-2 (Ayu)' });
  await request({ email: 'melati.anggraini@example.com', roomId: c8.room('C8-1'), start: addDays(today, 14), months: 3, owner: AGUS, then: 'pay',
    note: 'Pindah dari kos lama awal bulan depan.', label: 'University Village C8-1 (Melati)' });

  // Kos Puteri Qhouse
  const putriBk = await running({ email: 'putri.maharani@example.com', roomId: qh.room('B1'), start: firstOfMonthsAgo(1), months: 6, pay: 2,
    note: 'Kerja di Pekanbaru, cari kos khusus putri yang aman.', label: 'Qhouse kamar B1 (Putri)' });

  // Kost Jogja Mami Siti
  await running({ email: 'sekar.ayuningtyas@example.com', roomId: ms.room('2A'), start: firstOfMonthsAgo(3), months: 12, pay: 4,
    note: 'Kuliah S2, butuh kamar tenang untuk menulis tesis.', label: 'Mami Siti kamar 2A (Sekar)' });

  // Griya Kost AA
  await request({ email: 'reza.firmansyah@example.com', roomId: aa.room('201'), start: addDays(today, 3), months: 6, owner: HENDRA,
    note: 'Pegawai baru di Malang, mulai kerja minggu depan.', label: 'Griya Kost AA kamar 201 (Reza)' });

  // Kost Putri Nur Kholik
  await request({ email: 'larasati.w@example.com', roomId: nk.room('1'), start: addDays(today, 10), months: 6, owner: WULAN,
    note: 'Kos saya yang lama tidak menerima penyewa baru lagi. Cari kos putri dekat Araya, rencana enam bulan.', label: 'Kost Putri Nur Kholik kamar 1 (Larasati)' });

  // ------------------------------------------------------------------ perubahan kamar oleh pemilik (audit sebelum/sesudah)
  async function patchRoom(owner, listingId, roomId, patch, label, dbCheck) {
    if ((await db.query(`select 1 from room where room_id = $1 and ${dbCheck}`, [roomId])).rows.length) return log(`• ${label} sudah`);
    const o = await login(owner);
    const room = (await o.ok('GET', `/owner/listings/${listingId}`)).listing.rooms.find((r) => r.id === roomId);
    if (Object.entries(patch).every(([k, v]) => room[k] === v)) return log(`• ${label} sudah`);
    await o.ok('PATCH', `/owner/listings/${listingId}/rooms/${roomId}`, patch);
    log(`✔ ${label}`);
  }
  await patchRoom(HENDRA, aa.id, aa.room('102'), { status: 'Unavailable', notes: 'Pengecatan ulang dan ganti kasur, siap lagi awal bulan depan.' }, 'Griya Kost AA kamar 102 ditandai perbaikan', "room_status = 'Unavailable'");
  await patchRoom(BAMBANG, ten.id, ten.room('302'), { minRentMonths: 3 }, 'The 10 Residence kamar 302: minimal sewa 3 bulan', 'min_rent_months = 3');

  // ------------------------------------------------------------------ chat
  const chats = [
    { tenant: 'bagus.setiawan@example.com', listing: fnr.id, owner: RINA, lines: [
      ['o', 'Mas Bagus, tagihan sewa bulan ini sudah lewat jatuh tempo. Mohon dibayar lewat menu Tagihan ya.'],
      ['t', 'Siap Bu, gaji saya cair tanggal 25. Saya lunasi hari itu.'],
      ['o', 'Baik, terima kasih kabarnya.'],
    ] },
    { tenant: 'ayu.kartika@example.com', listing: c8.id, owner: AGUS, lines: [
      ['t', 'Selamat sore Pak Agus, pesanan C8-2 sudah diterima. Apakah boleh pulang lewat jam 10 malam karena saya kerja shift?'],
      ['o', 'Sore Mbak Ayu. Boleh, akses pintu pakai kunci masing-masing. Silakan bayar tagihan pertama supaya kamarnya terkunci untuk Mbak.'],
    ] },
    { tenant: 'sekar.ayuningtyas@example.com', listing: ms.id, owner: SITI, lines: [
      ['t', 'Bu Siti, mesin cuci bersama sudah bisa dipakai lagi?'],
      ['o', 'Sudah Mbak Sekar, teknisinya datang tadi pagi.'],
    ] },
    { tenant: 'larasati.w@example.com', listing: ten.id, owner: BAMBANG, lines: [
      ['t', 'Halo Pak, kos saya yang lama tidak menerima penyewa baru lagi. Kamar 301 kosong mulai bulan depan?'],
    ] },
    { tenant: 'larasati.w@example.com', listing: nk.id, owner: WULAN, lines: [
      ['t', 'Halo Bu Wulan, saya sudah mengajukan kamar 1. Mesin cuci bersama boleh dipakai setiap hari?'],
      ['o', 'Halo Mbak Larasati, boleh, asal bergantian dan areanya dirapikan lagi. Pengajuannya saya cek hari ini ya.'],
    ] },
  ];
  for (const c of chats) {
    const { rows: [has] } = await db.query(
      'select 1 from conversation v join chat_message m on m.conversation_id = v.conversation_id where v.cust_id = $1 and v.b_house_id = $2 limit 1',
      [await custId(c.tenant), c.listing]);
    if (has) { log(`• chat ${c.tenant.split('@')[0]} sudah berisi pesan`); continue; }
    const t = await login(c.tenant);
    const { conversation } = await t.ok('POST', '/customer/conversations', { listingId: c.listing });
    if ((await t.ok('GET', `/customer/conversations/${conversation.id}/messages`)).messages.length) { log(`• chat ${c.tenant.split('@')[0]} sudah berisi pesan`); continue; }
    for (const [who, text] of c.lines) {
      if (who === 't') await t.ok('POST', `/customer/conversations/${conversation.id}/messages`, { body: text });
      else await (await login(c.owner)).ok('POST', `/owner/conversations/${conversation.id}/messages`, { body: text });
    }
    log(`✔ chat ${c.tenant.split('@')[0]}: ${c.lines.length} pesan`);
  }

  // ------------------------------------------------------------------ pengaduan
  const complaints = [
    { tenant: 'bagus.setiawan@example.com', booking: bagusBk, owner: RINA,
      body: { category: 'internet', priority: 'normal', title: 'Sinyal Wi-Fi lemah di kamar 4', description: 'Sinyal Wi-Fi di kamar 4 sering hilang, terutama malam hari. Mohon dicek posisi router atau ditambah penguat sinyal.' },
      steps: [] },
    { tenant: 'hana.safitri@example.com', booking: hanaBk, owner: AGUS,
      body: { category: 'facility', priority: 'normal', title: 'Lampu kamar mandi berkedip', description: 'Lampu kamar mandi C8-3 berkedip sejak dua hari lalu dan kadang mati sendiri.' },
      steps: [['owner', { message: 'Terima kasih Mbak Hana, besok sore saya ganti lampunya.', status: 'InProgress', followUpDate: addDays(today, 1) }],
              ['owner', { message: 'Lampu sudah diganti LED baru. Silakan dicek.', status: 'Resolved' }]] },
    { tenant: 'putri.maharani@example.com', booking: putriBk, owner: DEWI,
      body: { category: 'utility', priority: 'high', title: 'Air panas tidak keluar', description: 'Water heater kamar B1 tidak mengeluarkan air panas sejak Senin. Lampu indikatornya menyala tetapi airnya dingin.' },
      steps: [['owner', { message: 'Sudah saya hubungi teknisi, dijadwalkan datang.', status: 'InProgress', followUpDate: addDays(today, -1) }],
              ['customer', { message: 'Bu, teknisinya belum datang sampai hari ini.' }],
              ['admin', { message: 'Tanggal tindak lanjut sudah lewat. Mohon pemilik memberi jadwal baru kepada penghuni hari ini.' }]] },
  ];
  for (const c of complaints) {
    if ((await db.query('select 1 from complaint where booking_id = $1 and title = $2', [c.booking, c.body.title])).rows.length) { log(`• pengaduan "${c.body.title}" sudah ada`); continue; }
    const t = await login(c.tenant);
    if ((await t.ok('GET', '/customer/complaints?page=1')).complaints.some((x) => x.title === c.body.title)) { log(`• pengaduan "${c.body.title}" sudah ada`); continue; }
    const { complaint } = await t.ok('POST', '/customer/complaints', { bookingId: c.booking, ...c.body });
    for (const [side, body] of c.steps) {
      const who = side === 'owner' ? await login(c.owner) : side === 'customer' ? t : await login('admin.demo@example.com', '/admin');
      await who.ok('POST', `/${side}/complaints/${complaint.id}/updates`, body);
    }
    log(`✔ pengaduan "${c.body.title}" (${c.steps.length} tindak lanjut)`);
  }
  // ------------------------------------------------------------------ manajemen pengguna oleh admin (audit akun)
  // Hanya bila admin demo berperan Super Admin di target ini; akun demo Reza ditangguhkan lalu diaktifkan lagi.
  const { rows: [adm] } = await db.query("select admin_role from admin where lower(admin_email) = 'admin.demo@example.com'");
  const rezaId = await custId('reza.firmansyah@example.com');
  const { rows: [done] } = await db.query("select 1 from audit_log where action = 'user.activate' and target_type = 'customer' and target_id = $1", [rezaId]);
  if (adm?.admin_role !== 'super_admin') log('• admin demo bukan Super Admin: langkah manajemen pengguna dilewati');
  else if (done) log('• manajemen pengguna (Reza) sudah ada');
  else {
    const a = await login('admin.demo@example.com', '/admin');
    await a.ok('PATCH', `/admin/users/customer/${rezaId}/status`, { status: 'Suspended', reason: 'Nomor HP tidak bisa dihubungi untuk verifikasi pesanan.' });
    await a.ok('PATCH', `/admin/users/customer/${rezaId}/status`, { status: 'Active' });
    log('✔ admin menangguhkan lalu mengaktifkan lagi akun Reza (tercatat di audit log)');
  }
} finally {
  await db.end();
}
log('Skenario properti nyata siap.');
