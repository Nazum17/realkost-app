import { describe, expect, it, vi } from 'vitest';
import { BREVO_ENDPOINT, BrevoMailer, isUndeliverableAddress, SkipUndeliverableMailer, type Mailer } from './mailer.js';

const msg = { to: 'penyewa@contoh.test', subject: 'Verifikasi email', text: 'Kode: 123', kind: 'verify_email' as const };

describe('BrevoMailer', () => {
  it('mengirim lewat Brevo HTTP API dengan header api-key dan isi teks', async () => {
    const fetchMock = vi.fn(async () => new Response('{"messageId":"x"}', { status: 201 }));
    await new BrevoMailer('kunci-brevo-uji-123456789', { email: 'noreply@realkost.test', name: 'RealKost' }, fetchMock as typeof fetch).send(msg);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(BREVO_ENDPOINT);
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>)['api-key']).toBe('kunci-brevo-uji-123456789');
    expect(JSON.parse(String(init.body))).toEqual({
      sender: { email: 'noreply@realkost.test', name: 'RealKost' },
      to: [{ email: msg.to }],
      subject: msg.subject,
      textContent: msg.text,
      tags: ['verify_email'],
    });
  });

  it('kegagalan HTTP/jaringan dicatat tanpa isi email & tidak dilempar (anti-enumerasi)', async () => {
    const log = { error: vi.fn() };
    const failing = vi.fn(async () => new Response('{"code":"unauthorized"}', { status: 401 }));
    await expect(new BrevoMailer('k'.repeat(24), { email: 'a@b.test', name: 'R' }, failing as typeof fetch, log).send(msg)).resolves.toBeUndefined();
    const throwing = vi.fn(async () => { throw new TypeError('fetch failed'); });
    await expect(new BrevoMailer('k'.repeat(24), { email: 'a@b.test', name: 'R' }, throwing as typeof fetch, log).send(msg)).resolves.toBeUndefined();
    expect(log.error).toHaveBeenCalledTimes(2);
    const logged = log.error.mock.calls.flat().join(' ');
    expect(logged).not.toContain('Kode: 123');
    expect(logged).not.toContain(msg.to);
  });
});

describe('SkipUndeliverableMailer', () => {
  it('mengenali domain contoh/uji (RFC 2606/6761) dan meloloskan domain biasa', () => {
    for (const e of ['a@example.com', 'b@sub.example.org', 'c@realkost.test', 'd@x.invalid', 'e@localhost', 'f@demo.example']) expect(isUndeliverableAddress(e)).toBe(true);
    for (const e of ['a@gmail.com', 'b@example.co.id', 'c@myexample.com', 'd@testing.id']) expect(isUndeliverableAddress(e)).toBe(false);
  });

  it('tidak meneruskan email ke domain uji dan tidak mencatat alamatnya', async () => {
    const inner: Mailer = { send: vi.fn(async () => undefined) };
    const log = { info: vi.fn() };
    const m = new SkipUndeliverableMailer(inner, log);
    await m.send({ ...msg, to: 'hendra.wijaya@example.com' });
    expect(inner.send).not.toHaveBeenCalled();
    expect(log.info.mock.calls.flat().join(' ')).not.toContain('hendra');
    await m.send({ ...msg, to: 'penyewa@domain-asli.id' });
    expect(inner.send).toHaveBeenCalledOnce();
  });
});
