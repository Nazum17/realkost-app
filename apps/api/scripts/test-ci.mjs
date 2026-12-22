// Jalankan tes API terhadap realkost_ci_test (disiapkan `node scripts/db-test-prepare.mjs --ci`).
// URL diturunkan dari DATABASE_URL di apps/api/.env tanpa dicetak. Argumen diteruskan ke vitest.
//   node apps/api/scripts/test-ci.mjs [filter file…]
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const apiDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(apiDir, '.env');
const line = existsSync(envFile)
  ? readFileSync(envFile, 'utf8').split(/\r?\n/).find((l) => l.startsWith('DATABASE_URL='))
  : undefined;
const base = process.env.DATABASE_URL ?? line?.slice('DATABASE_URL='.length).trim();
if (!base) {
  console.error('DATABASE_URL tidak ditemukan (apps/api/.env).');
  process.exit(1);
}
const url = new URL(base);
url.pathname = '/realkost_ci_test';
if (url.pathname !== '/realkost_ci_test') {
  console.error('Menolak: database tujuan bukan realkost_ci_test.');
  process.exit(1);
}

const r = spawnSync('npx', ['vitest', 'run', ...process.argv.slice(2)], {
  cwd: apiDir,
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, TEST_DATABASE_URL: url.toString() },
});
process.exit(r.status ?? 1);
