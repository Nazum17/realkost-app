/**
 * Status login di frontend. Sumber kebenarannya tetap server (GET /auth/me).
 * Penjaga rute di sini hanya untuk kenyamanan tampilan: setiap endpoint pribadi
 * memeriksa sesi & peran sendiri di backend.
 */
import type { ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Navigate, useLocation } from 'react-router-dom';
import { api, ApiError, type Account, type AccountType, type AdminRole } from '../../lib/api';
import { setCsrfToken } from '../../lib/http';

export const ME_KEY = ['auth', 'me'] as const;

export function useAuth() {
  const qc = useQueryClient();
  const me = useQuery({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return (await api.auth.me()).account;
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          setCsrfToken(null);
          return null;
        }
        throw err;
      }
    },
    staleTime: 5 * 60_000,
    retry: false,
  });

  return {
    account: me.data ?? null,
    loading: me.isPending,
    /** Setelah login: simpan akun tanpa request tambahan. */
    setAccount: (a: Account | null) => qc.setQueryData(ME_KEY, a),
    /** Setelah logout: buang semua data pribadi dari cache. */
    clear: () => {
      setCsrfToken(null);
      qc.clear();
      qc.setQueryData(ME_KEY, null);
    },
  };
}

/** Halaman tujuan setelah masuk, sesuai jenis akun. */
export const homeFor = (a: Account) => (a.type === 'admin' ? '/admin' : '/akun');

export const roleLabel = (a: Pick<Account, 'type' | 'role'>) =>
  a.type === 'customer' ? 'Penyewa'
    : a.type === 'owner' ? 'Pemilik kos'
    : a.role === 'super_admin' ? 'Super Admin' : 'Moderator';

/** Hanya mengizinkan path internal sebagai tujuan redirect (mencegah open redirect). */
export function safeNext(next: string | null, fallback: string) {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\')) return fallback;
  return next;
}

export function RequireAuth({ types, roles, children }: { types: AccountType[]; roles?: AdminRole[]; children: ReactNode }) {
  const { account, loading } = useAuth();
  const location = useLocation();
  if (loading) return <PageLoading />;
  if (!account) {
    const login = types.includes('admin') && types.length === 1 ? '/admin/masuk' : '/masuk';
    return <Navigate to={`${login}?next=${encodeURIComponent(location.pathname + location.search)}`} replace />;
  }
  if (!types.includes(account.type) || (roles && (!account.role || !roles.includes(account.role)))) {
    return <Navigate to={homeFor(account)} replace />;
  }
  return <>{children}</>;
}

export function PageLoading() {
  return (
    <div className="container" style={{ paddingBlock: '6rem' }} role="status" aria-live="polite">
      Memuat…
    </div>
  );
}
