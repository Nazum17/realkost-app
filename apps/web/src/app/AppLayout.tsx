import { Outlet, ScrollRestoration, useLocation } from 'react-router-dom';
import { SiteHeader } from '../components/SiteHeader';
import { SiteFooter } from '../components/SiteFooter';
import { ServerWakeBanner } from '../components/ServerWakeBanner';
import { LocationConsent } from '../components/LocationConsent';
import { CompareTray } from '../features/compare/CompareTray';

export function AppLayout() {
  const { pathname } = useLocation();
  const overlay = pathname === '/';
  return (
    <>
      <a className="visually-hidden" href="#konten">
        Lewati ke konten
      </a>
      <SiteHeader overlay={overlay} />
      <main id="konten">
        <Outlet />
      </main>
      <SiteFooter />
      <CompareTray />
      <ServerWakeBanner />
      <LocationConsent />
      <ScrollRestoration />
    </>
  );
}
