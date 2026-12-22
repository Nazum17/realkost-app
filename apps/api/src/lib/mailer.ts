import { mkdir, writeFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { env } from '../config/env.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  /** Jenis email, memudahkan pengujian dan pencarian di outbox. */
  kind: 'verify_email' | 'reset_password' | 'admin_invite' | 'account_invite' | 'register_attempt_existing' | 'owner_booking_request' | 'owner_booking_paid';
}

export interface Mailer {
  send(message: MailMessage): Promise<void>;
}

/**
 * Dev: setiap email ditulis sebagai file JSON di apps/api/var/outbox (folder di-.gitignore).
 * Tidak ada layanan email berbayar. Produksi wajib memakai pengirim sungguhan (env.ts menolak start).
 */
class OutboxMailer implements Mailer {
  private readonly dir = new URL('../../var/outbox/', import.meta.url);
  async send(message: MailMessage): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const name = `${new Date().toISOString().replace(/[:.]/g, '-')}_${message.kind}_${randomUUID().slice(0, 8)}.json`;
    await writeFile(new URL(name, this.dir), JSON.stringify({ ...message, sentAt: new Date().toISOString() }, null, 2));
    console.info(`[mail:outbox] ${message.kind} → ${message.to} (apps/api/var/outbox/${name})`);
  }
}

/** Test: email disimpan di memori agar pengujian bisa mengambil token dari isinya. */
export class MemoryMailer implements Mailer {
  readonly sent: (MailMessage & { sentAt: Date })[] = [];
  async send(message: MailMessage): Promise<void> {
    this.sent.push({ ...message, sentAt: new Date() });
  }
  /** Email terakhir untuk alamat & jenis tertentu. */
  last(to: string, kind?: MailMessage['kind']) {
    return [...this.sent].reverse().find((m) => m.to === to && (!kind || m.kind === kind));
  }
}

export const BREVO_ENDPOINT = 'https://api.brevo.com/v3/smtp/email';

/**
 * Brevo transactional email lewat HTTP API (port 443 — tidak terkena blokir SMTP hosting gratis).
 *
 * Pengiriman bersifat "best effort": kegagalan dicatat di log (tanpa isi email/token) dan TIDAK
 * dilempar ke pemanggil. Alasannya: endpoint lupa password / daftar menjawab sama untuk email
 * terdaftar maupun tidak (anti-enumerasi); error 500 hanya untuk email terdaftar akan membocorkannya.
 * Pengguna bisa meminta kirim ulang.
 */
export class BrevoMailer implements Mailer {
  constructor(
    private readonly apiKey: string,
    private readonly from: { email: string; name: string },
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly log: Pick<Console, 'error'> = console,
  ) {}

  async send(message: MailMessage): Promise<void> {
    try {
      const res = await this.fetchImpl(BREVO_ENDPOINT, {
        method: 'POST',
        headers: { 'api-key': this.apiKey, 'Content-Type': 'application/json', Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
        body: JSON.stringify({
          sender: this.from,
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.text,
          tags: [message.kind],
        }),
      });
      if (!res.ok) this.log.error(`[mail:brevo] ${message.kind} gagal dikirim (HTTP ${res.status}).`);
    } catch (err) {
      this.log.error(`[mail:brevo] ${message.kind} gagal dikirim (${err instanceof Error ? err.name : 'error'}).`);
    }
  }
}

/**
 * Domain yang dicadangkan untuk contoh/pengujian (RFC 2606, RFC 6761) dan tidak pernah bisa menerima email:
 * example.com/.net/.org, serta TLD .test, .example, .invalid, .localhost. Data demo dan data uji memakainya.
 */
export function isUndeliverableAddress(email: string): boolean {
  const domain = (email.split('@').pop() ?? '').trim().toLowerCase().replace(/\.$/, '');
  return /(^|\.)example\.(com|net|org)$/.test(domain) || /(^|\.)(test|example|invalid|localhost)$/.test(domain);
}

/**
 * Pembungkus pengirim sungguhan: email ke domain contoh/uji tidak dikirim (hanya dicatat, tanpa alamat),
 * supaya akun demo tidak menghasilkan bounce yang merusak reputasi pengirim di Brevo.
 */
export class SkipUndeliverableMailer implements Mailer {
  constructor(private readonly inner: Mailer, private readonly log: Pick<Console, 'info'> = console) {}
  async send(message: MailMessage): Promise<void> {
    if (isUndeliverableAddress(message.to)) {
      this.log.info(`[mail] ${message.kind} tidak dikirim: alamat tujuan memakai domain contoh/uji.`);
      return;
    }
    await this.inner.send(message);
  }
}

function createMailer(): Mailer {
  switch (env.MAIL_TRANSPORT) {
    case 'memory':
      return new MemoryMailer();
    case 'brevo':
      // env.ts sudah memastikan kunci & alamat pengirim ada.
      return new SkipUndeliverableMailer(new BrevoMailer(env.BREVO_API_KEY!, { email: env.MAIL_FROM_EMAIL!, name: env.MAIL_FROM_NAME }));
    default:
      return new OutboxMailer();
  }
}

export const mailer: Mailer = createMailer();
