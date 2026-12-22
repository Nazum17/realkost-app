import { describe, expect, it } from 'vitest';
import { firstFreeStart } from './BookingPanel';

const booked = [{ start: '2027-01-02', end: '2027-07-02' }];

describe('firstFreeStart', () => {
  it('memakai tanggal awal bila tidak bentrok', () => {
    expect(firstFreeStart('2026-12-01', 1, booked, '2027-12-31')).toBe('2026-12-01');
  });
  it('menggeser ke akhir sewa orang lain bila bentrok', () => {
    expect(firstFreeStart('2026-12-26', 3, booked, '2027-12-31')).toBe('2027-07-02');
  });
  it('null bila tanggal kosong pertama melewati batas', () => {
    expect(firstFreeStart('2026-12-26', 3, booked, '2027-06-01')).toBeNull();
  });
  it('melompati beberapa jadwal berurutan', () => {
    const two = [...booked, { start: '2027-07-10', end: '2027-09-10' }];
    expect(firstFreeStart('2026-12-26', 3, two, '2027-12-31')).toBe('2027-09-10');
  });
});
