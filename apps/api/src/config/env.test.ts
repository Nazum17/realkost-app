import { describe, expect, it } from 'vitest';
import { parseEnv } from './env.js';

const base = { DATABASE_URL: 'postgresql://u:p@localhost:5432/realkost_x' };
const prod = {
  ...base,
  NODE_ENV: 'production',
  CORS_ORIGIN: 'https://realkost-demo.pages.dev',
  MAIL_TRANSPORT: 'brevo',
  BREVO_API_KEY: 'xkeysib-' + 'a'.repeat(40),
  MAIL_FROM_EMAIL: 'noreply@realkost.test',
  STORAGE_DRIVER: 'cloudinary',
  CLOUDINARY_CLOUD_NAME: 'demo-cloud',
  CLOUDINARY_API_KEY: '123456789012345',
  CLOUDINARY_API_SECRET: 's'.repeat(27),
  PAYMENT_MODE: 'demo',
};
const issues = (src: Record<string, string>) => {
  const r = parseEnv(src);
  return r.ok ? [] : r.issues;
};

describe('parseEnv', () => {
  it('default dev: pembayaran mati, foto lokal, email outbox, tanpa trust proxy', () => {
    const r = parseEnv(base);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.env).toMatchObject({ NODE_ENV: 'development', PAYMENT_MODE: 'disabled', STORAGE_DRIVER: 'local', MAIL_TRANSPORT: 'outbox', UPLOAD_MAX_FILES: 4, UPLOAD_MAX_MB: 5 });
    expect(r.env.TRUST_PROXY).toBeUndefined();
  });

  it('konfigurasi produksi gratis yang lengkap diterima', () => {
    expect(issues(prod)).toEqual([]);
  });

  it('produksi menolak email outbox, foto lokal, dan origin localhost/http', () => {
    const got = issues({ ...prod, MAIL_TRANSPORT: 'outbox', STORAGE_DRIVER: 'local', CORS_ORIGIN: 'http://localhost:5173' }).join('\n');
    expect(got).toMatch(/MAIL_TRANSPORT/);
    expect(got).toMatch(/STORAGE_DRIVER/);
    expect(got).toMatch(/CORS_ORIGIN/);
  });

  it('brevo / cloudinary tanpa kredensial ditolak', () => {
    expect(issues({ ...base, MAIL_TRANSPORT: 'brevo' }).join()).toMatch(/BREVO_API_KEY/);
    expect(issues({ ...base, STORAGE_DRIVER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'x1' }).join()).toMatch(/CLOUDINARY_API_KEY/);
  });

  it('pembayaran: produksi Midtrans tidak bisa diaktifkan', () => {
    expect(issues({ ...base, MIDTRANS_IS_PRODUCTION: 'true' }).join()).toMatch(/MIDTRANS_IS_PRODUCTION/);
    expect(issues({ ...base, PAYMENT_MODE: 'live' }).length).toBeGreaterThan(0);
  });

  it('pembayaran: mode demo menolak kunci Midtrans; midtrans_sandbox wajib kunci', () => {
    expect(issues({ ...base, PAYMENT_MODE: 'demo', MIDTRANS_SERVER_KEY: 'SB-Mid-server-xxxxxxxx' }).join()).toMatch(/Kunci Midtrans/);
    expect(issues({ ...base, MIDTRANS_SERVER_KEY: 'SB-Mid-server-xxxxxxxx' }).join()).toMatch(/Kunci Midtrans/);
    expect(issues({ ...base, PAYMENT_MODE: 'midtrans_sandbox' }).join()).toMatch(/MIDTRANS_SERVER_KEY/);
    expect(issues({ ...base, PAYMENT_MODE: 'midtrans_sandbox', MIDTRANS_SERVER_KEY: 'SB-Mid-server-xxxxxxxx' })).toEqual([]);
  });

  it('PROXY_SECRET pendek ditolak; nilai kosong dianggap tidak diisi', () => {
    expect(issues({ ...base, PROXY_SECRET: 'pendek' }).join()).toMatch(/PROXY_SECRET/);
    const r = parseEnv({ ...base, PROXY_SECRET: '' });
    expect(r.ok && r.env.PROXY_SECRET).toBe(undefined);
  });

  it('pesan kesalahan tidak memuat nilai rahasia', () => {
    const secret = 'xkeysib-RAHASIA-JANGAN-DICETAK';
    const out = issues({ ...base, MAIL_TRANSPORT: 'brevo', BREVO_API_KEY: secret }).join('\n');
    expect(out).not.toContain(secret);
  });
});
