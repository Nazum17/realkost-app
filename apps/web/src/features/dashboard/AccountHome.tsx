import type { ReactNode } from 'react';
import { useAuth } from '../auth/auth';
import { OwnerHome } from '../owner/OwnerHome';
import { TenantHome } from '../tenant/TenantHome';
import styles from './Dashboard.module.css';

export function AccountHome() {
  const { account } = useAuth();
  return account?.type === 'owner' ? <OwnerHome /> : <TenantHome />;
}

/** Satu path, halaman berbeda untuk pemilik dan penyewa. */
export function ByRole({ owner, customer }: { owner: ReactNode; customer: ReactNode }) {
  const { account } = useAuth();
  return <>{account?.type === 'owner' ? owner : customer}</>;
}

export function Figure({ value, label }: { value: number | string | undefined; label: string }) {
  return (
    <div className={styles.figure}>
      <b>{value ?? '·'}</b>
      <span>{label}</span>
    </div>
  );
}
