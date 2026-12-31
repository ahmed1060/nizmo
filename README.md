# Nizmo

**The plans** are all in [MIGHTY_PLAN.md](MIGHTY_PLAN.md): what's done, what's
open, and why. A comment that names `ROLES_PLAN.md §6.15`, or another plan and
its section, means the heading of that name there.

## Prerequisites
Before you start, make sure you have installed:
- **Node.js** (v18 or newer) - [Download](https://nodejs.org/)
- **Git** - [Download](https://git-scm.com/)
- **VS Code** (Recommended)

## Getting Started

### 1. Clone & Install
```bash
git clone https://github.com/YOUR_USERNAME/nizmo.git
cd nizmo
npm install
```

### 2. Configure Environment
Create a file named `.env` in the root folder and add your Supabase credentials:
```env
# Database connection (Get these from Supabase Settings)
# These are the names Vercel's Supabase integration keeps in sync, so they do
# not have to be copied by hand when the database password rotates.
POSTGRES_PRISMA_URL="postgresql://postgres.[YOUR-ID]:[PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:6543/postgres?pgbouncer=true"
POSTGRES_URL_NON_POOLING="postgresql://postgres.[YOUR-ID]:[PASSWORD]@aws-0-eu-central-1.pooler.supabase.com:5432/postgres"

# Auth Secret (Use a secure random string, e.g. `openssl rand -base64 32`)
NEXTAUTH_SECRET="your-generated-secret"
NEXTAUTH_URL="http://localhost:3000"

# Seed Super Admin (required to run prisma/seed.ts — see step 3)
SEED_ADMIN_EMAIL_1="you@example.com"
SEED_ADMIN_PASSWORD_1="choose-a-strong-password-12+chars"
```

### 3. Initialize Database
Apply the migrations and seed the initial Super Admin:
```bash
# Apply the migration history
npx prisma migrate deploy

# Create the Super Admin from SEED_ADMIN_EMAIL_1 / SEED_ADMIN_PASSWORD_1 in your .env
npx tsx prisma/seed.ts
```

> [!WARNING]
> Never use `prisma db push` against a database anyone else uses. It changes the
> schema without recording a migration, so the migration history silently stops
> describing the database. That is not hypothetical here: it is how six objects
> — including `Task.companyId` and the `RateLimit` table — came to exist in
> production while no migration created them, which left `migrate deploy` unable
> to rebuild the database from scratch at all. `db push` is for a scratch
> database you own and are about to throw away.

### 4. Run App
```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) and log in with the `SEED_ADMIN_EMAIL_1` / `SEED_ADMIN_PASSWORD_1` you set above.

### Development email with Mailpit

For local development branches, capture verification codes, password resets,
invitations, and other emails without Gmail credentials or real delivery:

```bash
docker compose -f compose.mailpit.yml up -d
```

Add `EMAIL_TRANSPORT=mailpit` to your ignored `.env.local`, then restart
`npm run dev`. Open the Mailpit inbox on port **8025** on the same computer.
Its SMTP listener is on port **1025**. Both ports are bound to loopback only;
use the Cloud environment's supported connection controls if accessing it remotely.

Mailpit mode sends only to `127.0.0.1:1025`, ignores Gmail and custom SMTP
credentials, and uses `dev@nizmo.test` as the sender. Reserved recipient addresses
such as `admin@nizmo.test` are captured too, so development accounts can exercise
email flows. Treat the inbox as disposable; it contains verification codes and
reset links. Stop it with `docker compose -f compose.mailpit.yml down`.

Leave this setting out of production: Gmail remains the default using
`GMAIL_USER` and `GMAIL_APP_PASSWORD`. Other external SMTP servers can use the
`SMTP_*` settings documented in `.env.example`; reserved recipients remain blocked
for those transports. TLS and certificate verification remain enabled for
external SMTP.

Mailpit runs on your development computer. Vercel preview deployments cannot
reach this loopback inbox; they need their own reachable test email service if
email testing on Vercel is required. Do not set `EMAIL_TRANSPORT=mailpit` there.
