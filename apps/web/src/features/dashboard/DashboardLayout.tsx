import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { api, type ChatSide, type ComplaintSide } from '../../lib/api';
import { roleLabel, useAuth } from '../auth/auth';
import styles from './Dashboard.module.css';
import { Avatar } from '../../components/Avatar';

interface NavItem {
  to: string;
  label: string;
  end?: boolean;
  badge?: number;
  /** Arti angka lencana untuk pembaca layar (bawaan: belum dibaca). */
  badgeLabel?: string;
}

interface NavGroup {
  title: string;
  items: NavItem[];
}

/** Jumlah pesan belum dibaca untuk lencana menu "Pesan" (diperbarui berkala). */
function useUnread(side: ChatSide | null) {
  const q = useQuery({
    queryKey: ['chat', side, 'list'],
    queryFn: () => api.chat.list(side!),
    enabled: side !== null,
    refetchInterval: 30_000,
  });
  return q.data?.conversations.reduce((s, c) => s + c.unread, 0) ?? 0;
}

/** Jumlah pengaduan yang masih perlu ditangani (Baru + Diproses) untuk lencana menu "Pengaduan". */
function useActiveComplaints(side: ComplaintSide | null) {
  const q = useQuery({
    queryKey: ['complaints', side, 'list', 'active'],
    queryFn: () => api.complaints.list(side!, { status: 'active' }),
    enabled: side !== null,
    refetchInterval: 60_000,
  });
  return q.data ? q.data.summary.open + q.data.summary.inProgress : 0;
}

export function DashboardLayout({ area }: { area: 'account' | 'admin' }) {
  const { account, clear } = useAuth();
  const navigate = useNavigate();
  const [leaving, setLeaving] = useState(false);
  const side: ChatSide | null = area === 'account' && account ? (account.type === 'owner' ? 'owner' : 'customer') : null;
  const unread = useUnread(side);
  const activeComplaints = useActiveComplaints(account ? (area === 'admin' ? 'admin' : side) : null);
  // HP: menu akun berupa strip geser. Tab halaman aktif digeser ke tengah supaya selalu terlihat
  // (mis. "Audit log" atau "Keamanan" yang ada di ujung kanan). Di layar lebar strip tidak bisa digeser, jadi tidak ada efek.
  const navRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  const firstScroll = useRef(true);
  useEffect(() => {
    const nav = navRef.current;
    const link = nav?.querySelector<HTMLElement>('a[aria-current="page"]');
    if (!nav || !link || nav.scrollWidth <= nav.clientWidth) return;
    const n = nav.getBoundingClientRect();
    const l = link.getBoundingClientRect();
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    nav.scrollTo({
      left: nav.scrollLeft + (l.left - n.left) - (n.width - l.width) / 2,
      behavior: firstScroll.current || reduce ? 'auto' : 'smooth',
    });
    firstScroll.current = false;
  }, [pathname, account?.id, unread, activeComplaints]); // lencana memengaruhi lebar strip

  if (!account) return null;

  const settings: NavGroup = {
    title: 'Akun',
    items: [
      { to: area === 'admin' ? '/admin/profil' : '/akun/profil', label: 'Profil' },
      { to: area === 'admin' ? '/admin/keamanan' : '/akun/keamanan', label: 'Keamanan' },
    ],
  };

  const groups: NavGroup[] =
    area === 'admin'
      ? [
          {
            title: 'Platform',
            items: [
              { to: '/admin', label: 'Ringkasan', end: true },
              { to: '/admin/pengguna', label: 'Pengguna' },
              { to: '/admin/properti', label: 'Properti' },
              { to: '/admin/transaksi', label: 'Transaksi' },
              { to: '/admin/komisi', label: 'Komisi' },
              { to: '/admin/pengaduan', label: 'Pengaduan', badge: activeComplaints, badgeLabel: 'pengaduan aktif' },
            ],
          },
          {
            title: 'Moderasi',
            items: [
              { to: '/admin/moderasi', label: 'Verifikasi listing' },
              { to: '/admin/ulasan', label: 'Laporan ulasan' },
              { to: '/admin/audit', label: 'Audit log' },
              ...(account.role === 'super_admin' ? [{ to: '/admin/tim', label: 'Tim admin' }] : []),
            ],
          },
          settings,
        ]
      : account.type === 'owner'
        ? [
            {
              title: 'Kelola',
              items: [
                { to: '/akun', label: 'Ringkasan', end: true },
                { to: '/akun/kos', label: 'Kos saya' },
                { to: '/akun/pesanan', label: 'Pesanan masuk' },
                { to: '/akun/penghuni', label: 'Penghuni' },
                { to: '/akun/tagihan', label: 'Tagihan' },
                { to: '/akun/pesan', label: 'Pesan', badge: unread },
                { to: '/akun/pengaduan', label: 'Pengaduan', badge: activeComplaints, badgeLabel: 'pengaduan perlu ditangani' },
                { to: '/akun/ulasan', label: 'Ulasan' },
              ],
            },
            settings,
          ]
        : [
            {
              title: 'Sewa',
              items: [
                { to: '/akun', label: 'Beranda', end: true },
                { to: '/akun/tagihan', label: 'Tagihan' },
                { to: '/akun/pesanan', label: 'Riwayat pesanan' },
                { to: '/akun/pesan', label: 'Pesan', badge: unread },
                { to: '/akun/pengaduan', label: 'Pengaduan', badge: activeComplaints, badgeLabel: 'pengaduan aktif' },
              ],
            },
            settings,
          ];

  async function logout() {
    setLeaving(true);
    try {
      await api.auth.logout();
    } finally {
      clear();
      navigate(area === 'admin' ? '/admin/masuk' : '/', { replace: true });
    }
  }

  return (
    <div className={`container ${styles.layout}`}>
      <aside className={styles.side}>
        <div className={styles.who}>
          <Avatar name={account.name} url={account.avatarUrl} className={styles.avatar} />
          <span className={styles.whoText}>
            <b>{account.name}</b>
            <span>{roleLabel(account)}</span>
          </span>
        </div>
        <nav ref={navRef} aria-label="Menu akun" className={styles.nav}>
          {groups.map((g) => (
            <div key={g.title} className={styles.navGroup}>
              <p className={styles.navTitle}>{g.title}</p>
              {g.items.map((i) => (
                <NavLink key={i.to} to={i.to} end={i.end}>
                  <span>{i.label}</span>
                  {i.badge ? <span className={styles.navBadge} aria-label={`${i.badge} ${i.badgeLabel ?? 'belum dibaca'}`}>{i.badge}</span> : null}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <button type="button" className={styles.logout} onClick={logout} disabled={leaving}>
          {leaving ? 'Keluar…' : 'Keluar'}
        </button>
      </aside>
      <div className={styles.main}>
        <Outlet />
      </div>
    </div>
  );
}
