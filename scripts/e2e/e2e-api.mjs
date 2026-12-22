// Menjalankan API untuk E2E terhadap database UJI saja (tidak pernah realkost_dev). URL DB tidak dicetak.
// E2E_DB: realkost_test (default) atau realkost_prod_rehearsal. E2E_DB_URL_FILE: opsional, file berisi URL role app
// (mis. role least-privilege hasil db-app-role.mjs) untuk database yang sama.
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const apiRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/api');
const line = readFileSync(`${apiRoot}/.env`, 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='));
const u = new URL(line.slice('DATABASE_URL='.length).trim());
const DB = process.env.E2E_DB ?? 'realkost_test';
if (!['realkost_test', 'realkost_ci_test', 'realkost_prod_rehearsal'].includes(DB)) process.exit(1);
u.pathname = `/${DB}`;
let dbUrl = u.toString();
if (process.env.E2E_DB_URL_FILE) {
  const alt = new URL(readFileSync(process.env.E2E_DB_URL_FILE, 'utf8').trim());
  if (alt.pathname !== `/${DB}`) process.exit(1);
  dbUrl = alt.toString();
}
const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
  cwd: apiRoot, stdio: 'inherit',
  env: { ...process.env, DATABASE_URL: dbUrl, NODE_ENV: 'development', PORT: '4000', CORS_ORIGIN: 'http://localhost:5173',
    MAIL_TRANSPORT: 'outbox', PAYMENT_MODE: 'demo', STORAGE_DRIVER: 'local', UPLOAD_DIR: 'var/e2e-uploads', BOOKING_SCHEDULER: 'on',
    AUTH_RATE_LIMIT_PER_IP: '500' },
});
process.on('SIGTERM', () => child.kill());
child.on('exit', (c) => process.exit(c ?? 0));
