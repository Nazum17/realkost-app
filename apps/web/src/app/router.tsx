import { createBrowserRouter } from 'react-router-dom';
import { AppLayout } from './AppLayout';
import { LandingPage } from '../features/landing/LandingPage';
import { SearchPage } from '../features/search/SearchPage';
import { ListingPage } from '../features/listing/ListingPage';
import { OwnerLandingPage } from '../features/owner-landing/OwnerLandingPage';
import { NotFoundPage } from '../features/coming-soon/NotFoundPage';
import { RequireAuth } from '../features/auth/auth';
import { LoginPage } from '../features/auth/LoginPage';
import { RegisterPage } from '../features/auth/RegisterPage';
import { ForgotPasswordPage, ResetPasswordPage, VerifyEmailPage } from '../features/auth/TokenPages';
import { DashboardLayout } from '../features/dashboard/DashboardLayout';
import { AccountHome } from '../features/dashboard/AccountHome';
import { ProfilePage, SecurityPage } from '../features/dashboard/SettingsPages';
import { AdminTeamPage, AdminUsersPage } from '../features/admin/AdminPages';
import type { ReactNode } from 'react';
import { ByRole } from '../features/dashboard/AccountHome';

/** Halaman dashboard dimuat terpisah (code splitting): pengunjung marketplace tidak mengunduhnya. */
const page = (load: () => Promise<ReactNode>) => ({ lazy: async () => ({ element: await load() }) });
const ownerOnly = (el: ReactNode) => <RequireAuth types={['owner']}>{el}</RequireAuth>;
const owner = () => import('../features/owner/OwnerPages');
const moderation = () => import('../features/moderation/ModerationPages');
const insight = () => import('../features/admin/AdminInsight');
const complaints = () => Promise.all([import('../features/complaints/ComplaintsPage'), import('../features/complaints/ComplaintDetailPage')]);

export const router = createBrowserRouter([
  {
    element: <AppLayout />,
    children: [
      { index: true, element: <LandingPage /> },
      { path: 'cari', element: <SearchPage /> },
      { path: 'kos/:id', element: <ListingPage /> },
      { path: 'bandingkan', ...page(async () => { const { ComparePage } = await import('../features/compare/ComparePage'); return <ComparePage />; }) },

      { path: 'masuk', element: <LoginPage /> },
      { path: 'daftar', element: <RegisterPage /> },
      { path: 'verifikasi-email', element: <VerifyEmailPage /> },
      { path: 'lupa-password', element: <ForgotPasswordPage /> },
      { path: 'atur-ulang-password', element: <ResetPasswordPage /> },
      { path: 'admin/masuk', element: <LoginPage area="admin" /> },

      {
        path: 'akun',
        element: (
          <RequireAuth types={['customer', 'owner']}>
            <DashboardLayout area="account" />
          </RequireAuth>
        ),
        children: [
          { index: true, element: <AccountHome /> },
          {
            path: 'booking/:id',
            ...page(async () => {
              const { BookingDetailPage } = await import('../features/bookings/BookingDetailPage');
              return <RequireAuth types={['customer']}><BookingDetailPage /></RequireAuth>;
            }),
          },
          { path: 'kos', ...page(async () => { const m = await owner(); return ownerOnly(<m.OwnerListingsPage />); }) },
          { path: 'kos/baru', ...page(async () => { const m = await owner(); return ownerOnly(<m.NewListingPage />); }) },
          { path: 'kos/:id', ...page(async () => { const m = await owner(); return ownerOnly(<m.ListingEditorPage />); }) },
          {
            path: 'pesanan',
            ...page(async () => {
              const [m, c] = await Promise.all([owner(), import('../features/bookings/CustomerBookingsPage')]);
              return <ByRole owner={<m.OwnerBookingsPage />} customer={<c.CustomerBookingsPage />} />;
            }),
          },
          {
            path: 'tagihan',
            ...page(async () => {
              const [m, t] = await Promise.all([owner(), import('../features/tenant/TenantInvoicesPage')]);
              return <ByRole owner={<m.OwnerInvoicesPage />} customer={<t.TenantInvoicesPage />} />;
            }),
          },
          { path: 'penghuni', ...page(async () => { const m = await owner(); return ownerOnly(<m.OwnerTenantsPage />); }) },
          { path: 'ulasan', ...page(async () => { const m = await owner(); return ownerOnly(<m.OwnerReviewsPage />); }) },
          { path: 'pesan', ...page(async () => { const { ChatPage } = await import('../features/chat/ChatPage'); return <ChatPage />; }) },
          { path: 'pengaduan', ...page(async () => { const [m] = await complaints(); return <ByRole owner={<m.ComplaintsPage side="owner" />} customer={<m.ComplaintsPage side="customer" />} />; }) },
          { path: 'pengaduan/:id', ...page(async () => { const [, m] = await complaints(); return <ByRole owner={<m.ComplaintDetailPage side="owner" />} customer={<m.ComplaintDetailPage side="customer" />} />; }) },
          { path: 'profil', element: <ProfilePage /> },
          { path: 'keamanan', element: <SecurityPage /> },
        ],
      },
      {
        path: 'admin',
        element: (
          <RequireAuth types={['admin']}>
            <DashboardLayout area="admin" />
          </RequireAuth>
        ),
        children: [
          { index: true, ...page(async () => { const m = await insight(); return <m.AdminHome />; }) },
          { path: 'moderasi', ...page(async () => { const m = await moderation(); return <m.ModerationQueuePage />; }) },
          { path: 'moderasi/:id', ...page(async () => { const m = await moderation(); return <m.ModerationDetailPage />; }) },
          { path: 'ulasan', ...page(async () => { const m = await moderation(); return <m.ReviewReportsPage />; }) },
          { path: 'audit', ...page(async () => { const m = await moderation(); return <m.AuditLogPage />; }) },
          { path: 'pengguna', element: <AdminUsersPage /> },
          { path: 'pengguna/:type/:id', ...page(async () => { const m = await import('../features/admin/AdminUserDetail'); return <m.AdminUserDetailPage />; }) },
          { path: 'properti', ...page(async () => { const m = await insight(); return <m.AdminPropertiesPage />; }) },
          { path: 'transaksi', ...page(async () => { const m = await insight(); return <m.AdminTransactionsPage />; }) },
          { path: 'komisi', ...page(async () => { const m = await insight(); return <m.AdminCommissionPage />; }) },
          { path: 'pengaduan', ...page(async () => { const [m] = await complaints(); return <m.ComplaintsPage side="admin" />; }) },
          { path: 'pengaduan/:id', ...page(async () => { const [, m] = await complaints(); return <m.ComplaintDetailPage side="admin" />; }) },
          {
            path: 'tim',
            element: (
              <RequireAuth types={['admin']} roles={['super_admin']}>
                <AdminTeamPage />
              </RequireAuth>
            ),
          },
          { path: 'profil', element: <ProfilePage /> },
          { path: 'keamanan', element: <SecurityPage /> },
        ],
      },

      { path: 'pemilik', element: <OwnerLandingPage /> },
      { path: '*', element: <NotFoundPage /> },
    ],
  },
]);
