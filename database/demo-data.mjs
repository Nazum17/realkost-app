// SUMBER TUNGGAL data sintetis tugas Database Technology RealKost.
// Semua nama, email (@example.com, domain contoh RFC 2606), telepon, dan alamat jalan adalah FIKTIF.
// Nama kecamatan/kota dan katalog fasilitas mengikuti dunia nyata / database realkost_dev.
// Dari file ini dihasilkan: 02_Dataset_UNF.csv dan 11_SQL_DML.sql (lihat generate.mjs).
// Tanggal acuan (snapshot) data: 2026-12-12.

export const SNAPSHOT = '2026-12-12';

// Katalog fasilitas = katalog di realkost_dev (facility_id 001–017), diberi awalan F.
export const facilities = {
  F001: ['AC', 'Room'], F002: ['WiFi 100 Mbps', 'Public'], F003: ['Kamar Mandi Dalam', 'Room'],
  F004: ['Kasur Springbed', 'Room'], F005: ['Lemari Pakaian', 'Room'], F006: ['Meja Belajar', 'Room'],
  F007: ['Dapur Bersama', 'Public'], F008: ['Parkir Motor Luas', 'Public'], F009: ['Water Heater', 'Room'],
  F010: ['CCTV 24 Jam', 'Public'], F011: ['Kamar Mandi Luar', 'Room'], F012: ['Kipas Angin', 'Room'],
  F013: ['Jendela', 'Room'], F014: ['Laundry', 'Public'], F015: ['Akses 24 Jam', 'Public'],
  F016: ['Ruang Tamu Bersama', 'Public'], F017: ['Mushola', 'Public'],
};

export const owners = [
  { id: 'O001', name: 'Hendra Wijaya', email: 'hendra.wijaya@example.com', phone: '081233450101' },
  { id: 'O002', name: 'Siti Rahmawati', email: 'siti.rahmawati@example.com', phone: '081233450102' },
  { id: 'O003', name: 'Bambang Prasetyo', email: 'bambang.prasetyo@example.com', phone: '081233450103' },
  { id: 'O004', name: 'Dewi Lestari', email: 'dewi.lestari@example.com', phone: '081233450104' },
];

export const houses = [
  { id: 'H001', owner: 'O001', name: 'Kos Griya Lowokwaru', type: 'Putra', address: 'Jl. Kenanga Gg. 3 No. 12', district: 'Lowokwaru', city: 'Malang', status: 'approved', fac: ['F002', 'F008', 'F010'] },
  { id: 'H002', owner: 'O001', name: 'Kos Melati Dinoyo', type: 'Putri', address: 'Jl. Melati Gg. 9 No. 4', district: 'Lowokwaru', city: 'Malang', status: 'approved', fac: ['F002', 'F007', 'F014'] },
  { id: 'H003', owner: 'O002', name: 'Kos Cendana Asri', type: 'Campur', address: 'Jl. Cendana No. 15', district: 'Gondokusuman', city: 'Yogyakarta', status: 'approved', fac: ['F002', 'F007', 'F015'] },
  { id: 'H004', owner: 'O003', name: 'Kos Dago Hijau', type: 'Putra', address: 'Jl. Flamboyan No. 8', district: 'Coblong', city: 'Bandung', status: 'approved', fac: ['F002', 'F008', 'F017'] },
  { id: 'H005', owner: 'O003', name: 'Kos Sukajadi Indah', type: 'Campur', address: 'Jl. Anggrek No. 30', district: 'Sukajadi', city: 'Bandung', status: 'suspended', fac: ['F002', 'F010', 'F016'] },
  { id: 'H006', owner: 'O004', name: 'Kos Sukajadi Permai', type: 'Putri', address: 'Jl. Kamboja No. 45', district: 'Sukajadi', city: 'Pekanbaru', status: 'approved', fac: ['F002', 'F007', 'F010'] },
];

// fac: [kode, jumlah]
export const rooms = [
  { id: 'R001', house: 'H001', no: 'A1', floor: 1, size: '3x4 m', cap: 1, price: 1300000, minRent: 1, status: 'Occupied', fac: [['F001', 1], ['F003', 1], ['F004', 1], ['F005', 1]] },
  { id: 'R002', house: 'H001', no: 'A2', floor: 1, size: '3x3 m', cap: 1, price: 950000, minRent: 1, status: 'Available', fac: [['F004', 1], ['F005', 1], ['F011', 1], ['F012', 1]] },
  { id: 'R003', house: 'H001', no: 'B1', floor: 2, size: '3x4 m', cap: 1, price: 1300000, minRent: 3, status: 'Occupied', fac: [['F001', 1], ['F003', 1], ['F004', 1], ['F005', 1], ['F006', 1]] },
  { id: 'R004', house: 'H002', no: '101', floor: 1, size: '3x4 m', cap: 1, price: 1100000, minRent: 1, status: 'Available', fac: [['F003', 1], ['F004', 1], ['F005', 1], ['F006', 1], ['F012', 1]] },
  { id: 'R005', house: 'H002', no: '102', floor: 1, size: '4x4 m', cap: 2, price: 1500000, minRent: 6, status: 'Occupied', fac: [['F001', 1], ['F003', 1], ['F004', 2], ['F005', 2], ['F009', 1]] },
  { id: 'R006', house: 'H003', no: 'A1', floor: 1, size: '3x4 m', cap: 1, price: 1250000, minRent: 1, status: 'Occupied', fac: [['F001', 1], ['F003', 1], ['F004', 1], ['F005', 1]] },
  { id: 'R007', house: 'H003', no: 'A2', floor: 1, size: '3x4 m', cap: 1, price: 1250000, minRent: 1, status: 'Available', fac: [['F001', 1], ['F003', 1], ['F004', 1], ['F005', 1]] },
  { id: 'R008', house: 'H004', no: 'A1', floor: 1, size: '3x3 m', cap: 1, price: 1000000, minRent: 1, status: 'Available', fac: [['F004', 1], ['F005', 1], ['F006', 1], ['F011', 1], ['F012', 1]] },
  { id: 'R009', house: 'H004', no: 'A2', floor: 2, size: '3x4 m', cap: 1, price: 1400000, minRent: 1, status: 'Occupied', fac: [['F001', 1], ['F003', 1], ['F004', 1], ['F005', 1], ['F009', 1]] },
  { id: 'R010', house: 'H005', no: '1', floor: 1, size: '3x4 m', cap: 1, price: 1150000, minRent: 1, status: 'Unavailable', fac: [['F001', 1], ['F003', 1], ['F004', 1]] },
  { id: 'R011', house: 'H005', no: '2', floor: 1, size: '4x4 m', cap: 2, price: 1600000, minRent: 3, status: 'Unavailable', fac: [['F001', 1], ['F003', 1], ['F004', 2], ['F005', 2]] },
  { id: 'R012', house: 'H006', no: 'A1', floor: 1, size: '3x3 m', cap: 1, price: 900000, minRent: 1, status: 'Occupied', fac: [['F004', 1], ['F005', 1], ['F011', 1], ['F012', 1]] },
  { id: 'R013', house: 'H006', no: 'A2', floor: 1, size: '3x4 m', cap: 1, price: 1050000, minRent: 1, status: 'Available', fac: [['F003', 1], ['F004', 1], ['F005', 1], ['F013', 1]] },
];

export const customers = [
  { id: 'C001', name: 'Rizky Pratama', email: 'rizky.pratama@example.com', phone: '085710000001', gender: 'L' },
  { id: 'C002', name: 'Ayu Kartika', email: 'ayu.kartika@example.com', phone: '085710000002', gender: 'P' },
  { id: 'C003', name: 'Fajar Nugroho', email: 'fajar.nugroho@example.com', phone: '085710000003', gender: 'L' },
  { id: 'C004', name: 'Nadia Putri', email: 'nadia.putri@example.com', phone: '085710000004', gender: 'P' },
  { id: 'C005', name: 'Rizky Pratama', email: 'rizky.p.2003@example.com', phone: '085710000005', gender: 'L' },
  { id: 'C006', name: 'Intan Permatasari', email: 'intan.permata@example.com', phone: '085710000006', gender: 'P' },
  { id: 'C007', name: 'Dimas Saputra', email: 'dimas.saputra@example.com', phone: '085710000007', gender: 'L' },
  { id: 'C008', name: 'Larasati Wulandari', email: 'larasati.w@example.com', phone: '085710000008', gender: 'P' },
  { id: 'C009', name: 'Yoga Aditya', email: 'yoga.aditya@example.com', phone: '085710000009', gender: 'L' },
  { id: 'C010', name: 'Melati Anggraini', email: 'melati.anggraini@example.com', phone: '085710000010', gender: 'P' },
  { id: 'C011', name: 'Bagus Setiawan', email: 'bagus.setiawan@example.com', phone: '085710000011', gender: 'L' },
  { id: 'C012', name: 'Putri Maharani', email: 'putri.maharani@example.com', phone: '085710000012', gender: 'P' },
];

// price = harga per bulan yang DISEPAKATI saat booking (bisa berbeda dari harga kamar saat ini).
export const bookings = [
  { id: 'B001', cust: 'C001', room: 'R001', date: '2025-07-10', start: '2025-08-01', months: 12, price: 1200000, status: 'Completed' },
  { id: 'B002', cust: 'C003', room: 'R003', date: '2025-08-20', start: '2025-09-01', months: 6, price: 1250000, status: 'Completed' },
  { id: 'B003', cust: 'C002', room: 'R004', date: '2025-12-01', start: '2026-01-01', months: 6, price: 1050000, status: 'Completed' },
  { id: 'B004', cust: 'C004', room: 'R005', date: '2026-01-05', start: '2026-02-01', months: 12, price: 1500000, status: 'Active' },
  { id: 'B005', cust: 'C006', room: 'R006', date: '2026-02-10', start: '2026-03-01', months: 6, price: 1200000, status: 'Completed' },
  { id: 'B006', cust: 'C007', room: 'R006', date: '2026-09-05', start: '2026-10-01', months: 6, price: 1250000, status: 'Active' },
  { id: 'B007', cust: 'C009', room: 'R009', date: '2026-06-15', start: '2026-07-01', months: 12, price: 1400000, status: 'Active' },
  { id: 'B008', cust: 'C011', room: 'R008', date: '2026-03-01', start: '2026-03-15', months: 3, price: 1000000, status: 'Completed' },
  { id: 'B009', cust: 'C003', room: 'R003', date: '2026-02-20', start: '2026-03-01', months: 12, price: 1300000, status: 'Active' },
  { id: 'B010', cust: 'C005', room: 'R002', date: '2026-11-28', start: '2027-01-02', months: 6, price: 950000, status: 'Confirmed' },
  { id: 'B011', cust: 'C001', room: 'R001', date: '2026-07-20', start: '2026-08-01', months: 12, price: 1300000, status: 'Active' },
  { id: 'B012', cust: 'C008', room: 'R012', date: '2026-04-25', start: '2026-05-01', months: 12, price: 900000, status: 'Active' },
  { id: 'B013', cust: 'C010', room: 'R013', date: '2026-12-08', start: '2027-01-01', months: 3, price: 1050000, status: 'AwaitingPayment' },
  { id: 'B014', cust: 'C012', room: 'R013', date: '2026-12-07', start: '2027-01-01', months: 3, price: 1050000, status: 'Rejected' },
  { id: 'B015', cust: 'C006', room: 'R007', date: '2026-12-10', start: '2027-01-05', months: 6, price: 1250000, status: 'Pending' },
  { id: 'B016', cust: 'C002', room: 'R004', date: '2026-10-01', start: '2026-10-15', months: 3, price: 1100000, status: 'Cancelled' },
  { id: 'B017', cust: 'C010', room: 'R010', date: '2025-09-01', start: '2025-10-01', months: 6, price: 1100000, status: 'Completed' },
  { id: 'B018', cust: 'C009', room: 'R011', date: '2025-10-10', start: '2025-11-01', months: 3, price: 1550000, status: 'Expired' },
  { id: 'B019', cust: 'C011', room: 'R011', date: '2025-10-20', start: '2025-11-01', months: 6, price: 1550000, status: 'Completed' },
  { id: 'B020', cust: 'C012', room: 'R004', date: '2026-12-11', start: '2026-12-20', months: 1, price: 1100000, status: 'Pending' },
  { id: 'B021', cust: 'C007', room: 'R009', date: '2026-05-20', start: '2026-06-01', months: 12, price: 1400000, status: 'Expired' },
];

// Percobaan pembayaran (Midtrans sandbox pada implementasi). Nominal selalu = total booking.
export const payments = [
  { id: 'P001', booking: 'B001', attempt: 1, type: 'bank_transfer', status: 'Paid', paidAt: '2025-07-11 09:12' },
  { id: 'P002', booking: 'B002', attempt: 1, type: 'qris', status: 'Expired' },
  { id: 'P003', booking: 'B002', attempt: 2, type: 'qris', status: 'Paid', paidAt: '2025-08-22 19:40' },
  { id: 'P004', booking: 'B003', attempt: 1, type: 'gopay', status: 'Paid', paidAt: '2025-12-02 08:05' },
  { id: 'P005', booking: 'B004', attempt: 1, type: 'bank_transfer', status: 'Paid', paidAt: '2026-01-06 13:30' },
  { id: 'P006', booking: 'B005', attempt: 1, type: 'qris', status: 'Paid', paidAt: '2026-02-11 10:15' },
  { id: 'P007', booking: 'B006', attempt: 1, type: 'qris', status: 'Paid', paidAt: '2026-09-06 20:01' },
  { id: 'P008', booking: 'B007', attempt: 1, type: 'credit_card', status: 'Failed' },
  { id: 'P009', booking: 'B007', attempt: 2, type: 'bank_transfer', status: 'Paid', paidAt: '2026-06-16 11:45' },
  { id: 'P010', booking: 'B008', attempt: 1, type: 'gopay', status: 'Paid', paidAt: '2026-03-02 07:50' },
  { id: 'P011', booking: 'B010', attempt: 1, type: 'qris', status: 'Paid', paidAt: '2026-11-29 16:22' },
  { id: 'P012', booking: 'B011', attempt: 1, type: 'bank_transfer', status: 'Paid', paidAt: '2026-07-21 09:00' },
  { id: 'P013', booking: 'B012', attempt: 1, type: 'gopay', status: 'Paid', paidAt: '2026-04-26 18:10' },
  { id: 'P014', booking: 'B013', attempt: 1, type: 'qris', status: 'Unpaid' },
  { id: 'P015', booking: 'B016', attempt: 1, type: 'qris', status: 'Cancelled' },
  { id: 'P016', booking: 'B017', attempt: 1, type: 'bank_transfer', status: 'Paid', paidAt: '2025-09-02 14:00' },
  { id: 'P017', booking: 'B018', attempt: 1, type: 'qris', status: 'Expired' },
  { id: 'P018', booking: 'B019', attempt: 1, type: 'gopay', status: 'Paid', paidAt: '2025-10-21 12:30' },
  { id: 'P019', booking: 'B009', attempt: 1, type: 'bank_transfer', status: 'Paid', paidAt: '2026-02-21 10:00' },
];

// Ulasan hanya untuk booking Completed (aturan RealKost). Satu booking satu ulasan.
export const reviews = [
  { booking: 'B001', rating: 5, comment: 'Kamar bersih dan dekat kampus.', date: '2026-08-03', reply: 'Terima kasih, sukses kuliahnya!' },
  { booking: 'B002', rating: 4, comment: 'Nyaman, tapi parkiran agak sempit.', date: '2026-03-04', reply: null },
  { booking: 'B003', rating: 5, comment: 'Ibu kos ramah, lingkungan aman.', date: '2026-07-02', reply: 'Terima kasih Kak Ayu.' },
  { booking: 'B005', rating: 3, comment: 'Wi-Fi sering putus pada malam hari.', date: '2026-09-03', reply: 'Mohon maaf, router sudah kami ganti.' },
  { booking: 'B008', rating: 4, comment: 'Harga sesuai dengan fasilitas.', date: '2026-06-16', reply: null },
  { booking: 'B017', rating: 2, comment: 'Air sering mati di pagi hari.', date: '2026-04-03', reply: null },
  { booking: 'B019', rating: 4, comment: 'Kamar luas untuk berdua.', date: '2026-05-02', reply: 'Terima kasih atas ulasannya!' },
];

// ---------- turunan ----------
export function addMonths(iso, n) {
  // Sama dengan PostgreSQL: (date + n * interval '1 month')::date (tanggal di-clamp ke akhir bulan).
  const [y, m, d] = iso.split('-').map(Number);
  const total = m - 1 + n;
  const ty = y + Math.floor(total / 12), tm = (total % 12) + 1;
  const last = new Date(Date.UTC(ty, tm, 0)).getUTCDate();
  return `${ty}-${String(tm).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}
export const orderId = (p) => `RK-${p.booking}-${String(p.attempt).padStart(2, '0')}`;
export const by = (arr) => Object.fromEntries(arr.map((x) => [x.id ?? x.booking, x]));
