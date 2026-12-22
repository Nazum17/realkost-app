import { useEffect, useId, useRef, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { homeFor, useAuth } from '../features/auth/auth';
import { Avatar } from './Avatar';
import { Logo } from './Logo';
import { ThemeToggle } from './ThemeToggle';
import styles from './SiteHeader.module.css';

/**
 * Header situs. Varian "overlay" dipakai di atas hero gelap (teks putih).
 * Layar lebar: navigasi + tema + Masuk/akun + "Cari kos". Layar ≤900px: logo, akun, "Cari kos", dan tombol Menu
 * yang membuka panel berisi navigasi, Masuk/Daftar atau Dasbor, dan saklar tema.
 */
export function SiteHeader({ overlay = false }: { overlay?: boolean }) {
  const { account, loading } = useAuth();
  const firstName = account?.name.split(/\s+/)[0] ?? '';
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const headerRef = useRef<HTMLElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const { pathname, hash } = useLocation();

  // Pindah halaman (termasuk lompat ke #cara-memesan) menutup menu.
  useEffect(() => setOpen(false), [pathname, hash]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!headerRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  const close = () => setOpen(false);

  return (
    <header ref={headerRef} className={`${styles.header} ${overlay ? styles.overlay : ''} ${open ? styles.menuOpen : ''}`}>
      <div className={`container ${styles.inner}`}>
        <Link to="/" className={styles.brand} aria-label="RealKost, ke beranda">
          <Logo tone={overlay ? 'light' : 'dark'} />
        </Link>
        <nav className={styles.nav} aria-label="Utama">
          <NavLink to="/cari">Cari kos</NavLink>
          <a href="/#cara-memesan">Cara memesan</a>
          <NavLink to="/pemilik">Untuk pemilik</NavLink>
        </nav>
        <div className={styles.actions} aria-busy={loading}>
          <span className={styles.wideOnly}>
            <ThemeToggle onDark={overlay} />
          </span>
          {account ? (
            <Link to={homeFor(account)} className={styles.account}>
              <Avatar name={firstName} url={account.avatarUrl} className={styles.avatar} />
              <span className={styles.accountName}>{account.type === 'admin' ? 'Panel admin' : firstName}</span>
            </Link>
          ) : (
            !loading && (
              <Link to="/masuk" className={`${styles.signin} ${styles.wideOnly}`}>
                Masuk
              </Link>
            )
          )}
          <Link to="/cari" className={styles.cta}>
            <svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" className={styles.ctaIcon}>
              <circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" strokeWidth="2.2" />
              <path d="m13 13 4.5 4.5" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
            <span className={styles.ctaText}>Cari kos</span>
          </Link>
          <button
            ref={buttonRef}
            type="button"
            className={`${styles.menuButton} ${overlay ? styles.menuOnDark : ''}`}
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={open ? 'Tutup menu' : 'Buka menu'}
            onClick={() => setOpen((v) => !v)}
          >
            <span className={styles.bars} data-open={open} aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          </button>
        </div>
      </div>

      <div id={panelId} className={styles.panel} hidden={!open}>
        <div className="container">
          <nav aria-label="Menu" className={styles.panelNav}>
            <NavLink to="/cari" onClick={close}>Cari kos</NavLink>
            <NavLink to="/bandingkan" onClick={close}>Bandingkan kos</NavLink>
            <a href="/#cara-memesan" onClick={close}>Cara memesan</a>
            <NavLink to="/pemilik" onClick={close}>Untuk pemilik</NavLink>
          </nav>
          <div className={styles.panelFoot}>
            {account ? (
              <Link to={homeFor(account)} onClick={close} className={styles.panelPrimary}>
                {account.type === 'admin' ? 'Panel admin' : 'Dasbor saya'}
              </Link>
            ) : (
              !loading && (
                <>
                  <Link to="/masuk" onClick={close} className={styles.panelSecondary}>Masuk</Link>
                  <Link to="/daftar" onClick={close} className={styles.panelPrimary}>Daftar</Link>
                </>
              )
            )}
            <span className={styles.themeRow}>
              <ThemeToggle />
              <span aria-hidden="true">Tema</span>
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
