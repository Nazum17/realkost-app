import { describe, expect, it, vi } from 'vitest';
import { CloudinaryPhotoStorage, cloudinarySignature } from './uploads.js';

const cfg = { cloudName: 'demo-cloud', apiKey: '1234567890', apiSecret: 'rahasia-cloudinary', folder: 'realkost' };
const key = 'listings/12/0b7e2c9a-1d2f-4a5b-8c9d-0e1f2a3b4c5d';

describe('Cloudinary', () => {
  it('signature sesuai contoh dokumentasi Cloudinary (SHA-1, parameter terurut + secret)', () => {
    expect(cloudinarySignature({ timestamp: '1315060510', public_id: 'sample_image', eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop' }, 'abcd'))
      .toBe('bfd09f95f331f558cbd1320e67aa8d488770583e');
  });

  it('put mengunggah foto utama + thumbnail dengan public_id berfolder; secret tidak pernah dikirim', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const id = (init.body as FormData).get('public_id');
      return Response.json({ secure_url: `https://res.cloudinary.com/demo-cloud/image/upload/v1/${id}.webp` });
    });
    const out = await new CloudinaryPhotoStorage(cfg, fetchMock as unknown as typeof fetch).put(key, Buffer.from('main'), Buffer.from('thumb'));
    expect(out).toEqual({
      url: `https://res.cloudinary.com/demo-cloud/image/upload/v1/realkost/${key}.webp`,
      thumbUrl: `https://res.cloudinary.com/demo-cloud/image/upload/v1/realkost/${key}_t.webp`,
    });
    for (const [url, init] of fetchMock.mock.calls) {
      expect(url).toBe('https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
      const form = init.body as FormData;
      const params = { overwrite: String(form.get('overwrite')), public_id: String(form.get('public_id')), timestamp: String(form.get('timestamp')) };
      expect(form.get('signature')).toBe(cloudinarySignature(params, cfg.apiSecret));
      expect(form.get('api_key')).toBe(cfg.apiKey);
      expect([...form.values()].some((v) => v === cfg.apiSecret)).toBe(false);
    }
  });

  it('thumbnail gagal → foto utama yang sudah terunggah dihapus lagi', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      calls.push(`${url.split('/').at(-1)}:${(init.body as FormData).get('public_id')}`);
      if (url.endsWith('/upload') && String((init.body as FormData).get('public_id')).endsWith('_t')) return new Response('{}', { status: 500 });
      return Response.json({ secure_url: 'https://res.cloudinary.com/x.webp', result: 'ok' });
    });
    await expect(new CloudinaryPhotoStorage(cfg, fetchMock as unknown as typeof fetch).put(key, Buffer.from('a'), Buffer.from('b'))).rejects.toThrow(/HTTP 500/);
    expect(calls).toEqual([`upload:realkost/${key}`, `upload:realkost/${key}_t`, `destroy:realkost/${key}`]);
  });

  it('respons tanpa URL https ditolak', async () => {
    const fetchMock = vi.fn(async () => Response.json({ secure_url: 'http://tidak-aman/x.webp' }));
    await expect(new CloudinaryPhotoStorage(cfg, fetchMock as unknown as typeof fetch).put(key, Buffer.from('a'), Buffer.from('b'))).rejects.toThrow();
  });
});
