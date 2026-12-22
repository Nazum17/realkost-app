// tsc tidak menyalin file .sql; salin migrations/sql ke dist agar migrasi bisa jalan dari build.
import { cpSync } from 'node:fs';
cpSync(new URL('../src/db/migrations/sql', import.meta.url), new URL('../dist/db/migrations/sql', import.meta.url), { recursive: true });
console.log('✔ migrations/sql disalin ke dist');
