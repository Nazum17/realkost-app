import { describe, expect, it } from 'vitest';
import { addCompareId, bestIndexes, COMPARE_MAX, facilityUnion, parseCompareIds, removeCompareId } from './compare';

describe('daftar bandingkan', () => {
  it('maksimal 3 kos', () => {
    expect(COMPARE_MAX).toBe(3);
    let ids: string[] = [];
    for (const id of ['1', '2', '3']) ids = addCompareId(ids, id).ids;
    const fourth = addCompareId(ids, '4');
    expect(fourth.full).toBe(true);
    expect(fourth.ids).toEqual(['1', '2', '3']);
  });

  it('duplikat diabaikan', () => {
    expect(addCompareId(['1'], '1')).toEqual({ ids: ['1'], full: false });
  });

  it('hapus', () => {
    expect(removeCompareId(['1', '2'], '1')).toEqual(['2']);
  });

  it('isi tersimpan yang rusak dianggap kosong', () => {
    expect(parseCompareIds(null)).toEqual([]);
    expect(parseCompareIds('not json')).toEqual([]);
    expect(parseCompareIds('{"a":1}')).toEqual([]);
    expect(parseCompareIds('["1",2,"x/y"]')).toEqual(['1']);
    expect(parseCompareIds('["1","2","3","4"]')).toEqual(['1', '2', '3']);
  });
});

describe('nilai terbaik di tabel bandingkan', () => {
  it('harga termurah', () => {
    expect([...bestIndexes([1_000_000, 800_000, 900_000], 'min')]).toEqual([1]);
  });

  it('rating tertinggi, seri ditandai semua', () => {
    expect([...bestIndexes([4.5, 4.8, 4.8], 'max')].sort()).toEqual([1, 2]);
  });

  it('nilai kosong diabaikan', () => {
    expect([...bestIndexes([null, 3.2, 1.1], 'min')]).toEqual([2]);
  });

  it('tidak menandai bila pembanding kurang dari 2', () => {
    expect(bestIndexes([null, 4.5, null], 'max').size).toBe(0);
    expect(bestIndexes([], 'min').size).toBe(0);
  });

  it('tidak menandai bila semua nilai sama', () => {
    expect(bestIndexes([900_000, 900_000], 'min').size).toBe(0);
  });
});

describe('gabungan fasilitas', () => {
  it('gabungan fasilitas umum dan kamar, unik dan urut abjad', () => {
    const items = [
      { houseFacilities: ['WiFi', 'Parkir'], roomFacilities: ['AC'] },
      { houseFacilities: ['WiFi'], roomFacilities: ['Kipas Angin', 'AC'] },
    ];
    expect(facilityUnion(items)).toEqual(['AC', 'Kipas Angin', 'Parkir', 'WiFi']);
  });
});
