import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { ErrorState } from '../../components/ErrorState';
import f from '../../components/form.module.css';
import { api, ApiError, type CustomerDashboard } from '../../lib/api';
import { formatDate, formatRupiah } from '../../lib/format';
import { BOOKING_STATUS } from '../../lib/labels';
import { useAuth } from '../auth/auth';
import d from '../dashboard/Dashboard.module.css';
import { InvoiceCard } from './InvoiceCard';
import t from './Tenant.module.css';
import { ComplaintDigest, MessageDigest } from '../dashboard/Worklist';

/** Beranda penyewa: sewa berjalan, tagihan, dan pesan, dalam satu layar. */
export function TenantHome() {
  const { account } = useAuth();
  const q = useQuery({ queryKey: ['customer', 'dashboard'], queryFn: api.customer.dashboard });
  const first = account?.name.trim().split(/\s+/)[0] ?? '';

  return (
    <>
      <header>
        <h1 className={d.pageTitle}>Halo, {first}</h1>
        <p className={d.lede}>Sewa yang sedang berjalan, tagihan bulan ini, dan pesan dari pemilik kos.</p>
      </header>
      {q.isPending ? (
        <p role="status">Memuat…</p>
      ) : q.isError ? (
        <ErrorState message={q.error.message} retry={() => q.refetch()} />
      ) : (
        <Overview data={q.data} />
      )}
    </>
  );
}

function Overview({ data }: { data: CustomerDashboard }) {
  const { rental, invoices, nextInvoice } = data;
  return (
    <>
      {rental ? <RentalCard rental={rental} today={data.today} /> : (
        <div className={t.noRental}>
          <div>
            <h2>Belum ada sewa berjalan</h2>
            <p>Cari kos, ajukan sewa, dan setelah pemilik menerima, tagihan bulananmu muncul di sini.</p>
          </div>
          <Link className={f.buttonLamp} to="/cari">Cari kos</Link>
        </div>
      )}

      <dl className={t.stats}>
        <div>
          <dt>Tagihan lunas</dt>
          <dd className="num">{invoices.paid}</dd>
        </div>
        <div>
          <dt>Belum dibayar</dt>
          <dd className="num">{invoices.unpaid}</dd>
        </div>
        <div data-tone={invoices.overdue > 0 ? 'bad' : undefined}>
          <dt>Lewat jatuh tempo</dt>
          <dd className="num">{invoices.overdue}</dd>
        </div>
        <div>
          <dt>Sisa yang harus dibayar</dt>
          <dd className="num">{formatRupiah(invoices.outstanding)}</dd>
        </div>
      </dl>

      <section className={d.section}>
        <div className={d.sectionHead}>
          <h2 className={d.sectionTitle}>Tagihan berikutnya</h2>
          <Link to="/akun/tagihan">Semua tagihan</Link>
        </div>
        {nextInvoice ? <InvoiceCard invoice={nextInvoice} highlight /> : (
          <div className={d.empty}><p>Tidak ada tagihan yang menunggu. Semua sudah lunas.</p></div>
        )}
      </section>

      <div className={t.activity}>
        <ComplaintDigest side="customer" limit={3} />
        <MessageDigest side="customer" limit={3} />
      </div>
    </>
  );
}

function RentalCard({ rental, today }: { rental: NonNullable<CustomerDashboard['rental']>; today: string }) {
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const total = Math.max(1, (Date.parse(rental.endDate) - Date.parse(rental.startDate)) / 86_400_000);
  const passed = Math.min(total, Math.max(0, (Date.parse(today) - Date.parse(rental.startDate)) / 86_400_000));
  const started = today >= rental.startDate;
  const status = BOOKING_STATUS[rental.status];

  async function chat() {
    setError(null);
    try {
      const { conversation } = await api.chat.start(rental.listing.id);
      navigate(`/akun/pesan?c=${conversation.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Chat belum bisa dibuka.');
    }
  }

  return (
    <section className={t.rental} aria-label="Sewa berjalan">
      <div className={t.rentalTop}>
        <span className={t.rentalStatus}>{status.label}</span>
        <h2><Link to={`/kos/${rental.listing.id}`}>{rental.listing.name}</Link></h2>
        <p>
          Kamar {rental.room.number ?? rental.room.id}
          {[rental.listing.district, rental.listing.city].filter(Boolean).length > 0 && `, ${[rental.listing.district, rental.listing.city].filter(Boolean).join(', ')}`}
        </p>
      </div>
      <div className={t.timeline}>
        <span>{formatDate(rental.startDate)}</span>
        <span className={t.track} aria-hidden="true"><span style={{ width: `${(passed / total) * 100}%` }} /></span>
        <span>{formatDate(rental.endDate)}</span>
      </div>
      <p className={t.rentalNote}>
        {started ? `Sewa ${rental.months} bulan, ${formatRupiah(rental.pricePerMonth)} per bulan.` : `Mulai tinggal ${formatDate(rental.startDate)}. Sewa ${rental.months} bulan, ${formatRupiah(rental.pricePerMonth)} per bulan.`}
      </p>
      <div className={t.rentalActions}>
        <Link className={f.buttonLamp} to={`/akun/booking/${rental.bookingId}`}>Lihat detail sewa</Link>
        <button type="button" className={t.ghostLight} onClick={chat}>Chat pemilik</button>
      </div>
      {error && <p className={f.alert} role="alert">{error}</p>}
    </section>
  );
}
