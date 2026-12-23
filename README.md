# RealKost

RealKost is a multi-owner boarding house (*kos*) marketplace. Tenants find rooms that are actually free, compare boarding houses, send rental requests and pay monthly invoices. Owners manage their houses, rooms, tenants, invoices and complaints. Administrators verify listings and keep an eye on the platform.

The whole application was written by our team (no Figma or no-code builder). This repository holds the code for every role's dashboard.

- **Live site:** https://realkost.pages.dev
- **Admin sign-in:** https://realkost.pages.dev/admin/masuk
- **Course:** COMP6852004 Database Technology, BINUS University @Malang

> Payments are **simulated**. No real money moves and no real payment gateway is connected.
> All people in the demo data are fictitious (`@example.com`). The boarding house photos, names and locations of our three partners (FNR Kost, Kost Putri Nur Kholik, University Village C8) are real and are used with permission.

## Demo accounts

The live site is filled with demo data, so every feature can be tried right away. All demo accounts share one password. It is given in our project report, not in this repository.

| Role | E-mail | What you can see |
| --- | --- | --- |
| Owner | rina.kusuma@example.com | FNR Kost: overdue invoice, pending request, complaint, chat |
| Owner | wulan.sari@example.com | Kost Putri Nur Kholik: pending request and chat |
| Owner | agus.santoso@example.com | University Village C8: tenants, awaiting payment, resolved complaint |
| Tenant | bagus.setiawan@example.com | Monthly invoices (one overdue), complaint, chat with the owner |
| Tenant | larasati.w@example.com | Pending rental request and chat |
| Tenant | ayu.kartika@example.com | Accepted booking waiting for (simulated) payment |
| Administrator | admin.demo@example.com | Admin panel (sign in at `/admin/masuk`) |

## Dashboards per role

| Role | Main screens | Code |
| --- | --- | --- |
| Guest | Home, search with map, nearest to me, compare, listing detail, sign in, register | [`apps/web/src/features/landing`](apps/web/src/features/landing), [`search`](apps/web/src/features/search), [`listing`](apps/web/src/features/listing), [`compare`](apps/web/src/features/compare), [`auth`](apps/web/src/features/auth) |
| Tenant | Home, invoices, bookings, messages, complaints, profile, security | [`apps/web/src/features/tenant`](apps/web/src/features/tenant), [`bookings`](apps/web/src/features/bookings), [`chat`](apps/web/src/features/chat), [`complaints`](apps/web/src/features/complaints) |
| Owner | Overview, my boarding houses, listing editor, incoming bookings, tenants, invoices, messages, complaints, reviews | [`apps/web/src/features/owner`](apps/web/src/features/owner) |
| Administrator / Super Administrator | Overview, users, properties, transactions, commission, complaints, listing verification, review reports, audit log, admin team | [`apps/web/src/features/admin`](apps/web/src/features/admin), [`moderation`](apps/web/src/features/moderation) |

The API behind each screen is in [`apps/api/src/modules`](apps/api/src/modules). There is one folder per feature, and role checks (RBAC) live in [`apps/api/src/middleware`](apps/api/src/middleware).

### Screenshots

Taken directly from the running web application (more in [`docs/screenshots`](docs/screenshots)).

| Guest | Tenant |
| --- | --- |
| ![Home](docs/screenshots/guest-01-home.png) | ![Tenant home](docs/screenshots/tenant-01-home.png) |
| ![Search](docs/screenshots/guest-02-search.png) | ![Invoices](docs/screenshots/tenant-02-invoices.png) |
| ![Compare](docs/screenshots/guest-05-compare.png) | ![Chat](docs/screenshots/tenant-04b-chat-thread.png) |

| Owner | Administrator |
| --- | --- |
| ![Owner overview](docs/screenshots/owner-01-overview.png) | ![Platform overview](docs/screenshots/admin-01-overview.png) |
| ![Listing editor](docs/screenshots/owner-03-listing-editor.png) | ![Listing verification](docs/screenshots/admin-07-listing-verification.png) |
| ![Incoming bookings](docs/screenshots/owner-04-incoming-bookings.png) | ![Audit log](docs/screenshots/admin-09-audit-log.png) |

![Mobile views](docs/screenshots/mobile_views.png)

## Tech stack

- **Frontend:** React 19, Vite, TypeScript ([`apps/web`](apps/web)), hosted on Cloudflare Pages
- **Backend:** Express 5, TypeScript, Kysely ([`apps/api`](apps/api)), hosted on Vercel
- **Database:** PostgreSQL (Neon in production), migrations in [`apps/api/src/db/migrations`](apps/api/src/db/migrations)

## Database (course deliverable)

[`database/realkost.sql`](database/realkost.sql) is the SQL file of our final project report (written in Indonesian). It contains the 10-table normalized schema (DDL), the sample data (DML, including one real rental receipt from a partner boarding house with phone numbers masked), the dataset reconstruction with functional dependency checks, and the advanced SQL part: views, GROUP BY / HAVING / JOIN queries, stored procedures, functions and triggers, plus eight case-study queries covering NULL/LIKE, UNION/EXCEPT, aggregates, subqueries, a view, a stored procedure, a function and a trigger (two per team member). Demonstrations that change data run inside a transaction that is rolled back. Run it on an empty PostgreSQL database:

```bash
createdb realkost_test
psql -d realkost_test -f database/realkost.sql
```

## Running locally

Requirements: Node.js 22 and PostgreSQL.

```bash
npm install
cp apps/api/.env.example apps/api/.env   # fill in DATABASE_URL and the other values
npm run db:bootstrap -w apps/api        # empty database: schema + facility list (reads DATABASE_URL from the shell)
npm run db:migrate
npm run dev                              # API and web together
```

Tests: `npm test`. Type check: `npm run typecheck`.

Secrets are never committed. Each environment sets its own values, and `.env.example` only lists their names.
